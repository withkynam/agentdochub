#!/usr/bin/env node
// Serve reports on localhost (127.0.0.1 only).
//   node serve-report.mjs --hub [--port 4790]          the report hub (all reports, sidebar, comments per report)
//   node serve-report.mjs <report.html> [--port 4790]   one report file with comments next to it
// Comments: GET/POST comments (one op per POST, never a whole file). Files are read fresh on every request.
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { commentsPathFor, load, applyToFile } from './comments-store.mjs';
import { hubDir, paths, loadHub, hubOp, topKeys, childKeys, parentOf } from './hub-store.mjs';
import { reference, renderInto } from './hub.mjs';
import { renderHtml } from './render-store.mjs';
import { createLive, versionOf } from './live.mjs';
import { listSessions, statusOf, writeSessionMap, deliverNow, compactRef, sendPayload, tagged, setClaudePending, claudePending, allAgents, rememberInteractive, wasInteractive, interactiveInfo, currentNames, nameNow, idForName, forkOf, readForks } from './agent-link.mjs';
// "Work runs in": how hub work runs -> 'direct' (Main chat) | 'subagent' | 'fork' | 'background'. The request's own
// choice (Send panel, Edit popup, or a boolean) wins, else my per-report setting (r.myFork; an old `true` =
// 'subagent'). A target that is itself a child (fork or background session) gets it directly: follow-ups stay there.
const RUN_MODES = ['direct', 'subagent', 'fork', 'background'];
export function runMode(r, override) {
  const mine = r && r.myFork ? (RUN_MODES.includes(r.myFork) ? r.myFork : 'subagent') : 'direct';
  if (RUN_MODES.includes(override)) return override;
  if (override === false) return 'direct';
  if (override === true) return mine === 'direct' ? 'subagent' : mine;
  return mine;
}
const runOpts = (dir, r, override, ow, kind) => {
  const m = runMode(r, override);
  if (forkOf(dir, ow) || m === 'direct') return {};
  return m === 'fork' ? { fork: { kind } } : m === 'background' ? { fork: { kind, fresh: true } } : { subagent: true };
};
// owner = the hub's owner field, else the author recorded when the report was added
// "@<name>" in the text, ending at a word boundary ("@l6b2-tmp" does not match inside "@l6b2-tmp-x")
export function hasChip(text, name) {
  const esc = String(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^\\w@-])@${esc}(?![\\w-])`).test(String(text || ''));
}
// The agent a plain follow-up reply goes to: the session of the LAST agent reply in the thread (the user's own
// newest message is already in the thread, so look before it). null = no agent has replied yet (human-only).
// names = sessionId -> current name (currentNames): a reply written before a /rename routes to the new name.
export function followUpTarget(t, fallback, names = null) {
  const ms = (t.messages || []).filter((m) => !m.deleted && m.author === 'claude');
  if (!ms.length) return null;
  const last = ms[ms.length - 1], nm = last.agent ? nameNow(names, last.agent) : '';
  return (nm && nm !== 'claude' ? nm : null) || fallback || null;
}
// The agent session that @claude, Send comments to agent, follow-ups (and Edit) use for report r on THIS machine:
// my personal pick (hub.local, never synced), else the report's agent session. Resolved by session id first so a
// /rename keeps working, then by name; a changed name is written back (and a missing id recorded once, for my
// own sessions only). -> {name, sessionId, mine} | null
export function agentOf(dir, r, list) {
  if (!r) return null;
  const pick = r.myAgent && r.myAgent.name ? r.myAgent : null;
  let name = pick ? pick.name : ownerOf(dir, r), sid = pick ? pick.sessionId || null : r.ownerSessionId || null;
  if (!name) return null;
  if (Array.isArray(list)) {
    const live = sid && list.find((x) => x.sessionId === sid);
    if (live && live.name && live.name !== name) {
      name = live.name;
      try { hubOp(pick ? { op: 'my-agent', id: r.id, name, sessionId: sid } : { op: 'owner', id: r.id, owner: name, ownerSessionId: sid, rename: true }, dir); } catch (e) { console.warn(`agent rename: ${e.message}`); }
    }
    if (!sid) {
      const byName = list.find((x) => x.name === name && x.sessionId);
      if (byName) {
        sid = byName.sessionId;
        const mineToRecord = pick || !team.isTeam(dir) || tagents.reportAgentIsMine(dir, r);
        if (mineToRecord) try { hubOp(pick ? { op: 'my-agent', id: r.id, name, sessionId: sid } : { op: 'owner', id: r.id, owner: name, ownerSessionId: sid, rename: true }, dir); } catch (e) { console.warn(`agent id: ${e.message}`); }
      }
    }
  }
  return { name, sessionId: sid, mine: !!pick };
}
function ownerOf(dir, r) { if (r.owner) return r.owner; try { return JSON.parse(fs.readFileSync(path.join(paths(dir).report(r.id), 'meta.json'), 'utf8')).author || null; } catch { return null; } }
import { config } from './config.mjs';
import { suggestSkills, suggestFiles, fileInRepo, fuzzy } from './suggest.mjs';
import { VENDOR, vendorPath } from './viz.mjs';
import { checklistPathFor, loadChecklist, checkToFile } from './checklist-store.mjs';
import { isMain } from './is-main.mjs';
import { reportTemplateFiles, renderReport } from './report-lib.mjs';
import { scriptHashes, reportCsp } from './sanitize.mjs';
import { highlightsPathFor, load as loadHighlights, applyToFile as applyHighlight, migrateNotes } from './highlights-store.mjs';
import { needsYou, readOp, inboxQuery } from './needs-you.mjs';
import { people as teamPeople, withWho, reportPerson, whoAmI } from './people.mjs';
import * as team from './team.mjs';
import * as edits from './edit-jobs.mjs'; // lane 8
import { writeBase } from './update-notes.mjs'; // update notes
import * as att from './attachments.mjs'; // attachments
import { cleanFiles, sendable } from './comments-core.mjs'; // attachments; per-report open count
import { stablePath } from './agent-link.mjs';
import * as tagents from './team-agents.mjs';
import { checkRequest } from './local-guard.mjs';
import { iconRoute } from './favicon.mjs';
import { matcher } from './search-core.mjs'; // search: the one matcher for "Search reports" and the search inside a report
import * as access from './team-access.mjs';
import { phoneStatus, saveToken, useGhToken, forgetToken, phoneLink, isLocalRequest } from './phone.mjs';

const TYPES = { '.js': 'text/javascript; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml' };
function checklistRoute(req, send, file) {
  if (req.method === 'GET') return send(200, loadChecklist(file));
  if (req.method !== 'POST') return send(405, { error: 'method' });
  readBody(req, (body) => { try { send(200, checkToFile(file, JSON.parse(body))); } catch (e) { send(400, { error: e.message }); } });
}
// /vendor/<lib>.min.js: one shared copy of Mermaid / Vega for every report page.
function vendorRoute(p, res, send) {
  const m = p.match(/^\/vendor\/([a-z.-]+)$/);
  if (!m || !VENDOR.includes(m[1])) return false;
  res.writeHead(200, { 'content-type': TYPES['.js'], 'cache-control': 'max-age=86400' });
  res.end(fs.readFileSync(vendorPath(m[1])));
  return true;
}
function sendFile(res, send, file) {
  const t = TYPES[path.extname(file).toLowerCase()];
  if (!t || !fs.existsSync(file)) return send(404, { error: 'not found' });
  res.writeHead(200, { 'content-type': t, 'cache-control': 'max-age=60' });
  res.end(fs.readFileSync(file));
}

const here = path.dirname(fileURLToPath(import.meta.url));

// The only inline scripts a report page may run: the template's own, hashed once from the kit's OWN render of a
// blank report (plain and --inline-libs), never from a page on disk.
let _csp = null;
export function trustedReportCsp() {
  if (_csp) return _csp;
  const h = new Set();
  for (const inline of [false, true]) for (const x of scriptHashes(renderReport('# x\n\nx\n', { repoRoot: null, inline }), crypto.createHash)) h.add(x);
  return (_csp = reportCsp([...h]));
}
const HTML_HEAD = () => ({ 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'content-security-policy': trustedReportCsp(), 'x-content-type-options': 'nosniff' });

// A report page: ALWAYS rendered here from report.md through the sanitizer. A report.html file is never served
// (it may come from a teammate's commit or an older kit). A render takes ~10 ms, so every request renders.
// A report that cannot render gets a plain "could not render" page, never the file.
function serveReportPage(res, send, dir, id) {
  let page, code = 200;
  try { page = renderHtml(dir, id); } catch (e) {
    const why = String(e.message || e).split('\n')[0].replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
    code = 500;
    page = `<!doctype html><meta charset="utf-8"><title>Could not render</title><body style="font:16px/1.5 system-ui;padding:24px;color-scheme:light dark"><h1 style="font-size:20px">Couldn't render this report</h1><p>${why}</p><p>Fix report.md, then run <code>hub.mjs update ${id}</code>.</p></body>`;
  }
  res.writeHead(code, HTML_HEAD());
  res.end(page);
}

