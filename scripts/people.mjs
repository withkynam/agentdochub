// Team people + "who am I" for mentions and the Inbox.
//   people(dir)        [{login, name, avatar, email?, isMe}]  (cached in .git/hub-people.json = personal state)
//   refreshPeople(dir) collaborators of the reports repo (gh api), else git log authors; merged, deduped
//   whoAmI(dir)        {name, email, login, handles:[lowercase strings that address me]}
// A person's handle (what follows @) is their GitHub login; people known only from git log get the local part of
// their email (alice@x.com -> alice). A message mentions me when its `mentioned` list hits any of my handles.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { identity } from './oplog.mjs';
import { repoSlug } from './pages.mjs';
import { config } from './config.mjs';

// personal cache: inside .git for a team store (never committed), a dotfile in a local (non-git) store
export const cacheFile = (dir) => (fs.existsSync(path.join(dir, '.git')) ? path.join(dir, '.git', 'hub-people.json') : path.join(dir, '.hub-people.json'));
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const git = (dir, args) => { try { return execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return ''; } };
const ghSlug = (url) => { const m = String(url || '').match(/github\.com[:/]([^/\s]+)\/([^/\s]+?)(\.git)?$/); return m ? `${m[1]}/${m[2]}` : null; };
// The PROJECT repo (config.repo, the code the agents work on): its GitHub collaborators are "the team".
// REPORT_PROJECT_REPO=<owner/name> overrides (tests, or a project without a local checkout).
export function projectSlug() {
  if (process.env.REPORT_PROJECT_REPO) return process.env.REPORT_PROJECT_REPO;
  let repo = '';
  try { repo = config.repo; } catch {}
  return repo && fs.existsSync(repo) ? ghSlug(git(repo, ['config', '--get', 'remote.origin.url'])) : null;
}
export const ghBin = (gh) => gh || process.env.REPORT_GH_BIN || 'gh';
export const handleOf = (email, name) => {
  const e = String(email || '').toLowerCase();
  const gh = e.match(/^(?:\d+\+)?([a-z0-9-]+)@users\.noreply\.github\.com$/);
  if (gh) return gh[1];
  const local = e.split('@')[0].replace(/[^a-z0-9_-]/g, '');
  return local || String(name || '').toLowerCase().replace(/[^a-z0-9_-]/g, '') || null;
};

export function ghJson(args, gh) {
  try { return JSON.parse(execFileSync(ghBin(gh), ['api', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 15000 })); } catch { return null; }
}

// Re-read people. "Me" = `gh api user` (login, name, avatar) in every store, local or team. "The team" = the
// collaborators of the PROJECT repo (projectSlug(); else the reports repo of a team store); when that list is not
// readable (no push access), the contributors instead. One user-profile lookup per person without a cached name (max 30).
// Offline or no gh: git identity + git log authors only.
export function refreshPeople(dir, { gh, useGh = process.env.REPORT_TEAM_GH !== 'off' } = {}) {
  const old = readJson(cacheFile(dir), { people: [] });
  const known = new Map((old.people || []).map((p) => [p.login, p]));
  const out = new Map();
  let meLogin = old.meLogin || null, meP = old.me || null;
  if (useGh) {
    const me = ghJson(['user'], gh);
    if (me && me.login) { meLogin = me.login.toLowerCase(); meP = { login: meLogin, name: me.name || me.login, avatar: me.avatar_url || null }; }
    const slug = projectSlug() || repoSlug(dir);
    let list = slug ? ghJson([`repos/${slug}/collaborators?per_page=100`], gh) : null;
    if (slug && !Array.isArray(list)) list = ghJson([`repos/${slug}/contributors?per_page=100`], gh);
    if (Array.isArray(list)) {
      let lookups = 0;
      for (const c of list) {
        if (!c || !c.login || c.type === 'Bot') continue;
        const login = String(c.login).toLowerCase();
        let name = (known.get(login) || {}).name || null;
        if (!name && lookups++ < 30) { const u = ghJson([`users/${c.login}`], gh); name = (u && u.name) || null; }
        out.set(login, { login, name: name || c.login, avatar: c.avatar_url || null });
      }
    }
    if (meP && !out.has(meP.login)) out.set(meP.login, { ...meP });
    else if (meP && !out.get(meP.login).avatar) out.get(meP.login).avatar = meP.avatar;
  }
  // git log authors (always: covers no-gh setups and people who are not collaborators any more)
  const hasGit = fs.existsSync(path.join(dir, '.git')); // a local store is no repo: never read a parent folder's git
  for (const line of (hasGit ? git(dir, ['log', '--format=%an%x09%ae']) : '').split('\n')) {
    if (!line.trim()) continue;
    const [name, email] = line.split('\t');
    const login = handleOf(email, name);
    if (!login) continue;
    const byName = [...out.values()].find((p) => p.name && name && p.name.toLowerCase() === name.toLowerCase());
    if (byName) { byName.email ||= email; continue; }
    if (!out.has(login)) out.set(login, { login, name, avatar: null, email });
    else out.get(login).email ||= email;
  }
  // my own git identity belongs to me (not a second person guessed from my email)
  const mine = identity(dir), myGuess = handleOf(mine.email, mine.name);
  if (meLogin && myGuess && myGuess !== meLogin && out.has(myGuess)) { const g = out.get(myGuess); out.delete(myGuess); const m = out.get(meLogin); if (m) m.email ||= g.email; }
  const doc = { at: new Date().toISOString(), meLogin, me: meP, people: [...out.values()] };
  try { fs.writeFileSync(cacheFile(dir), JSON.stringify(doc, null, 2) + '\n'); } catch {}
  return doc;
}

