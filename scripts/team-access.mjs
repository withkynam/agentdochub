// "Give the team access": the PROJECT repo's collaborators (config.repo, the code the agents work on) decide who
// may read the private reports repo. This compares the two lists and changes access ONLY when asked: inviting and
// removing people is outward-facing, so nothing here runs by itself; the hub button / CLI call it after the user
// confirms the exact names.
//   accessDiff(dir) -> { project, reports, missing:[person], pending:[person], extra:[person], error? }
//   invite(dir, logins)      -> [{ login, ok, error? }]   (gh api -X PUT repos/<reports>/collaborators/<login>)
//   removeAccess(dir, login) -> { login, ok, error? }     (gh api -X DELETE ...)
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import { ghJson, ghBin, projectSlug, whoAmI } from './people.mjs';
import { repoSlug } from './pages.mjs';

const LOGIN = /^[a-z\d](?:[a-z\d-]{0,38})$/i;
const person = (c) => ({ login: String(c.login).toLowerCase(), avatar: c.avatar_url || null, admin: !!((c.permissions && c.permissions.admin) || c.role_name === 'admin') });
// every page (100 per page, at most 30 pages): a list cut at 100 would show real teammates as "not on the project"
const MAX_PAGES = 30;
function list(slug, what, gh) {
  const out = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const r = ghJson([`repos/${slug}/${what}?per_page=100&page=${page}`], gh);
    if (!Array.isArray(r)) return page === 1 ? null : out;
    out.push(...r);
    if (r.length < 100) return out;
  }
  return null; // more than 3000: too many to compare safely
}

export function accessDiff(dir, { gh } = {}) {
  const project = projectSlug(), reports = repoSlug(dir);
  if (!project) return { project: null, reports, missing: [], pending: [], extra: [], error: 'No project repo on GitHub: set "repo" in report-kit.config.json to the project folder (its origin must be on GitHub).' };
  if (!reports) return { project, reports: null, missing: [], pending: [], extra: [], error: 'This reports store is not shared yet. Set up the team first.' };
  const pc = list(project, 'collaborators', gh), rc = list(reports, 'collaborators', gh);
  if (!pc) return { project, reports, missing: [], pending: [], extra: [], error: `Can't read who works on ${project}. Run "gh auth login" with an account that has push access to it.` };
  if (!rc) return { project, reports, missing: [], pending: [], extra: [], error: `Can't read who can open ${reports}. You need admin access to the reports repo.` };
  const inv = (list(reports, 'invitations', gh) || []).map((i) => i.invitee).filter(Boolean).map(person);
  const me = String(whoAmI(dir).login || (ghJson(['user'], gh) || {}).login || '').toLowerCase();
  const owner = reports.split('/')[0].toLowerCase();
  const pl = pc.map(person).filter((p) => p.login !== me), rl = rc.map(person).filter((p) => p.login !== me);
  const has = new Set(rl.map((p) => p.login)), invited = new Set(inv.map((p) => p.login)), inProject = new Set(pl.map((p) => p.login));
  // removable: has reports access, is not a project collaborator, and is never me, the repo owner or an admin.
  // Without a known "me" (gh not signed in) nothing is offered for removal.
  const extra = me ? rl.filter((p) => !inProject.has(p.login) && p.login !== owner && !p.admin) : [];
  return {
    project, reports, me: me || null,
    missing: pl.filter((p) => !has.has(p.login) && !invited.has(p.login)),
    pending: pl.filter((p) => invited.has(p.login) && !has.has(p.login)),
    extra,
    ...(me ? {} : { note: 'Removals are off until gh knows who you are (run "gh auth login").' }),
  };
}

// Server-side confirmation for the hub routes: GET /team/access hands out short-lived, single-use tokens, each bound
// to one action and the exact names it showed; a POST must bring the matching token. A script on the hub's own page
// therefore cannot invite or remove anyone blindly, and a stale screen cannot act on a changed list.
const tokens = new Map(); // token -> { action, names, exp }
const TOKEN_MS = 5 * 60000;
const key = (names) => [...new Set((names || []).map((n) => String(n).toLowerCase()))].sort().join(',');
function mint(action, names) {
  const now = Date.now();
  for (const [t, v] of tokens) if (v.exp < now) tokens.delete(t);
  const t = crypto.randomBytes(16).toString('hex');
  tokens.set(t, { action, names: key(names), exp: now + TOKEN_MS });
  return t;
}
export function withConfirm(d) {
  if (!d || d.error) return d;
  return { ...d, confirm: {
    invite: d.missing.length ? mint('invite', d.missing.map((p) => p.login)) : null,
    remove: Object.fromEntries(d.extra.map((p) => [p.login, mint('remove', [p.login])])),
  } };
}
// true once for a valid token whose action and names match exactly; the token is spent either way
export function useConfirm(token, action, names) {
  const t = token && tokens.get(String(token));
  if (!t) return false;
  tokens.delete(String(token));
  return t.action === action && t.exp >= Date.now() && t.names === key(names);
}

function ghCall(args, gh) {
  try { execFileSync(ghBin(gh), ['api', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 20000 }); return { ok: true }; }
  catch (e) {
    const m = String((e && (e.stderr || e.message)) || '');
    if (/HTTP 403|Must have admin/i.test(m)) return { ok: false, error: 'GitHub refused: you need admin access to the reports repo.' };
    if (/HTTP 404/.test(m)) return { ok: false, error: 'GitHub could not find that person or repo.' };
    if (/HTTP 422/.test(m)) return { ok: false, error: 'GitHub would not invite this account (already invited, or a limit was reached).' };
    return { ok: false, error: "Can't reach GitHub right now. Nothing changed; try again." };
  }
}

// Only names that diff() reported as missing are invited (never anyone else), with push access.
export function invite(dir, logins, { gh } = {}) {
  const d = accessDiff(dir, { gh });
  if (d.error) throw new Error(d.error);
  const allowed = new Set(d.missing.map((p) => p.login));
  return [...new Set((logins || []).map((l) => String(l).toLowerCase()))].map((login) => {
    if (!LOGIN.test(login) || !allowed.has(login)) return { login, ok: false, error: `${login} is not a project collaborator missing from the reports repo.` };
    return { login, ...ghCall(['-X', 'PUT', `repos/${d.reports}/collaborators/${login}`, '-f', 'permission=push'], gh) };
  });
}

// Only someone diff() reported as extra (has reports access, not a project collaborator) can be removed here.
export function removeAccess(dir, login, { gh } = {}) {
  const d = accessDiff(dir, { gh });
  if (d.error) throw new Error(d.error);
  const l = String(login || '').toLowerCase();
  if (!LOGIN.test(l) || !d.extra.some((p) => p.login === l)) return { login: l, ok: false, error: `${l} can't be removed here (only people who have access but aren't project collaborators, never you, the owner or an admin).` };
  return { login: l, ...ghCall(['-X', 'DELETE', `repos/${d.reports}/collaborators/${l}`], gh) };
}
