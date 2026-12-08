// Team sync: the report store is a git repo shared by a team.
//   hub.mjs team setup [--repo owner/name] [--public]    create a GitHub repo (gh) + init + first push; prints the join line
//   hub.mjs team init <remote-url>                        make the current store a team repo pushing to an existing remote
//   hub.mjs team join <owner/repo|url> [--dir <path>]     clone a team store and point this kit at it
//   hub.mjs team sync | team status | team rebuild
// What syncs: report.md / meta.json / assets and the append-only op logs (*.log.jsonl, merged with git's union
// driver). Every JSON view (hub.json, comments.json, highlights.json, checklist.json, decisions.json) and
// report.html (committed, so the private Pages shell can show it) is re-rendered locally after each pull, so merges never conflict.
// What stays personal (.gitignore): pins + pinned order, opened / handled markers (hub.local.log.jsonl), reply
// read markers (reads.json), inbox/ (the @claude delivery queue for sessions on THIS machine), locks, tmp files.
// report.md edited on two machines: last writer wins; the older version stays in git history (notice in status).
// Browser ops (static Pages site): one file per op at reports/<id>/ops/*.json; sync folds them into the logs.
// Sync never delivers tags: a tag synced in from a teammate is just a comment (a mention of the agent's person).
// Pages: ON by default from `team setup` (private repo -> sign-in shell only; public -> full site); `team pages off`.
// When on, every sync that moved the shared branch rebuilds gh-pages.
import fs from 'node:fs';
import path from 'node:path';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { paths, hubDir, loadHub, rebuildHub, replayHub, isPersonal, withLock } from './hub-store.mjs';
import { replayLog as replayComments } from './comments-store.mjs';
import { replayLog as replayHighlights } from './highlights-store.mjs';
import { replayLog as replayChecklist } from './checklist-store.mjs';
import { identity, initials, stamp, writeJson } from './oplog.mjs';
import { skillRoot } from './config.mjs';
import { pagesEnabled, pagesMode, setPages, buildAndPublish, pagesUrl, pagesHost, pagesRemote, repoSlug, PAGES_WARNING, modeWhy } from './pages.mjs';
import { parseLog } from './oplog-core.mjs';
import { people as refreshPeopleCache, whoAmI, resolver } from './people.mjs';
import { writePresence, prunePresence, teamAgents } from './team-agents.mjs';
import { listSessions } from './agent-link.mjs';

const run = promisify(execFile);

export const GITIGNORE = `# report hub team store: personal and derived files (rebuilt from the logs after every pull)
hub.json
hub.local.log.jsonl
inbox/
*.lock
*.tmp
reports/*/comments.json
reports/*/highlights.json
reports/*/checklist.json
reports/*/decisions.json
reports/*/reads.json
reports/*/reads.log.jsonl
.DS_Store
`;
export const GITATTRIBUTES = `*.log.jsonl merge=union
`;

const git = (dir, args, opts = {}) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts }).trim();
const gitA = async (dir, args, env) => (await run('git', args, { cwd: dir, encoding: 'utf8', env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...env }, maxBuffer: 1 << 26 })).stdout.trim();
const tryGit = (dir, args) => { try { return git(dir, args); } catch { return ''; } };
const statusFile = (dir) => path.join(dir, '.git', 'hub-team-status.json');
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const canon = (v) => JSON.stringify(v, (k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((key) => [key, x[key]])) : x));

export function isTeam(dir = hubDir()) {
  return fs.existsSync(path.join(dir, '.git')) && !!tryGit(dir, ['config', '--get', 'remote.origin.url']);
}
export const me = (dir = hubDir()) => { const by = identity(dir); return { ...by, initials: initials(by.name) }; };

// ---------- rebuild ----------
const VIEWS = [
  ['comments.log.jsonl', 'comments.json', replayComments],
  ['highlights.log.jsonl', 'highlights.json', replayHighlights],
  ['checklist.log.jsonl', 'checklist.json', replayChecklist],
  ['decisions.log.jsonl', 'decisions.json', replayChecklist],
];
const reportIds = (dir) => { try { return fs.readdirSync(path.join(dir, 'reports')).filter((n) => fs.statSync(path.join(dir, 'reports', n)).isDirectory()); } catch { return []; } };