function sender(res) {
  return (code, body, type = 'application/json') => {
    res.writeHead(code, { 'content-type': `${type}; charset=utf-8`, 'cache-control': 'no-store' });
    res.end(type === 'application/json' ? JSON.stringify(body) : body);
  };
}
function readBody(req, cb) {
  let body = '';
  req.on('data', (c) => { body += c; if (body.length > 1e6) req.destroy(); });
  req.on('end', () => cb(body));
}
// whoDir (hub): every message in the answer carries who:{login, name, avatar} (people cache; never the network)
function commentsRoute(req, send, file, onOp, whoDir, prep) {
  const out = (doc) => (whoDir ? withWho(whoDir, doc) : doc);
  // legacy highlight notes become threads before the page reads comments (no race with the highlights GET)
  if (req.method === 'GET') { try { migrateNotes(file.replace(/comments\.json$/, 'highlights.json')); } catch (e) { console.warn(`highlight note migration: ${e.message}`); } return send(200, out(load(file))); }
  if (req.method !== 'POST') return send(405, { error: 'method' });
  readBody(req, (body) => {
    try {
      let op = JSON.parse(body);
      if (!op || typeof op.op !== 'string' || op.op === 'purge' || 'threads' in op) throw new Error('send one op, not a file');
      if (prep) op = prep(op);
      const doc = applyToFile(file, op);
      send(200, out(doc));
      if (onOp) try { onOp(op, doc); } catch (e) { console.warn(`comment hook: ${e.message}`); }
    } catch (e) { send(400, { error: e.message }); }
  });
}

// Highlights: GET the file, POST one op ({op:add|recolor|note|remove|restore, ...}); never a whole file.
function highlightsRoute(req, send, file, whoDir) {
  const out = (doc) => (whoDir ? withWho(whoDir, doc) : doc);
  if (req.method === 'GET') { try { migrateNotes(file); } catch (e) { console.warn(`highlight note migration: ${e.message}`); } return send(200, out(loadHighlights(file))); }
  if (req.method !== 'POST') return send(405, { error: 'method' });
  readBody(req, (body) => {
    try {
      const op = JSON.parse(body);
      if (!op || typeof op.op !== 'string' || 'highlights' in op || 'threads' in op) throw new Error('send one op, not a file');
      send(200, out(applyHighlight(file, op)));
    } catch (e) { send(400, { error: e.message }); }
  });
}

export function createServer(reportPath) {
  const file = commentsPathFor(reportPath);
  return http.createServer((req, res) => {
    const send = sender(res);
    const blocked = checkRequest(req); if (blocked) return send(blocked.status, { error: blocked.error });
    const url = new URL(req.url, 'http://localhost');
    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/' + path.basename(reportPath))) {
      // single-file mode: the page the user rendered with render-report.mjs, with the same CSP as the hub
      res.writeHead(200, HTML_HEAD());
      return res.end(fs.readFileSync(reportPath, 'utf8'));
    }
    if (req.method === 'GET' && vendorRoute(url.pathname, res, send)) return;
    if (iconRoute(req, res, url.pathname.slice(1))) return; // tab icon: the logo
    if (url.pathname === '/comments') return commentsRoute(req, send, file);
    if (url.pathname === '/highlights') return highlightsRoute(req, send, highlightsPathFor(reportPath));
    if (url.pathname === '/checklist') return checklistRoute(req, send, checklistPathFor(file));
    if (url.pathname === '/decisions') return checklistRoute(req, send, file.replace(/comments\.json$/, 'decisions.json'));
    if (req.method === 'GET' && !url.pathname.includes('..')) return sendFile(res, send, path.join(path.dirname(reportPath), decodeURIComponent(url.pathname)));
    send(404, { error: 'not found' });
  });
}

const HUB_OPS = new Set(['icon', 'rename', 'move', 'pin', 'unpin', 'archive', 'unarchive', 'delete', 'restore', 'owner', 'folder-icon', 'folder-add', 'folder-move', 'folder-restore', 'folder-rename', 'folder-archive', 'folder-unarchive', 'folder-delete', 'opened', 'handled', 'unhandled', 'my-agent', 'my-fork']);

// Speed: a value worked out from one file is kept until that file changes. The file is still checked on EVERY
// request (one stat: time, size and inode; every store write is a new file renamed into place), so an answer is
// never older than the file. Only the read + parse is skipped when nothing changed.
// A file changed in the last 2 s is read again every time (a disk with a coarse clock could hide a second edit of
// the same length in the same tick), so the kept value is only used for files that have settled.
function perFile(cache, file, make, empty) {
  let s; try { s = fs.statSync(file); } catch { cache.delete(file); return empty; }
  const key = `${s.mtimeMs}:${s.size}:${s.ino}`, hit = cache.get(file);
  // hit.at = when the kept value was read: it counts only if that read happened after the file had settled
  if (hit && hit.key === key && hit.at - s.mtimeMs > 2000) return hit.val;
  const val = make(file);
  if (cache.size > 2000) cache.clear(); // a long-lived hub: never grow without limit
  cache.set(file, { key, val, at: Date.now() });
  return val;
}
const openCounts = new Map(), searchTexts = new Map();
// bytes of code every report page carries (the template with its parts inlined): the hub page takes it off a
// report's size to tell a light report from a heavy one
let _shell = null;
export function shellBytes() {
  if (_shell == null) { _shell = 0; for (const f of reportTemplateFiles()) { try { _shell += fs.statSync(f).size; } catch {} } }
  return _shell;
}