export function whoAmI(dir) {
  const id = identity(dir);
  const cache = readJson(cacheFile(dir), {});
  const login = process.env.REPORT_GH_LOGIN || cache.meLogin || null;
  const handles = [...new Set([login, handleOf(id.email, id.name), id.email, id.name].filter(Boolean).map((s) => String(s).toLowerCase()))];
  return { ...id, login, handles };
}
// Is this `by` me? (email, GitHub login or, for old entries, name)
export function isMine(by, me) {
  if (!by) return false;
  const lc = (s) => String(s || '').toLowerCase();
  return (by.email && lc(by.email) === lc(me.email)) || (by.gh && me.login && lc(by.gh) === me.login) || (!by.email && !by.gh && by.name && lc(by.name) === lc(me.name));
}

// who-did-what: by {name, email, gh?} -> {login, name, avatar}. Reads the people cache only (never the network;
// sync refreshes it), memoized 15 s per store. Avatar: the collaborator's avatar_url, else GitHub's avatar for a
// known GitHub login (web ops, noreply emails, my own login), else null (the page shows initials).
const resolvers = new Map();
export function resolver(dir) {
  const key = path.resolve(dir), hit = resolvers.get(key);
  if (hit && Date.now() - hit.at < 15000) return hit.fn;
  const doc = readJson(cacheFile(dir), { people: [] });
  const byLogin = new Map((doc.people || []).map((p) => [p.login, p]));
  const byEmail = new Map((doc.people || []).filter((p) => p.email).map((p) => [p.email.toLowerCase(), p]));
  const meLogin = doc.meLogin || null, me = identity(dir);
  const fn = (by) => {
    if (!by) return null;
    const email = String(by.email || '').toLowerCase();
    const ghLogin = by.gh ? String(by.gh).toLowerCase() : /@users\.noreply\.github\.com$/.test(email) ? handleOf(email) : meLogin && email && email === String(me.email || '').toLowerCase() ? meLogin : null;
    const p = (ghLogin && byLogin.get(ghLogin)) || byEmail.get(email) || byLogin.get(handleOf(email, by.name));
    const login = ghLogin || (p && p.login) || handleOf(email, by.name);
    const avatar = (p && p.avatar) || (ghLogin ? `https://avatars.githubusercontent.com/${encodeURIComponent(ghLogin)}?s=64` : null);
    return { login, name: by.name || (p && p.name) || login, avatar };
  };
  resolvers.set(key, { at: Date.now(), fn });
  return fn;
}
// Attach `who` to every message of a comments doc / every highlight (a copy; the files are never changed).
export function withWho(dir, doc) {
  if (!doc) return doc;
  const who = resolver(dir);
  if (Array.isArray(doc.threads)) return { ...doc, threads: doc.threads.map((t) => ({ ...t, messages: t.messages.map((m) => (m.by ? { ...m, who: who(m.by) } : m)) })) };
  if (Array.isArray(doc.highlights)) return { ...doc, highlights: doc.highlights.map((h) => (h.by ? { ...h, who: who(h.by) } : h)) };
  return doc;
}

// Whose report is it? {login, name}: the hub's ownerPerson (team stores record it), else the person who first
// committed the report (git, cached per process), else me (a local store: every report is mine).
const firstAuthor = new Map();
// Older reports recorded a login guessed from the git email (alex@x.com -> "alex"); when that is me and gh knows
// my real login, it resolves to that login, so the person filter and the grid agree.
export function reportPerson(dir, r, me = whoAmI(dir)) { // me: pass whoAmI(dir) once when asking for many reports
  const p = reportPerson0(dir, r, me);
  if (me.login && p && p.login !== me.login) {
    const guess = handleOf(me.email, me.name), op = r.ownerPerson || {};
    if (p.login === guess || (op.email && String(op.email).toLowerCase() === String(me.email || '').toLowerCase())) return { login: me.login, name: p.name };
  }
  return p;
}
function reportPerson0(dir, r, me) {
  if (r.ownerPerson && (r.ownerPerson.login || r.ownerPerson.name)) return { login: String(r.ownerPerson.login || handleOf(r.ownerPerson.email, r.ownerPerson.name) || '').toLowerCase(), name: r.ownerPerson.name || r.ownerPerson.login };
  const key = `${path.resolve(dir)}:${r.id}`;
  if (!firstAuthor.has(key)) {
    let p = null;
    if (fs.existsSync(path.join(dir, '.git'))) {
      const line = git(dir, ['log', '--diff-filter=A', '--format=%an%x09%ae', '--', `reports/${r.id}/meta.json`]).split('\n').filter(Boolean).pop();
      if (line) { const [name, email] = line.split('\t'); p = { login: handleOf(email, name), name }; }
    }
    if (!p) p = { login: me.login || handleOf(me.email, me.name), name: me.name };
    firstAuthor.set(key, p);
  }
  return firstAuthor.get(key);
}

// Cached list (refreshed on sync when older than `maxAge`); isMe marked.
export function people(dir, { refresh = false, maxAge = 10 * 60000, ...opts } = {}) {
  let doc = readJson(cacheFile(dir), null);
  if (refresh || !doc || Date.now() - Date.parse(doc.at || 0) > maxAge) doc = refreshPeople(dir, opts);
  const me = whoAmI(dir);
  const list = (doc.people || []).map((p) => ({ login: p.login, name: p.name, avatar: p.avatar || null, isMe: me.handles.includes(p.login) || (!!p.email && p.email.toLowerCase() === String(me.email).toLowerCase()) }));
  // me first; with a gh login I am never missing (local stores, offline teams)
  if (doc.me && doc.me.login && !list.some((p) => p.login === doc.me.login)) list.unshift({ login: doc.me.login, name: doc.me.name, avatar: doc.me.avatar || null, isMe: true });
  return list.sort((a, b) => b.isMe - a.isMe);
}