// Rebuild every JSON view from its log (only files whose content changes are written) and re-render reports
// whose report.html is missing or older than report.md. Returns {changed:[relative paths], rendered:[ids]}.
export async function rebuild(dir = hubDir(), { render = true } = {}) {
  const changed = [], rendered = [];
  const before = canon(loadHub(dir));
  if (fs.existsSync(paths(dir).log) || fs.existsSync(paths(dir).localLog)) {
    const h = rebuildHub(dir);
    if (canon(h) !== before) changed.push('hub.json');
  }
  for (const id of reportIds(dir)) {
    const d = paths(dir).report(id);
    for (const [log, view, fn] of VIEWS) {
      const lf = path.join(d, log), vf = path.join(d, view);
      if (!fs.existsSync(lf)) continue;
      withLock(vf + '.lock', () => {
        const { doc } = fn(lf);
        if (canon(doc) !== canon(readJson(vf, null))) { writeJson(vf, doc); changed.push(`reports/${id}/${view}`); }
      });
    }
    const md = path.join(d, 'report.md'), html = path.join(d, 'report.html');
    const mt = (f) => { try { return fs.statSync(f).mtimeMs; } catch { return 0; } };
    if (render && fs.existsSync(md) && mt(html) < mt(md)) {
      try { const { renderInto } = await import('./hub.mjs'); renderInto(dir, id); rendered.push(id); } catch (e) { console.warn(`team rebuild render ${id}: ${e.message.split('\n')[0]}`); }
    }
  }
  return { changed, rendered };
}

// Stores older than the op log (or with ops logged before ids were recorded) do not replay to their current
// JSON. Before the first team commit, append one {op:'_base', doc} line holding the current document, so a
// rebuild on any clone starts from exactly what this machine has. Personal hub state becomes local ops.
export function seedBase(dir) {
  const seeded = [];
  const st = () => stamp(dir);
  const p = paths(dir);
  if (fs.existsSync(p.hub)) {
    const cur = loadHub(dir);
    const shared = JSON.parse(JSON.stringify(cur));
    for (const r of shared.reports) { delete r.pinned; delete r.opened; delete r.handled; }
    const replayed = replayHub(dir);
    for (const r of replayed.reports) { delete r.pinned; delete r.opened; delete r.handled; }
    if (canon(replayed) !== canon(shared)) { fs.appendFileSync(p.log, JSON.stringify({ ...st(), op: { op: '_base', doc: shared } }) + '\n'); seeded.push('hub.log.jsonl'); }
    if (!fs.existsSync(p.localLog)) {
      const ops = [];
      for (const r of cur.reports) {
        if (r.pinned) ops.push({ op: 'move', id: r.id, pinned: true, before: null });
        if (r.opened) ops.push({ op: 'opened', id: r.id, _at: r.opened });
        for (const [key, at] of Object.entries(r.handled || {})) ops.push({ op: 'handled', id: r.id, key, _at: at });
      }
      if (ops.length) fs.writeFileSync(p.localLog, ops.map((op) => JSON.stringify({ ...st(), op })).join('\n') + '\n');
    }
  }
  for (const id of reportIds(dir)) {
    const d = paths(dir).report(id);
    for (const [log, view, fn] of VIEWS) {
      const vf = path.join(d, view);
      if (!fs.existsSync(vf)) continue;
      const cur = readJson(vf, null);
      if (!cur) continue;
      const lf = path.join(d, log);
      if (canon(fn(lf).doc) !== canon(cur)) { fs.appendFileSync(lf, JSON.stringify({ ...st(), op: { op: '_base', doc: cur } }) + '\n'); seeded.push(`reports/${id}/${log}`); }
    }
  }
  return seeded;
}