export function hubView(dir) {
  const h = loadHub(dir);
  h.top = topKeys(h);
  // resolved tree for the page: every live folder's children in order, and its effective parent (deleted ones lift)
  h.order = {};
  for (const f of h.folders) if (!f.deleted) { h.order[f.id] = childKeys(h, f.id); f.pid = parentOf(h, f); }
  const me = whoAmI(dir); // once per answer, not once per report
  for (const r of h.reports) {
    const d = paths(dir).report(r.id);
    // version (same as live.mjs versionOf) + size from one stat of report.html
    try { const s = fs.statSync(path.join(d, 'report.html')); r.v = Math.round(s.mtimeMs); r.size = s.size; } catch { r.v = 0; r.size = 0; }
    r.open = perFile(openCounts, path.join(d, 'comments.json'), (f) => load(f).threads.filter((t) => t.status === 'open' && sendable(t)).length, 0); // an update note nobody replied to is not counted per report
    r.person = reportPerson(dir, r, me); // whose report it is (sidebar avatar filter)
  }
  h.shell = shellBytes();
  return h;
}

// "Search reports": titles and Markdown text of every live report, with the SAME matcher as the search inside a
// report (scripts/search-core.mjs): any typed word matches (stems, irregular forms, prefix, one typo on 5+ letters).
// Order: reports holding the most distinct words first, then words in the title, the exact phrase, words close
// together. Returns up to 30 of [{id, title, archived, n, words, snippet, marks, tmarks}]:
//   n / words = how many of the typed words the report holds ("2/2 words");
//   marks / tmarks = [start, end] of every matched word in snippet / title, for the page to highlight.
// Speed: the index over all reports is built once and kept until a title, a report.md or the list of reports changes.
let _six = null;
const popBits = (m) => { let n = 0; while (m) { n += m & 1; m >>>= 1; } return n; };
export function search(dir, q) {
  if (!String(q || '').trim()) return [];
  const reps = loadHub(dir).reports.filter((x) => !x.deleted);
  // the searchable text of a report: read and cleaned once per version of report.md, not once per keystroke
  const vals = reps.map((r) => perFile(searchTexts, path.join(paths(dir).report(r.id), 'report.md'), (f) => {
    let text = '';
    try { text = fs.readFileSync(f, 'utf8'); } catch {}
    return { flat: text.replace(/^```.*$/gm, ' ').replace(/"(label|text|title|name|id|status|done|total|value|note|from|to|date|type)"\s*:/g, ' ').replace(/[#*`|<>{}\[\]",]/g, ' ').replace(/\s+/g, ' ') };
  }, { flat: '' }));
  const same = _six && _six.dir === dir && _six.vals.length === vals.length && vals.every((v, i) => v === _six.vals[i] && reps[i].id === _six.ids[i] && reps[i].title === _six.titles[i]);
  if (!same) _six = { dir, vals, ids: reps.map((r) => r.id), titles: reps.map((r) => r.title), index: matcher.buildIndex(reps.map((r, i) => ({ text: r.title + '\n' + vals[i].flat }))) };
  const res = matcher.search(_six.index, q);
  if (!res.words) return [];
  const rows = Array.from(matcher.rank(_six.index, res, 120), (h, order) => {
    const tm = Array.from(matcher.marks(reps[h.i].title, res), (m) => [m[0], m[1], m[2]]);
    return { h, order, tm, tn: popBits(tm.reduce((a, m) => a | m[2], 0)) };
  });
  rows.sort((a, b) => b.h.n - a.h.n || b.tn - a.tn || a.order - b.order); // within "n words": words in the title first, then the matcher's order
  return rows.slice(0, 30).map(({ h, tm }) => {
    const r = reps[h.i], flat = vals[h.i].flat;
    let snippet = '';
    const marks = [];
    Array.from(matcher.excerpt(flat, matcher.marks(flat, res), 120)).forEach((p, k) => {
      if (!p.ranges.length && k === 0 && tm.length) return; // the match is in the title only: no body line needed
      snippet += k ? ' … ' : (p.head ? '…' : '');
      for (const g of Array.from(p.ranges)) marks.push([snippet.length + g[0], snippet.length + g[1]]);
      snippet += p.text;
      if (p.tail) snippet += '…';
    });
    return { id: r.id, title: r.title, archived: !!r.archived, n: h.n, words: res.words, snippet: snippet.replace(/…$/, '').trimEnd() + (snippet ? '…' : ''), marks, tmarks: tm.map((m) => [m[0], m[1]]) };
  });
}

// one id for the code this server runs (hub page + report page + renderer): an open page that differs reloads itself
let _build = null;
export function buildId() {
  if (_build) return _build;
  const h = crypto.createHash('sha1');
  for (const f of [path.join(here, '../templates/hub.html'), ...reportTemplateFiles(), path.join(here, '../templates/inline-ui.js'), path.join(here, 'report-lib.mjs'), path.join(here, 'viz.mjs')]) { try { h.update(fs.readFileSync(f)); } catch {} }
  return (_build = h.digest('hex').slice(0, 12));
}
// Team sync routes (git-backed store, see team.mjs):
//   GET  /team/status  {enabled, remote, ahead, behind, dirty, lastSync, error, syncing, notices:[{id,at,file,report,kept,older}], me:{name,email,initials}}
//   POST /team/sync    run a sync now -> status + {replaced:[notices from this sync], changed:[files rebuilt]}
//   GET  /team/me      {name, email, initials}  (the git user = "You")
//   POST /team/setup   {repo?, public?}  gh repo create + init + push -> {repo, join, error}
//   POST /team/init    {remote}          existing remote
//   POST /team/join    {repo, dir?}      clone + point the kit at it -> {dir, restart:true}
//   POST /team/sync-now  page focus: sync unless one ran in the last 10 s -> status (call it on window focus)
//   POST /team/pages   {on, mode?:'private'|'public'}  -> {enabled, mode, url, why}  (private = sign-in shell only)
//   Sign in on phone (loopback only; 403 otherwise; nothing here is ever logged):
//   GET    /team/phone        {team, pages, pagesUrl, repo, hasToken, kind, savedAt, tokenUrl, warning?}
//   POST   /team/phone/token  {token} (fine-grained github_pat_… only) | {useGh:true, confirm:true} (after GH_WARNING)
//   DELETE /team/phone/token  forget it
//   POST   /team/phone/link   -> {svg, expiresAt}  a QR for <pages app>#t=…&ts=…&n=… (valid 2 min, one use per phone)
const url0 = (req) => new URL(req.url, 'http://localhost');
function phoneRoute(req, send, p, dir) {
  if (!isLocalRequest(req)) return send(403, { error: 'phone sign-in is only available on this computer (localhost)' }), true;
  if (p === '/team/phone' && req.method === 'GET') return send(200, phoneStatus(dir)), true;
  if (p === '/team/phone/token' && req.method === 'DELETE') return send(200, forgetToken(dir)), true;
  if (req.method !== 'POST' || !['/team/phone/token', '/team/phone/link'].includes(p)) return send(405, { error: 'method' }), true;
  readBody(req, (body) => {
    try {
      const o = body ? JSON.parse(body) : {};
      if (p === '/team/phone/link') return send(200, phoneLink(dir));
      if (o.useGh) return send(200, useGhToken(dir, { confirm: o.confirm === true }));
      send(200, saveToken(dir, o.token));
    } catch (e) { send(e.needsConfirm ? 409 : 400, { error: e.message, ...(e.needsConfirm ? { needsConfirm: true } : {}) }); }
  });
  return true;
}
function teamRoute(req, res, send, p, dir, onSync, getAuto) {
  if (p === '/team/phone' || p.startsWith('/team/phone/')) return phoneRoute(req, send, p, dir);
  if (p === '/team/status' && req.method === 'GET') return send(200, team.status(dir)), true;
  if (p === '/team/me' && req.method === 'GET') return send(200, team.me(dir)), true;
  // footer: repo, sync state, Pages, people online (presence), me, my agent sessions; cached 5 s
  if (p === '/team/footer' && req.method === 'GET') return team.footer(dir).then((f) => send(200, f), (e) => send(500, { error: e.message })), true;
  // every advertised agent session, grouped by person, for DISPLAY (presence): [{person, isMe, machines:[{machine,host,state,lastSeen}], agents:[{name,slug,status,live,online,lastSeen,machine,label}]}]
  if (p === '/team/agents' && req.method === 'GET') return send(200, tagents.teamAgents(dir)), true;
  // people for @mentions: [{login, name, avatar, isMe}] (GitHub collaborators, else git authors; cached, refreshed on sync)
  // "Give the team access": project collaborators vs reports-repo collaborators. Changes run only on an explicit
  // POST with the exact names the user confirmed (outward-facing: GitHub sends invitations).
  if (p === '/team/access' && req.method === 'GET') return send(200, access.withConfirm(access.accessDiff(dir))), true;
  if ((p === '/team/access/invite' || p === '/team/access/remove') && req.method === 'POST') {
    readBody(req, (body) => {
      try {
        const o = JSON.parse(body || '{}');
        const invite = p === '/team/access/invite', names = invite ? (Array.isArray(o.logins) ? o.logins : []) : [o.login];
        // the confirm token from GET /team/access, bound to these exact names (single use, 5 min)
        if (!access.useConfirm(o.token, invite ? 'invite' : 'remove', names)) return send(409, { error: 'Not confirmed: open "Give the team access" again and press the button there. Nothing was changed.' });
        if (invite) return send(200, { results: access.invite(dir, names), ...access.withConfirm(access.accessDiff(dir)) });
        const r = access.removeAccess(dir, o.login);
        send(200, { results: [r], ...access.withConfirm(access.accessDiff(dir)) });
      } catch (e) { send(400, { error: e.message }); }
    });
    return true;
  }
  if (p === '/team/people' && req.method === 'GET') return send(200, teamPeople(dir, { refresh: url0(req).searchParams.get('refresh') === '1' })), true;
  if (req.method !== 'POST' || !['/team/sync', '/team/sync-now', '/team/setup', '/team/init', '/team/join', '/team/pages'].includes(p)) return false;
  readBody(req, async (body) => {
    try {
      const o = body ? JSON.parse(body) : {};
      if (p === '/team/sync') { const s = await team.sync(dir); if (onSync) onSync(s); return send(200, s); }
      if (p === '/team/sync-now') { const a = getAuto(); return send(200, a && a.now ? await a.now() : team.status(dir)); }
      if (p === '/team/pages') return send(200, o.on ? await team.enablePages(dir, { mode: o.mode, ...(o.onRepo ? { shellRepo: false } : {}) }) : team.disablePages(dir));
      if (p === '/team/setup') { const r = await team.setup(dir, { repo: o.repo, public: !!o.public, pages: o.pages !== false, pagesOnRepo: !!o.pagesOnRepo }); if (onSync) onSync(null, true); return send(200, { ...r, ...team.status(dir) }); }
      if (p === '/team/init') { const r = team.init(dir, o.remote); if (onSync) onSync(null, true); return send(200, { ...r, ...team.status(dir) }); }
      // Join from the hub: the current store already has reports, so the team store goes into a NEW folder next to
      // it (<parent>/<repo name>, -2, -3 … if taken); the current store stays as it is
      let jdir = o.dir;
      if (!jdir && fs.existsSync(dir) && fs.readdirSync(dir).length) {
        const base = path.join(path.dirname(path.resolve(dir)), String(o.repo || 'team').replace(/\.git$/, '').split(/[/:]/).filter(Boolean).pop() || 'team-reports');
        jdir = base; for (let i = 2; fs.existsSync(jdir) && fs.readdirSync(jdir).length; i++) jdir = `${base}-${i}`;
      }
      const r = await team.join(o.repo, { dir: jdir });
      return send(200, { ...r, restart: path.resolve(r.dir) !== path.resolve(dir) });
    } catch (e) { send(400, { error: String(e.stderr || e.message).trim().split('\n').pop() }); }
  });
  return true;
}

// ---------- lane 8: Edit with the agent ----------
//   GET  /r/<id>/edits   {jobs:[newest 30], versions:[{n,at,by,job,note}], agent:<report's agent session>|null, running:bool}
//   POST /r/<id>/edits   {op:'create', instruction, anchor, quote, context, heading} -> {job, delivered}
//                        {op:'undo', job} | {op:'restore', n}  -> {version} (report re-rendered)
//   Errors: {error, fix, code}: plain words (what happened + what to do), never a stack trace.
// Edit always goes to the report's own agent session (same as @claude). Delivery = deliverNow (socket wake,
// inbox fallback). A session that is not running is refused up front with a fix-it message (no job is made).
const fixit = (code, error, fix) => Object.assign(new Error(error), { code, fix });
function editsRoute(req, send, dir, id, d, listSessions, lv, peers = {}) {
  // the target is the same as for @claude / Send: my personal pick, else the report's agent session, by session id
  // first (a renamed session keeps getting its edits) -> agentOf()
  const r = loadHub(dir).reports.find((x) => x.id === id);
  let ow = (agentOf(dir, r, null) || {}).name || null;
  const rowOf = (c) => {
    const rows = allAgents(c.list, peers), a = agentOf(dir, r, rows);
    if (a && a.name) ow = a.name;
    return (a ? (a.sessionId && rows.find((x) => x.sessionId === a.sessionId)) || rows.find((x) => x.name === a.name) : null) || null;
  };
  const fail = (e) => send(e.code === 'internal' || !e.code ? 500 : 409, e.code && e.code !== 'internal'
    ? { error: e.message, fix: e.fix || '', code: e.code }
    : { error: 'Could not send the edit.', fix: `Try again. If it keeps failing, reload the page. (${String(e.message).split('\n')[0].slice(0, 120)})`, code: 'internal' });
  if (req.method === 'GET') {
    // a job's agent is shown by its session id's current name (a renamed session keeps its jobs)
    const jobsNow = (list) => { const nm = currentNames(dir, list); return edits.loadJobs(d).jobs.slice(-30).map((j) => (j.agentSessionId && nm[j.agentSessionId] && nm[j.agentSessionId] !== j.agent ? { ...j, agent: nm[j.agentSessionId], agentWas: j.agent } : j)); };
    return listSessions(30000).then((c) => { const a = rowOf(c); send(200, { jobs: jobsNow(c.list), versions: edits.listVersions(d), agent: ow || null, running: !!a && a.status !== 'stopped' }); })
      .catch(() => send(200, { jobs: edits.loadJobs(d).jobs.slice(-30), versions: edits.listVersions(d), agent: ow || null, running: null }));
  }
  if (req.method !== 'POST') return send(405, { error: 'Use GET or POST.', fix: '', code: 'method' });
  readBody(req, async (body) => {
    try {
      let op; try { op = JSON.parse(body || '{}'); } catch { throw fixit('bad-input', 'The edit request was not readable.', 'Reload the page and try again.'); }
      if (op.op === 'undo' || op.op === 'restore') {
        let n;
        try { n = op.op === 'undo' ? edits.undo(d, String(op.job || '')) : edits.restore(d, Number(op.n)); } catch (e) { throw fixit('undo', op.op === 'undo' ? 'This edit cannot be undone.' : `Version ${op.n} was not found.`, 'Open Versions to pick another version.'); }
        renderInto(dir, id); if (lv) lv.tick();
        writeBase(d); // update notes: the user's undo / restore is not an agent update; the next update is compared with this text
        return send(200, { version: n, versions: edits.listVersions(d) });
      }
      if (op.op !== 'create') throw fixit('bad-input', 'Unknown edit action.', 'Reload the page and try again.');
      if (!String(op.instruction || '').trim()) throw fixit('empty', 'Nothing to send yet.', 'Type what the agent should change or add.');
      if (!ow) throw fixit('no-agent', 'This report has no agent session.', `Ask the agent that wrote it to run: hub.mjs agent-session ${id} "<its session name>".`);
      // double submit: the same request again within 10 s returns the job already made
      const dup = edits.loadJobs(d).jobs.slice().reverse().find((j) => edits.isActive(j) && j.instruction === String(op.instruction).trim() && j.quote === String(op.quote || (op.anchor && op.anchor.quote) || '') && Date.now() - Date.parse(j.at) < 10000);
      if (dup) return send(200, { job: dup, delivered: 'duplicate' });
      const c = await listSessions();
      writeSessionMap(dir, c.list);
      const a = rowOf(c);
      if (!a || a.status === 'stopped') throw fixit('offline', "Agent session isn't running.", `Start "${ow}", then try again.`);
      const job = edits.createJob(d, { kind: 'auto', instruction: op.instruction, anchor: op.anchor, quote: op.quote, context: op.context, requester: 'you', agent: ow, agentSessionId: a.sessionId || undefined });
      const text = edits.jobMessage(job, { reportId: id, title: (r && r.title) || id, mdPath: stablePath(path.join(d, 'report.md')), hubCli: stablePath(path.join(here, 'hub.mjs')), heading: String(op.heading || ''), store: path.resolve(dir) }) + att.fileLines(d, [{ files: cleanFiles(op.files) }]).map((l) => '\n' + l).join(''); // attachments
      const out = await deliverNow(dir, ow, text, { list: c.list, via: 'edit request', meta: { report: id, title: (r && r.title) || id,job: job.id, kind: 'edit' }, ...runOpts(dir, r, op.run !== undefined ? op.run : op.fork, ow, 'edit'), ...peers });
      const got = out.delivered === 'socket' || out.delivered === 'fork';
      const j = edits.setState(d, job.id, got ? 'received' : 'queued', { reason: got ? '' : out.reason || '', fork: out.fork || null, background: !!out.background, subagent: !!out.subagent, step: out.fork ? `${out.background ? 'Working in a background session' : 'Working in a fork'}: ${out.fork}` : out.forkFallback ? `Couldn't run it apart (${out.forkFallback}); sent to ${ow} instead` : out.subagent ? `A subagent of ${ow} is making this edit` : null });
      if (lv) lv.tick();
      send(200, { job: j, delivered: out.delivered, fork: out.fork || undefined, background: out.background || undefined, forkFallback: out.forkFallback || undefined, subagent: out.subagent || undefined });
    } catch (e) { fail(e); }
  });
}

export function createHubServer(dir = hubDir(), { live = true, teamSync = live, sessions = listSessions, respawn, peers = {}, repo: suggestRepo = null } = {}) {
  // peers: {sessionsDir, sockDir, holdMs} for the edit route and every session listing (tests point these at fakes, so
  // no real session is ever listed or reached)
  const listSessions = sessions; // injectable for tests (default: `claude agents --json`, cached 3 s)
  // restart a stopped report agent before delivering (respawn injectable for tests; default `claude respawn`)
  const sending = new Set(); // report ids with a Send comments to agent in flight
  const startOpt = (onStarting) => ({ onStarting, sessions: listSessions, ...(respawn ? { respawn } : {}) });
  const lv = live ? createLive(dir, { render: renderInto, build: () => buildId() }).start() : null;
  let auto = null;
  const onSync = (s, restart) => {
    if (restart) { if (auto) auto.stop(); auto = teamSync ? team.startAutoSync(dir, { onSync: (x) => onSync(x) }) : null; return; }
    if (lv && s) { lv.tick(); team.footer(dir, { maxAge: 0 }).then((footer) => lv.notify({ type: 'team', ...s, footer }), () => lv.notify({ type: 'team', ...s })); }
  };
  if (teamSync) auto = team.startAutoSync(dir, { onSync: (s) => onSync(s) });
  const server = http.createServer((req, res) => {
    const send = sender(res);
    // Host allowlist (DNS rebinding), own Origin only (CSRF, SSE), JSON-only writes: scripts/local-guard.mjs
    const blocked = checkRequest(req); if (blocked) return send(blocked.status, { error: blocked.error });
    const url = new URL(req.url, 'http://localhost');
    const p = url.pathname;
    // shared inline confirm / input / toast (no browser dialogs), used by the hub and report pages
    if (req.method === 'GET' && (p === '/ui/inline-ui.js' || /^\/r\/[^/]+\/ui\/inline-ui\.js$/.test(p))) { res.writeHead(200, { 'content-type': TYPES['.js'], 'cache-control': 'no-cache' }); res.end(fs.readFileSync(path.join(here, '..', 'templates', 'inline-ui.js'))); return; }
    // the shared stepper (templates/report/stepper.css): the report page inlines it, the hub Inbox loads it here
    if (req.method === 'GET' && p === '/ui/stepper.css') { res.writeHead(200, { 'content-type': 'text/css; charset=utf-8', 'cache-control': 'no-cache' }); res.end(fs.readFileSync(path.join(here, '..', 'templates', 'report', 'stepper.css'))); return; }
    // people grid: the shared avatar grid (templates/report/people-grid.*): the report page inlines it, the hub sidebar loads it here
    if (req.method === 'GET' && (p === '/ui/people-grid.css' || p === '/ui/people-grid.js')) { res.writeHead(200, { 'content-type': p.endsWith('.css') ? 'text/css; charset=utf-8' : TYPES['.js'], 'cache-control': 'no-cache' }); res.end(fs.readFileSync(path.join(here, '..', 'templates', 'report', path.basename(p)))); return; }
    // motion: the shared motion tokens + helpers (templates/report/motion.*): the report page inlines them, the hub loads them here
    if (req.method === 'GET' && (p === '/ui/motion.css' || p === '/ui/motion.js')) { res.writeHead(200, { 'content-type': p.endsWith('.css') ? 'text/css; charset=utf-8' : TYPES['.js'], 'cache-control': 'no-cache' }); res.end(fs.readFileSync(path.join(here, '..', 'templates', 'report', path.basename(p)))); return; }
    // authors: the one "who wrote it" colour registry (templates/report/authors.js): the report page inlines it, the hub loads it here
    if (req.method === 'GET' && p === '/ui/authors.js') { res.writeHead(200, { 'content-type': TYPES['.js'], 'cache-control': 'no-cache' }); res.end(fs.readFileSync(path.join(here, '..', 'templates', 'report', 'authors.js'))); return; }
    if (req.method === 'GET' && p === '/') { const html = fs.readFileSync(path.join(here, '..', 'templates', 'hub.html'), 'utf8'); return send(200, html.replace('<head>', () => `<head><script>window.__BUILD=${JSON.stringify(buildId())}</script>`), 'text/html'); }
    if (req.method === 'GET' && vendorRoute(p, res, send)) return;
    if (iconRoute(req, res, p.slice(1))) return; // the hub's tab icon: the logo (scripts/favicon.mjs)
    if (p === '/hub.json' && req.method === 'GET') return send(200, hubView(dir));
    if (p === '/status' && req.method === 'GET') {
      // owner session + its live state for every report (from `claude agents --json`, cached 3 s)
      return listSessions().then((c) => {
        writeSessionMap(dir, c.list);
        const out = {};
        // the agent session per report: my pick or the report's default, resolved by session id (renames follow);
        // the state comes from the same rows as the @ list (rowState), terminal sessions included
        const rows = c.list ? allAgents(c.list, peers) : null, PILL = { busy: 'working', waiting: 'waiting for you', idle: 'idle', interactive: 'idle', stopped: 'stopped' };
        for (const r of loadHub(dir).reports) if (!r.deleted) {
          const a = agentOf(dir, r, rows);
          const row = a && rows && ((a.sessionId && rows.find((x) => x.sessionId === a.sessionId)) || rows.find((x) => x.name === a.name));
          out[r.id] = a ? { owner: a.name, mine: a.mine, sessionId: a.sessionId || undefined, ownerPersonName: (r.ownerPerson && (r.ownerPerson.name || r.ownerPerson.login)) || undefined, status: !rows ? 'checking…' : row ? PILL[row.status] || row.status : 'stopped', kind: row ? row.kind : undefined, run: runMode(r) } : { owner: null, status: 'no owner', run: runMode(r) };
        }
        // every live session's state by name (the page puts a status dot next to "Claude · <session>")
        const sessions = {};
        for (const s of c.list || []) if (s && s.name) sessions[s.name] = statusOf(c.list, s.name).status;
        // ids: sessionId -> CURRENT name (live listing over the hub's remembered map), so the page shows a renamed
        // session's new name on replies / tags / follow-ups that stored only the id + the old name
        // states: sessionId -> live state, from the same rows as the Agent Session pill (rowState, terminal sessions
        // included), so a reply's dot never depends on a name lookup
        const states = {};
        for (const x of rows || []) if (x.sessionId) states[x.sessionId] = PILL[x.status] || x.status;
        // forks: forkName -> the agent session it was forked from (replies show "Claude · <fork> (fork of <owner>)")
        const forks = Object.fromEntries(Object.entries(readForks(dir)).map(([k, v]) => [k, v.owner]));
        // children: childName -> 'fork' | 'background' (a background session's reply reads "· background")
        const children = Object.fromEntries(Object.entries(readForks(dir)).map(([k, v]) => [k, v.kind || 'fork']));
        send(200, { reports: out, sessions, states, ids: currentNames(dir, c.list), forks, children, cli: !c.err });
      });
    }
    if (p.startsWith('/team/') && teamRoute(req, res, send, p, dir, onSync, () => auto)) return;
    if (p === '/events' && req.method === 'GET') { if (!lv) return send(404, { error: 'live off' }); return lv.route(req, res); }
    // Needs you: GET ?seen=a,b (ids the page has opened locally); POST one op:
    //   {op:'opened', id} | {op:'handled', id, key} | {op:'unhandled', id, key}  -> hub ops (hub.log.jsonl)
    //   {op:'read', id, threadId}                                              -> <report>/reads.json (reads.log.jsonl)
    if ((p === '/needs-you' || p === '/inbox') && req.method === 'GET') return send(200, needsYou(dir, inboxQuery(url.searchParams)));
    if ((p === '/needs-you' || p === '/inbox') && req.method === 'POST') {
      return readBody(req, (body) => {
        try {
          const op = JSON.parse(body);
          if (op && op.op === 'read') readOp(dir, String(op.id || ''), op);
          else if (op && ['opened', 'handled', 'unhandled'].includes(op.op)) hubOp(op, dir);
          else throw new Error('needs-you op must be opened | handled | unhandled | read');
          send(200, needsYou(dir, { ...(op.filter && typeof op.filter === 'object' ? op.filter : {}), seen: Array.isArray(op.seen) ? op.seen : [] }));
        } catch (e) { send(400, { error: e.message }); }
      });
    }
    if (p === '/search' && req.method === 'GET') return send(200, search(dir, url.searchParams.get('q') || ''));
    // composer autocomplete ("/" skills, "@" sessions + people + files); behind the same local guard as every route
    if (p === '/suggest' && req.method === 'GET') {
      const kind = url.searchParams.get('kind'), q = (url.searchParams.get('q') || '').slice(0, 80), repo = suggestRepo || config.repo;
      if (kind === 'skills') return send(200, suggestSkills(q, { repo }));
      if (kind === 'files') return send(200, suggestFiles(q, { repo }));
      // may "@/abs/path" in a comment be drawn as a link? (a real, non-secret file inside the repo only)
      if (kind === 'inrepo') return send(200, { ok: fileInRepo(url.searchParams.get('p') || '', { repo }) });
      if (kind === 'people') { let ps = []; try { ps = teamPeople(dir) || []; } catch {} return send(200, fuzzy(Array.isArray(ps) ? ps : ps.people || [], q, (x) => `${x.login || ''} ${x.name || ''}`, 20)); }
      if (kind === 'sessions') {
        const r = loadHub(dir).reports.find((x) => x.id === url.searchParams.get('report'));
        return listSessions(30000).then((c) => {
          const all = allAgents(c.list), a = r ? agentOf(dir, r, all) : null;
          const rows = all.map((x) => ({ name: x.name, status: x.status, kind: x.kind, lastActive: x.lastActive, isReportAgent: !!a && (a.sessionId ? x.sessionId === a.sessionId : x.name === a.name), ...(forkOf(dir, x.name) ? { forkOf: forkOf(dir, x.name) } : {}) }));
          if (a && !rows.some((x) => x.isReportAgent)) rows.push({ name: a.name, status: 'stopped', kind: 'session', lastActive: 0, isReportAgent: true });
          send(200, fuzzy(rows, q, (x) => x.name, 40));
        }).catch((e) => send(500, { error: e.message }));
      }
      return send(400, { error: 'kind must be skills, files, sessions or people' });
    }
    if (p === '/hub' && req.method === 'POST') {
      return readBody(req, (body) => {
        try {
          const op = JSON.parse(body);
          if (!op || !HUB_OPS.has(op.op)) throw new Error('unknown or CLI-only hub op');
          hubOp(op, dir);
          if (op.op === 'rename') try { renderInto(dir, op.id); } catch (e) { console.warn(`rename re-render: ${e.message}`); }
          send(200, hubView(dir));
        } catch (e) { send(400, { error: e.message }); }
      });
    }
    const m = p.match(/^\/r\/([a-z0-9-]+)(\/.*)?$/);
    if (m) {
      const [, id, rest = ''] = m;
      const d = paths(dir).report(id);
      if (!fs.existsSync(d)) return send(404, { error: `no report ${id}` });
      if (rest === '') { res.writeHead(302, { location: `/r/${id}/` }); return res.end(); }
      if (rest === '/' && req.method === 'GET') return serveReportPage(res, send, dir, id);
      // a report page's tab icon: its own emoji / colour icon when it has one, else the logo
      if (iconRoute(req, res, rest.slice(1), loadHub(dir).reports.find((x) => x.id === id) || {})) return;
      if (rest === '/comments') return commentsRoute(req, send, path.join(d, 'comments.json'), (op, doc) => {
        // @claude in a new comment or reply, written on THIS hub (author 'you'): ALWAYS the report's own agent
        // session. op.agent counts only when the text itself carries that session's chip "@<name>" (never trust the
        // client for a plain @claude). A stopped background agent is restarted in place (claude respawn) first.
        // A tag that arrives from elsewhere (another author) is just a comment.
        // Chat-style follow-up: a plain reply (no tag) in a thread an agent already answered goes to the agent of
        // the LAST agent reply (message.agent.name, else the report's agent session), unless op.noAgent (the
        // "Don't send to agent" toggle). The target is worked out here, never taken from the client.
        if (!['add', 'reply'].includes(op.op) || (op.author || 'you') !== 'you') return;
        const chip = typeof op.agent === 'string' && op.agent.trim() && hasChip(op.text, op.agent.trim());
        const r = loadHub(dir).reports.find((x) => x.id === id);
        const t = op.op === 'add' ? doc.threads[doc.threads.length - 1] : doc.threads.find((x) => x.id === op.threadId);
        if (!t) return;
        const isTag = tagged(op.text) || chip;
        // the agent session for this report on this machine: my personal pick, else the report's default
        const a0 = agentOf(dir, r, null);
        const follow = !isTag && op.op === 'reply' && !op.noAgent ? followUpTarget(t, a0 && a0.name, currentNames(dir)) : null;
        if (!isTag && !follow) return;
        const picked = chip ? op.agent.trim() : null;
        // team store: you can only address your own sessions. @claude on a teammate's report reaches no agent
        // (it is a mention of them, in their Inbox) unless you picked your OWN agent session for it.
        if (!picked && team.isTeam(dir) && !(r && r.myAgent) && !tagents.reportAgentIsMine(dir, r)) return;
        const ow0 = picked || follow || (a0 && a0.name);
        if (!ow0) return;
        const at = new Date().toISOString();
        let ow = ow0;
        setClaudePending(d, t.id, { at, via: 'sending', owner: ow, status: '' });
        const lead = follow ? 'The user replied in a report thread you answered (a follow-up, no tag needed). Reply there.' : '@claude was tagged on a report comment. Reply there.';
        listSessions().then((c) => {
          writeSessionMap(dir, c.list);
          // resolve by session id now (a renamed agent session keeps receiving its tags)
          const a1 = !picked && (!follow || (a0 && follow === a0.name)) ? agentOf(dir, r, c.list ? allAgents(c.list, peers) : null) : null;
          if (a1 && a1.name) ow = a1.name;
          return deliverNow(dir, ow, `${lead}\n${compactRef(dir, id, [t.id])}`, { list: c.list, meta: { report: id, title: (r && r.title) || id,threads: [t.id], kind: follow ? 'follow-up' : 'tag' }, ...runOpts(dir, r, op.run !== undefined ? op.run : typeof op.fork === 'boolean' ? op.fork : undefined, ow, follow ? 'follow-up' : 'tag'), start: startOpt((fb) => setClaudePending(d, t.id, { at, via: 'starting', owner: ow, status: 'stopped', forkFallback: fb || '' })), ...peers });
        }).then((x) => setClaudePending(d, t.id, { at, via: x.delivered, owner: ow, status: x.status, reason: x.reason || '', fork: x.fork || '', background: !!x.background, forkFallback: x.forkFallback || '', subagent: !!x.subagent }))
          .catch((e) => console.warn(`@claude delivery: ${e.message}`));
      }, dir, (op) => {
        // record who a plain "@claude" goes to AT SEND TIME (stored as message.target, so the chip keeps showing that
        // session even after the report's agent session changes). Routing still ignores it: no "@<name>" chip in
        // the text means the report's agent session, decided in the hook above.
        // The session id goes along (target.sessionId) so the chip follows a later /rename.
        if (!['add', 'reply'].includes(op.op) || (op.author || 'you') !== 'you') return op;
        if (typeof op.agent === 'string' && op.agent.trim() && hasChip(op.text, op.agent.trim())) { const sid = idForName(dir, op.agent.trim()); return sid ? { ...op, agentSessionId: sid } : op; }
        if (!tagged(op.text)) return op;
        const r = loadHub(dir).reports.find((x) => x.id === id), a = agentOf(dir, r, null);
        return a && a.name ? { ...op, agent: a.name, ...(a.sessionId ? { agentSessionId: a.sessionId } : {}) } : op;
      });
      // the @ list: this machine's agent sessions, the report's agent session marked (state from rowState, the same
      // source as the Agent Session pill)
      if (rest === '/agents' && req.method === 'GET') {
        const r = loadHub(dir).reports.find((x) => x.id === id);
        return listSessions(url.searchParams.get('fresh') ? 0 : 30000).then((c) => {
          const all = allAgents(c.list, peers);
          rememberInteractive(dir, all); // keeps sessionId + folder, so a closed terminal session can be restarted
          const a = agentOf(dir, r, all), ow = a && a.name;
          const rows = all.map((x) => ({ name: x.name, status: x.status, kind: x.kind, lastActive: x.lastActive, sessionId: x.sessionId || undefined, isReportAgent: !!ow && (a.sessionId ? x.sessionId === a.sessionId : x.name === ow), ...(a && a.mine && x.name === ow ? { mine: true } : {}), ...(forkOf(dir, x.name) ? { forkOf: forkOf(dir, x.name) } : {}) }));
          if (ow && !rows.some((a) => a.isReportAgent)) rows.push(wasInteractive(dir, ow) ? { name: ow, status: (interactiveInfo(dir, ow) || {}).sessionId ? 'closed-restart' : 'closed', kind: 'interactive', lastActive: 0, isReportAgent: true } : { name: ow, status: 'stopped', kind: 'session', lastActive: 0, isReportAgent: true });
          send(200, rows);
        }).catch((e) => send(500, { error: e.message }));
      }
      // threads waiting for a Claude reply: {threadId: {at, via:'sending'|'socket'|'queued', owner, status, reason}}
      if (rest === '/claude' && req.method === 'GET') return send(200, claudePending(d));
      // ---- lane 8: Edit with the agent (selection -> job -> your own agent session edits report.md) ----
      if (rest === '/edits') return editsRoute(req, send, dir, id, d, listSessions, lv, peers);
      // ---- end lane 8 ----
      if (rest === '/send' && req.method === 'POST') {
        // "Send comments to agent": every open comment of this report, as a compact reference, to the owner's inbox
        const r = loadHub(dir).reports.find((x) => x.id === id);
        let ow = (agentOf(dir, r, null) || {}).name;
        if (!ow) return send(400, { error: 'This report has no agent session yet. Click the Agent Session pill to pick one.' });
        // team store: only your own agent session can be sent to
        if (team.isTeam(dir) && !r.myAgent && !tagents.reportAgentIsMine(dir, r)) return send(400, { error: `This report's agent session belongs to ${(r.ownerPerson && (r.ownerPerson.name || r.ownerPerson.login)) || 'a teammate'}. Pick your own agent session (click the Agent Session pill), then send.` });
        // the review panel posts {threads:[ids the user ticked], instructions:"extra text"}; ➤ "Send all now" posts no body (= all, no text)
        return readBody(req, (raw) => {
          let opts = {}, p;
          try { opts = raw.trim() ? JSON.parse(raw) : {}; } catch { return send(400, { error: 'The send request was not readable. Close the panel and try again.' }); }
          try { p = sendPayload(dir, id, opts); } catch (e) { return send(400, { error: e.message }); }
          if (!p.total) return send(200, { ok: false, empty: true, owner: ow, count: 0 });
          if (!p.count) return send(400, { error: 'No comment is ticked. Tick at least one comment, then send.' });
          // one send per report at a time: a double click (or two tabs) sends once
          if (sending.has(id)) return send(409, { error: `Already sending to ${ow}…` });
          sending.add(id);
          return listSessions().then(async (c) => {
            writeSessionMap(dir, c.list);
            const a1 = agentOf(dir, r, c.list ? allAgents(c.list, peers) : null);
            if (a1 && a1.name) ow = a1.name;
            const res = await deliverNow(dir, ow, p.text, { list: c.list, meta: { report: id, title: (r && r.title) || id,kind: 'send' }, ...runOpts(dir, r, opts.run !== undefined ? opts.run : typeof opts.fork === 'boolean' ? opts.fork : undefined, ow, 'send'), start: startOpt(), ...peers });
            // a fork / subagent answers in each thread it was sent: mark them ("Working in a fork" / "A subagent … is working")
            if (res.fork || (res.subagent && res.delivered === 'socket')) { const at = new Date().toISOString(); for (const tid of p.threads || []) setClaudePending(d, tid, { at, via: res.fork ? 'fork' : 'socket', owner: ow, status: res.status, fork: res.fork || '', background: !!res.background, subagent: !!res.subagent }); }
            send(200, { ok: true, id: res.id, owner: ow, count: p.count, instructions: !!p.instructions, delivered: res.delivered, reason: res.reason, fork: res.fork || undefined, background: res.background || undefined, forkFallback: res.forkFallback || undefined, subagent: res.subagent || undefined, ...statusOf(c.list, ow) });
          }).catch((e) => send(500, { error: e.message })).finally(() => sending.delete(id));
        });
      }
      // The report's agent session, for display only: {person, machine, agent, state:'online'|'idle'|'offline', lastSeen} | null
      if (rest === '/agent' && req.method === 'GET') return send(200, tagents.agentPresence(dir, loadHub(dir).reports.find((x) => x.id === id)));
      if (rest === '/highlights') return highlightsRoute(req, send, path.join(d, 'highlights.json'), dir);
      if (rest === '/checklist') return checklistRoute(req, send, path.join(d, 'checklist.json'));
      if (rest === '/decisions') return checklistRoute(req, send, path.join(d, 'decisions.json'));
      // ---- attachments (scripts/attachments.mjs): upload + media with Range ----
      if (rest === '/attachments' && req.method === 'POST') return att.upload(req, d, url.searchParams.get('name') || 'file', (code, body) => send(code, body), res);
      if (rest.startsWith('/assets/') && (req.method === 'GET' || req.method === 'HEAD')) { const f = att.assetFile(d, rest); return f ? att.sendMedia(req, res, send, f) : send(404, { error: 'not found' }); }
      // ---- end attachments ----
      if (rest === '/ref' && req.method === 'GET') {
        try { return send(200, reference(dir, id), 'text/plain'); } catch (e) { return send(404, { error: e.message }); }
      }
    }
    send(404, { error: 'not found' });
  });
  server.on('close', () => { if (lv) lv.stop(); if (auto) auto.stop(); });
  server.live = lv;
  return server;
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2);
  const pi = args.indexOf('--port');
  const port = pi >= 0 ? Number(args[pi + 1]) : config.port;
  if (args.includes('--hub')) {
    const dir = hubDir();
    fs.mkdirSync(dir, { recursive: true });
    // test-only: --agents-file <json list> replaces `claude agents --json`; --sessions-dir / --sock-dir point delivery at fakes
    const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
    const o = {};
    if (opt('--agents-file')) o.sessions = async () => ({ list: JSON.parse(fs.readFileSync(opt('--agents-file'), 'utf8')) });
    if (opt('--sessions-dir')) o.peers = { sessionsDir: opt('--sessions-dir'), sockDir: opt('--sock-dir') || opt('--sessions-dir') };
    createHubServer(dir, o).listen(port, '127.0.0.1', () => {
      console.log(`report hub: http://127.0.0.1:${port}/`);
      console.log(`store:      ${dir}`);
    });
  } else {
    const report = args.find((a) => a.endsWith('.html'));
    if (!report || !fs.existsSync(report)) {
      console.error('usage: serve-report.mjs --hub [--port 4790] | serve-report.mjs <report.html> [--port 4790]');
      process.exit(2);
    }
    createServer(path.resolve(report)).listen(port, '127.0.0.1', () => {
      console.log(`report:   http://127.0.0.1:${port}/`);
      console.log(`comments: ${commentsPathFor(path.resolve(report))}`);
    });
  }
}