// ---------- init / setup / join ----------
function writeRepoFiles(dir) {
  const gi = path.join(dir, '.gitignore');
  const have = fs.existsSync(gi) ? fs.readFileSync(gi, 'utf8') : '';
  // report.html used to be ignored; it is committed now (the private Pages shell reads it from the repo)
  const kept = have.split('\n').filter((l) => l !== 'reports/*/report.html');
  const add = GITIGNORE.split('\n').filter((l) => l && !kept.includes(l));
  const next = kept.join('\n').replace(/\n*$/, '') + (add.length ? (kept.join('').trim() ? '\n' : '') + add.join('\n') : '') + '\n';
  if (next.trim() !== have.trim()) fs.writeFileSync(gi, next.replace(/^\n+/, ''));
  const ga = path.join(dir, '.gitattributes');
  const hga = fs.existsSync(ga) ? fs.readFileSync(ga, 'utf8') : '';
  if (!hga.includes('merge=union')) fs.writeFileSync(ga, hga + GITATTRIBUTES);
}
const branchOf = (dir) => tryGit(dir, ['rev-parse', '--abbrev-ref', 'HEAD']) || 'main';

// Make `dir` a team repo pushing to `remote`. Safe to re-run.
export function init(dir, remote, { push = true } = {}) {
  if (!remote) throw new Error('usage: hub.mjs team init <remote-url>');
  fs.mkdirSync(dir, { recursive: true });
  if (!fs.existsSync(path.join(dir, '.git'))) git(dir, ['init', '-q', '-b', 'main']);
  writeRepoFiles(dir);
  const seeded = seedBase(dir);
  // anything already tracked that is now personal/derived leaves the index (files stay on disk)
  tryGit(dir, ['rm', '-r', '-q', '--cached', '--ignore-unmatch', 'hub.json', 'hub.local.log.jsonl', 'inbox']);
  git(dir, ['add', '-A']);
  if (tryGit(dir, ['status', '--porcelain'])) git(dir, ['commit', '-q', '-m', 'report hub: team init']);
  if (tryGit(dir, ['config', '--get', 'remote.origin.url'])) git(dir, ['remote', 'set-url', 'origin', remote]);
  else git(dir, ['remote', 'add', 'origin', remote]);
  let error = null;
  if (push) { try { git(dir, ['push', '-q', '-u', 'origin', `HEAD:${branchOf(dir)}`]); } catch (e) { error = String(e.stderr || e.message).trim().split('\n').pop(); } }
  saveStatus(dir, { ...loadStatus(dir), enabled: true, remote, error, lastSync: error ? null : new Date().toISOString() });
  return { dir, remote, seeded, error };
}

export const repoUrl = (t) => (/^[\w.-]+\/[\w.-]+$/.test(t) ? `https://github.com/${t}.git` : t);
export const joinLine = (repo) => `node ${path.join(skillRoot, 'scripts', 'hub.mjs')} team join ${repo}`;

// One command: create the GitHub repo (private unless --public), init this store, first push, print the join line.
// Pages is ON by default. Private reports repo: a separate PUBLIC repo <name>-hub holds only the app shell (free on
// any plan; the shell reads the private repo with each reader's own token). --pages-on-repo serves the shell from the
// private repo itself instead (needs a plan with private Pages). Public reports repo: the full site on that repo.
export async function setup(dir, { repo, public: pub = false, pages = true, pagesOnRepo = false, gh = 'gh' } = {}) {
  let name = repo;
  if (!name) {
    const login = execFileSync(gh, ['api', 'user', '--jq', '.login'], { encoding: 'utf8' }).trim();
    name = `${login}/agent-reports`;
  }
  execFileSync(gh, ['repo', 'create', name, pub ? '--public' : '--private', '--description', 'Shared report hub (agent reports + comments)'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const res = init(dir, repoUrl(name));
  let pagesRes = null;
  if (pages) pagesRes = await enablePages(dir, { gh, repo: name, mode: pub ? 'public' : 'private', shellRepo: !pub && !pagesOnRepo });
  return { ...res, repo: name, join: joinLine(name), pages: pagesRes };
}

const ghTry = (gh, args) => { try { execFileSync(gh, args, { stdio: ['ignore', 'pipe', 'pipe'] }); return null; } catch (e) { const m = String(e.stderr || e.message); return /already|409|exists/i.test(m) ? null : m.trim().split('\n').pop(); } };
// Turn the Pages site on: flag (git config hub.pages), first build pushed to gh-pages, then ask GitHub to serve it
// (best effort; needs gh). shellRepo (default for a private repo): create the public <repo>-hub repo for the shell.
// shellUrl overrides that repo's push URL (tests use a local bare repo). Off just stops publishing.
export async function enablePages(dir, { gh = 'gh', repo = repoSlug(dir), serve = true, mode, shellRepo, shellUrl } = {}) {
  if (!mode && repo) { try { mode = execFileSync(gh, ['api', `repos/${repo}`, '--jq', '.private'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim() === 'false' ? 'public' : 'private'; } catch {} }
  mode ||= 'private';
  if (shellRepo === undefined) shellRepo = mode === 'private';
  const hubRepo = shellRepo && repo ? `${repo}-hub` : null;
  let error = null;
  if (hubRepo && serve) error = ghTry(gh, ['repo', 'create', hubRepo, '--public', '--description', 'App shell for a private report hub (no report content here; readers sign in with GitHub)']);
  const r = setPages(dir, true, mode, { remote: hubRepo ? (shellUrl || repoUrl(hubRepo)) : false });
  if (hubRepo) { try { execFileSync('git', ['config', 'hub.pagesHostRepo', hubRepo], { cwd: dir }); } catch {} }
  // first build now, so GitHub has a gh-pages branch to serve
  let first = null;
  try { first = await buildAndPublish(dir); } catch (e) { error ||= String(e.stderr || e.message).trim().split('\n').pop(); }
  const host = hubRepo || repo;
  if (serve && host) error ||= ghTry(gh, ['api', '-X', 'POST', `repos/${host}/pages`, '-f', 'source[branch]=gh-pages', '-f', 'source[path]=/']);
  const url = pagesUrl(host);
  saveStatus(dir, { ...loadStatus(dir), pages: { enabled: true, mode: r.mode, url, shellRepo: hubRepo, error, lastBuild: first ? new Date().toISOString() : null, builtFor: null } });
  return { ...r, url, shellRepo: hubRepo, error };
}
export function disablePages(dir) { const r = setPages(dir, false); saveStatus(dir, { ...loadStatus(dir), pages: { enabled: false, url: r.url } }); return r; }

// Clone a team store into `dir` (default: the configured store, when it is empty or missing) and point the kit
// at it. The kit reads its store from report-kit.config.json (storeDir); REPORT_HUB_DIR still wins if set.
export async function join(target, { dir, configure = true } = {}) {
  if (!target) throw new Error('usage: hub.mjs team join <owner/repo|url> [--dir <path>]');
  const dest = path.resolve(dir || hubDir());
  if (fs.existsSync(dest) && fs.readdirSync(dest).length) {
    if (isTeam(dest) && tryGit(dest, ['config', '--get', 'remote.origin.url']) === repoUrl(target)) return { dir: dest, already: true, ...(await rebuild(dest)) };
    throw new Error(`${dest} is not empty: pass --dir <new folder> (your current store stays as it is)`);
  }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  git(path.dirname(dest), ['clone', '-q', repoUrl(target), dest]);
  const res = await rebuild(dest);
  let config = null;
  if (configure && path.resolve(hubDir()) !== dest) {
    const cf = path.join(skillRoot, 'report-kit.config.json');
    const cur = readJson(cf, {});
    fs.writeFileSync(cf, JSON.stringify({ ...cur, storeDir: dest }, null, 2) + '\n');
    config = cf;
  }
  saveStatus(dest, { enabled: true, remote: repoUrl(target), lastSync: new Date().toISOString(), error: null });
  return { dir: dest, config, envHint: `REPORT_HUB_DIR=${dest}`, ...res };
}

// ---------- status ----------
export function loadStatus(dir = hubDir()) { return readJson(statusFile(dir), {}); }
function saveStatus(dir, s) { try { writeJson(statusFile(dir), s); } catch {} }
export function status(dir = hubDir()) {
  if (!isTeam(dir)) return { enabled: false, remote: null, ahead: 0, behind: 0, lastSync: null, error: null, me: me(dir) };
  const s = loadStatus(dir);
  let ahead = 0, behind = 0;
  const c = tryGit(dir, ['rev-list', '--left-right', '--count', 'HEAD...@{u}']);
  if (c) [ahead, behind] = c.split(/\s+/).map(Number);
  const dirty = !!tryGit(dir, ['status', '--porcelain']);
  return { enabled: true, remote: tryGit(dir, ['config', '--get', 'remote.origin.url']), ahead: ahead + (dirty ? 1 : 0), behind, dirty, lastSync: s.lastSync || null, error: s.error || null, errorDetail: s.errorDetail || null, syncing: !!s.syncing, notices: s.notices || [], pages: { enabled: pagesEnabled(dir), mode: pagesMode(dir), url: pagesUrl(pagesHost(dir)), shellRepo: pagesRemote(dir) ? pagesHost(dir) : null, lastBuild: (s.pages || {}).lastBuild || null, error: (s.pages || {}).error || null }, me: me(dir) };
}

// ---------- browser ops + @claude routing ----------
// Fold reports/<id>/ops/*.json (written by the static site) into reports/<id>/<kind>.log.jsonl; remove the files.
export function ingestOps(dir) {
  let n = 0;
  for (const id of reportIds(dir)) {
    const od = path.join(paths(dir).report(id), 'ops');
    let files = [];
    try { files = fs.readdirSync(od).filter((f) => f.endsWith('.json')); } catch { continue; }
    for (const f of files.sort()) {
      const fp = path.join(od, f);
      try {
        const { kind, line } = JSON.parse(fs.readFileSync(fp, 'utf8'));
        if (['comments', 'highlights', 'checklist', 'decisions'].includes(kind) && line && line.oid && line.op && line.by) {
          const lf = path.join(paths(dir).report(id), `${kind}.log.jsonl`);
          const have = fs.existsSync(lf) ? fs.readFileSync(lf, 'utf8') : '';
          if (!have.includes(`"oid":"${line.oid}"`)) fs.appendFileSync(lf, (have && !have.endsWith('\n') ? '\n' : '') + JSON.stringify(line) + '\n');
          n++;
        }
      } catch {}
      fs.rmSync(fp, { force: true });
    }
    try { if (!fs.readdirSync(od).length) fs.rmdirSync(od); } catch {}
  }
  return n;
}
// ---------- sync ----------
const inflight = new Map();
export function sync(dir = hubDir(), opts = {}) {
  const key = path.resolve(dir);
  if (!inflight.has(key)) inflight.set(key, doSync(dir, opts).finally(() => inflight.delete(key)));
  return inflight.get(key);
}

const shortErr = (e) => String((e && (e.stderr || e.message)) || e).trim().split('\n').map((l) => l.trim()).filter(Boolean).join(' ').slice(0, 400) || 'sync failed';
// A sync failure in plain words: what happened + what to do (the raw git text stays in status.errorDetail).
export function syncHelp(raw, remote = 'the team repo') {
  const m = String(raw || '');
  if (/Authentication failed|Permission denied|could not read Username|terminal prompts disabled|Repository not found|\b403\b/i.test(m)) return `GitHub refused access to ${remote}. Run "gh auth login" in a terminal, or ask the repo owner to add you as a collaborator. Your changes are saved here.`;
  if (/could not finish the rebase/.test(m)) return 'Two edits collided and could not be merged by themselves. Nothing was lost; your version is kept on this computer. Try Sync again, or ask for help.';
  if (/Could not resolve host|unable to access|Connection (refused|reset|timed out)|timed out|Network is unreachable|Could not read from remote|does not appear to be a git repository|No such file|unable to connect/i.test(m)) return "Can't reach the team repo right now (offline?). Your changes are saved here and will sync by themselves when the connection is back.";
  if (/non-fast-forward|rejected/.test(m)) return 'Someone pushed at the same moment. The hub will try again in a few seconds; nothing to do.';
  return 'Sync stopped before it finished. Your changes are saved here; it will try again in 30 seconds.';
}
async function commitAll(dir) {
  await gitA(dir, ['add', '-A']);
  if (!(await gitA(dir, ['status', '--porcelain']))) return false;
  const by = identity(dir);
  await gitA(dir, ['commit', '-q', '-m', `hub: sync ${by.name} ${new Date().toISOString().slice(0, 16)}Z`]);
  return true;
}

// Resolve a stopped rebase. In a rebase "ours" = upstream, "theirs" = the local commit being replayed.
// *.log.jsonl: keep both sides' lines. Anything else (report.md): last writer (by commit time) wins.
async function resolveRebase(dir, notices) {
  for (let guard = 0; guard < 200; guard++) {
    if (!fs.existsSync(path.join(dir, '.git', 'rebase-merge')) && !fs.existsSync(path.join(dir, '.git', 'rebase-apply'))) return;
    const files = (await gitA(dir, ['diff', '--name-only', '--diff-filter=U'])).split('\n').filter(Boolean);
    const mine = await gitA(dir, ['rev-parse', 'REBASE_HEAD']).catch(() => '');
    for (const f of files) {
      if (f.endsWith('.log.jsonl')) {
        const side = async (s) => gitA(dir, ['show', `:${s}:${f}`]).catch(() => '');
        const lines = [...new Set([...(await side(2)).split('\n'), ...(await side(3)).split('\n')].filter(Boolean))];
        fs.writeFileSync(path.join(dir, f), lines.join('\n') + '\n');
        await gitA(dir, ['add', '--', f]);
        continue;
      }
      const tMine = Number(mine ? await gitA(dir, ['log', '-1', '--format=%ct', mine]) : 0);
      const tUp = Number((await gitA(dir, ['log', '-1', '--format=%ct', 'HEAD', '--', f]).catch(() => '')) || 0);
      const keepMine = tMine >= tUp;
      const take = async (s) => { await gitA(dir, ['checkout', s, '--', f]); await gitA(dir, ['add', '--', f]); };
      try { await take(keepMine ? '--theirs' : '--ours'); } catch { try { await take(keepMine ? '--ours' : '--theirs'); } catch { await gitA(dir, ['rm', '-q', '--', f]).catch(() => {}); } }
      const older = keepMine ? (await gitA(dir, ['rev-parse', 'HEAD'])) : mine;
      // keep the losing local version reachable (an upstream loser is already in the shared history)
      if (!keepMine && mine) await gitA(dir, ['update-ref', `refs/hub-replaced/${Date.now()}`, mine]).catch(() => {});
      const m = f.match(/^reports\/([^/]+)\//);
      notices.push({ id: `${Date.now().toString(36)}-${notices.length}`, at: new Date().toISOString(), file: f, report: m ? m[1] : null, kept: keepMine ? 'yours' : 'theirs', older: older.slice(0, 12) });
    }
    try { await gitA(dir, ['-c', 'core.editor=true', 'rebase', '--continue'], { GIT_EDITOR: 'true' }); }
    catch (e) { if (!/conflict|CONFLICT|could not apply/i.test(String(e.stdout || '') + String(e.stderr || ''))) { const left = (await gitA(dir, ['diff', '--name-only', '--diff-filter=U'])).trim(); if (!left && !fs.existsSync(path.join(dir, '.git', 'rebase-merge')) && !fs.existsSync(path.join(dir, '.git', 'rebase-apply'))) return; } }
  }
  await gitA(dir, ['rebase', '--abort']).catch(() => {});
  throw new Error('could not finish the rebase');
}

// opts.agents: this machine's agent sessions (tests); default `claude agents --json` (REPORT_TEAM_AGENTS=off: none)
async function doSync(dir, opts = {}) {
  if (!isTeam(dir)) return status(dir);
  const prev = loadStatus(dir);
  saveStatus(dir, { ...prev, syncing: true });
  const notices = [];
  let error = null, rebuilt = { changed: [], rendered: [] }, pages = prev.pages || null;
  const routed = []; // kept in the result for old callers: sync never delivers tags
  try {
    writeRepoFiles(dir); // migrates older team repos (report.html is committed now)
    // presence: this machine's heartbeat + advertised agent sessions (written at most every 5 min unless changed)
    try {
      const list = opts.agents || (process.env.REPORT_TEAM_AGENTS === 'off' ? null : (await listSessions()).list);
      if (list) writePresence(dir, list);
      prunePresence(dir);
    } catch {}
    await commitAll(dir);
    const branch = branchOf(dir);
    const before = await gitA(dir, ['rev-parse', 'HEAD']);
    let pulled = false;
    try {
      await gitA(dir, ['fetch', '-q', 'origin']);
      pulled = true;
    } catch (e) { error = shortErr(e); }
    if (pulled && (await gitA(dir, ['ls-remote', '--heads', 'origin', branch]).catch(() => ''))) {
      try { await gitA(dir, ['-c', 'rebase.autoStash=true', 'rebase', '-q', `origin/${branch}`]); }
      catch { await resolveRebase(dir, notices); }
    }
    const ingested = ingestOps(dir);
    if (ingested || (pulled && (await gitA(dir, ['rev-parse', 'HEAD'])) !== before)) rebuilt = await rebuild(dir);
    if (pulled) { try { refreshPeopleCache(dir); } catch {} } // people for @mentions (cached; refetched when older than 10 min)
    if (pulled) {
      await commitAll(dir); // anything written while we pulled
      for (let i = 0; i < 2; i++) {
        try { await gitA(dir, ['push', '-q', '-u', 'origin', `HEAD:${branch}`]); break; }
        catch (e) {
          if (i) throw e;
          await gitA(dir, ['fetch', '-q', 'origin']);
          try { await gitA(dir, ['rebase', '-q', `origin/${branch}`]); } catch { await resolveRebase(dir, notices); }
          rebuilt = await rebuild(dir);
        }
      }
      // Pages: rebuild + push gh-pages on every sync where the shared branch moved since the last build
      const headNow = await gitA(dir, ['rev-parse', 'HEAD']);
      if (pagesEnabled(dir) && (!pages || pages.builtFor !== headNow)) {
        try { const b = await buildAndPublish(dir); pages = { enabled: true, url: b.url, lastBuild: new Date().toISOString(), builtFor: headNow, error: null, commit: b.commit }; }
        catch (e) { pages = { ...(pages || {}), enabled: true, error: shortErr(e) }; }
      }
    }
  } catch (e) { error = shortErr(e); }
  const all = [...(prev.notices || []), ...notices].slice(-20);
  saveStatus(dir, { ...prev, enabled: true, syncing: false, error: error ? syncHelp(error, tryGit(dir, ['config', '--get', 'remote.origin.url'])) : null, errorDetail: error || null, notices: all, pages, ...(notices.length ? { lastConflictAt: new Date().toISOString() } : {}), lastSync: error ? prev.lastSync || null : new Date().toISOString(), lastChanged: rebuilt.changed });
  return { ...status(dir), replaced: notices, changed: rebuilt.changed, rendered: rebuilt.rendered, routed };
}

// Auto-sync for the hub server: every `every` ms (30 s), and `debounce` ms after a local change settles.
// Quiet when offline (status.error only). REPORT_TEAM_SYNC=off disables it.
export function startAutoSync(dir = hubDir(), { every = 30000, debounce = 5000, poll = 2000, onSync } = {}) {
  if (process.env.REPORT_TEAM_SYNC === 'off' || !isTeam(dir)) return { stop() {}, enabled: false };
  let dirtySince = 0, lastRun = 0, busy = false;
  const go = async () => {
    if (busy) return;
    busy = true;
    try { const s = await sync(dir); lastRun = Date.now(); dirtySince = 0; if (onSync) onSync(s); } catch {} finally { busy = false; }
  };
  const t = setInterval(async () => {
    if (busy) return;
    let dirty = false;
    try { dirty = !!(await gitA(dir, ['status', '--porcelain'])); } catch {}
    const now = Date.now();
    if (dirty && !dirtySince) dirtySince = now;
    if ((dirty && now - dirtySince >= debounce) || now - lastRun >= every) go();
  }, poll);
  t.unref?.();
  lastRun = Date.now();
  go();
  // the page calls this on window focus: sync now unless one ran in the last `minGap` ms
  const now = async (minGap = 10000) => { if (Date.now() - lastRun < minGap) return status(dir); await go(); return status(dir); };
  return { stop() { clearInterval(t); }, enabled: true, sync: go, now };
}

export { isPersonal, setPages, PAGES_WARNING, modeWhy };

// ---------- sidebar footer: everything in one cheap call (cached 5 s) ----------
const footCache = new Map();
export async function footer(dir = hubDir(), { maxAge = 5000, agents } = {}) {
  const key = path.resolve(dir), c = footCache.get(key);
  if (!agents && c && Date.now() - c.at < maxAge) return c.data;
  const me0 = whoAmI(dir), myself = { name: me0.name, email: me0.email, login: me0.login, initials: initials(me0.name) };
  const list = agents || (process.env.REPORT_TEAM_AGENTS === 'off' ? [] : ((await listSessions()).list || []));
  const n = (k) => list.filter((a) => a.state === k).length;
  const myAgents = { busy: n('busy'), waiting: n('blocked'), idle: n('idle'), total: list.length, list: list.map((a) => ({ name: a.name, status: a.state, kind: a.kind })) };
  let data;
  const who = resolver(dir);
  const meCard = () => { const w = who({ name: me0.name, email: me0.email }) || {}; return { login: me0.login || w.login, name: me0.name, avatar: w.avatar || null, isMe: true, state: 'online', lastSeen: new Date().toISOString(), agents: { live: myAgents.total - n('stopped'), total: myAgents.total, busy: myAgents.busy } }; };
  // a local store still shows one person: me (git config / gh identity)
  if (!isTeam(dir)) data = { local: true, label: 'Not shared', action: 'Set up team', people: [meCard()], online: 1, me: myself, myAgents };
  else {
    const s = status(dir), st = loadStatus(dir), slug = repoSlug(dir);
    const state = s.syncing ? 'syncing' : s.error ? 'offline' : st.lastConflictAt && Date.now() - Date.parse(st.lastConflictAt) < 10 * 60000 ? 'conflict' : 'synced';
    const known = refreshPeopleCache(dir);
    const avatars = new Map(known.map((p) => [p.login, p]));
    const people = teamAgents(dir).map((g) => {
      const best = g.machines.reduce((a, m) => (!a || m.lastSeen > a.lastSeen ? m : a), null);
      const p = avatars.get(String(g.person.login || '').toLowerCase()) || {};
      const w = who({ name: g.person.name, email: g.person.email }) || {};
      return { login: g.person.login, name: g.person.name || p.name, avatar: p.avatar || w.avatar || null, isMe: g.isMe, state: best ? best.state : 'offline', lastSeen: best ? best.lastSeen : null,
        agents: { live: g.agents.filter((a) => a.online).length, total: g.agents.length, busy: g.agents.filter((a) => a.online && a.status === 'busy').length } };
    });
    // everyone else we know (collaborators / git authors) who has no hub heartbeat yet: shown as offline
    for (const p of known) if (!people.some((x) => String(x.login || '').toLowerCase() === p.login)) people.push({ login: p.login, name: p.name, avatar: p.avatar, isMe: p.isMe, state: 'offline', lastSeen: null, agents: { live: 0, total: 0, busy: 0 } });
    if (!people.some((x) => x.isMe)) people.push(meCard());
    people.sort((a, b) => ({ online: 0, idle: 1, offline: 2 }[a.state] - { online: 0, idle: 1, offline: 2 }[b.state]) || (b.isMe - a.isMe));
    data = { local: false, repo: { slug, url: slug ? `https://github.com/${slug}` : s.remote, branch: branchOf(dir) },
      sync: { state, lastSync: s.lastSync, ahead: s.ahead, behind: s.behind, error: s.error },
      pages: s.pages, people, online: people.filter((p) => p.state === 'online').length, me: myself, myAgents };
  }
  footCache.set(key, { at: Date.now(), data });
  return data;
}
