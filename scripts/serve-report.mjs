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
import { createLive, versionOf } from './live.mjs';
import { listSessions, statusOf, writeSessionMap, deliverNow, compactRef, tagged, setClaudePending, claudePending, allAgents, rememberInteractive, wasInteractive, interactiveInfo } from './agent-link.mjs';
// owner = the hub's owner field, else the author recorded when the report was added
// "@<name>" in the text, ending at a word boundary ("@l6b2-tmp" does not match inside "@l6b2-tmp-x")
export function hasChip(text, name) {
  const esc = String(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^\\w@-])@${esc}(?![\\w-])`).test(String(text || ''));
}
// The agent a plain follow-up reply goes to: the session of the LAST agent reply in the thread (the user's own
// newest message is already in the thread, so look before it). null = no agent has replied yet (human-only).
export function followUpTarget(t, fallback) {
  const ms = (t.messages || []).filter((m) => !m.deleted && m.author === 'claude');
  if (!ms.length) return null;
  const last = ms[ms.length - 1];
  return (last.agent && last.agent.name && last.agent.name !== 'claude' ? last.agent.name : null) || fallback || null;
}
function ownerOf(dir, r) { if (r.owner) return r.owner; try { return JSON.parse(fs.readFileSync(path.join(paths(dir).report(r.id), 'meta.json'), 'utf8')).author || null; } catch { return null; } }
import { config } from './config.mjs';
import { VENDOR, vendorPath } from './viz.mjs';
import { checklistPathFor, loadChecklist, checkToFile } from './checklist-store.mjs';
import { isMain } from './is-main.mjs';
import { highlightsPathFor, load as loadHighlights, applyToFile as applyHighlight, migrateNotes } from './highlights-store.mjs';
import { needsYou, readOp, inboxQuery } from './needs-you.mjs';
import { people as teamPeople, withWho, reportPerson } from './people.mjs';
import * as team from './team.mjs';
import * as edits from './edit-jobs.mjs'; // lane 8
import { stablePath } from './agent-link.mjs';
import * as tagents from './team-agents.mjs';
import { checkRequest } from './local-guard.mjs';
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
      return send(200, fs.readFileSync(reportPath, 'utf8'), 'text/html');
    }
    if (req.method === 'GET' && vendorRoute(url.pathname, res, send)) return;
    if (url.pathname === '/comments') return commentsRoute(req, send, file);
    if (url.pathname === '/highlights') return highlightsRoute(req, send, highlightsPathFor(reportPath));
    if (url.pathname === '/checklist') return checklistRoute(req, send, checklistPathFor(file));
    if (url.pathname === '/decisions') return checklistRoute(req, send, file.replace(/comments\.json$/, 'decisions.json'));
    if (req.method === 'GET' && !url.pathname.includes('..')) return sendFile(res, send, path.join(path.dirname(reportPath), decodeURIComponent(url.pathname)));
    send(404, { error: 'not found' });
  });
}

const HUB_OPS = new Set(['icon', 'rename', 'move', 'pin', 'unpin', 'archive', 'unarchive', 'delete', 'restore', 'owner', 'folder-icon', 'folder-add', 'folder-move', 'folder-restore', 'folder-rename', 'folder-archive', 'folder-unarchive', 'folder-delete', 'opened', 'handled', 'unhandled']);

export function hubView(dir) {
  const h = loadHub(dir);
  h.top = topKeys(h);
  // resolved tree for the page: every live folder's children in order, and its effective parent (deleted ones lift)
  h.order = {};
  for (const f of h.folders) if (!f.deleted) { h.order[f.id] = childKeys(h, f.id); f.pid = parentOf(h, f); }
  for (const r of h.reports) {
    r.v = versionOf(dir, r.id);
    try { r.size = fs.statSync(path.join(paths(dir).report(r.id), 'report.html')).size; } catch { r.size = 0; }
    r.open = load(path.join(paths(dir).report(r.id), 'comments.json')).threads.filter((t) => t.status === 'open').length;
    r.person = reportPerson(dir, r); // whose report it is (sidebar avatar filter)
  }
  return h;
}

// Search titles and Markdown text of every live report. Returns [{id, title, snippet}] (max 30).
export function search(dir, q) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const out = [];
  for (const r of loadHub(dir).reports.filter((x) => !x.deleted)) {
    let text = '';
    try { text = fs.readFileSync(path.join(paths(dir).report(r.id), 'report.md'), 'utf8'); } catch {}
    const flat = text.replace(/^```.*$/gm, ' ').replace(/"(label|text|title|name|id|status|done|total|value|note|from|to|date|type)"\s*:/g, ' ').replace(/[#*`|<>{}\[\]",]/g, ' ').replace(/\s+/g, ' ');
    const hay = (r.title + ' ' + flat).toLowerCase();
    if (!words.every((w) => hay.includes(w))) continue;
    const i = flat.toLowerCase().indexOf(words[0]);
    const snippet = i >= 0 ? (i > 40 ? '…' : '') + flat.slice(Math.max(0, i - 40), i + 80).trim() + '…' : '';
    out.push({ id: r.id, title: r.title, snippet, archived: !!r.archived, score: r.title.toLowerCase().includes(words[0]) ? 0 : 1 });
  }
  return out.sort((a, b) => a.score - b.score).slice(0, 30);
}

// one id for the code this server runs (hub page + report page + renderer): an open page that differs reloads itself
let _build = null;
export function buildId() {
  if (_build) return _build;
  const h = crypto.createHash('sha1');
  for (const f of ['../templates/hub.html', '../templates/report.html', '../templates/inline-ui.js', 'report-lib.mjs', 'viz.mjs']) { try { h.update(fs.readFileSync(path.join(here, f))); } catch {} }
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
      const r = await team.join(o.repo, { dir: o.dir });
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
  const r = loadHub(dir).reports.find((x) => x.id === id), ow = r && ownerOf(dir, r);
  const rowOf = (c) => (ow ? allAgents(c.list, peers).find((a) => a.name === ow) : null) || null;
  const fail = (e) => send(e.code === 'internal' || !e.code ? 500 : 409, e.code && e.code !== 'internal'
    ? { error: e.message, fix: e.fix || '', code: e.code }
    : { error: 'Could not send the edit.', fix: `Try again. If it keeps failing, reload the page. (${String(e.message).split('\n')[0].slice(0, 120)})`, code: 'internal' });
  if (req.method === 'GET') {
    return listSessions(30000).then((c) => { const a = rowOf(c); send(200, { jobs: edits.loadJobs(d).jobs.slice(-30), versions: edits.listVersions(d), agent: ow || null, running: !!a && a.status !== 'stopped' }); })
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
      const job = edits.createJob(d, { kind: 'auto', instruction: op.instruction, anchor: op.anchor, quote: op.quote, context: op.context, requester: 'you', agent: ow });
      const text = edits.jobMessage(job, { reportId: id, title: (r && r.title) || id, mdPath: stablePath(path.join(d, 'report.md')), hubCli: stablePath(path.join(here, 'hub.mjs')), heading: String(op.heading || ''), store: path.resolve(dir) });
      const out = await deliverNow(dir, ow, text, { list: c.list, via: 'edit request', meta: { report: id, job: job.id, kind: 'edit' }, ...peers });
      const j = edits.setState(d, job.id, out.delivered === 'socket' ? 'received' : 'queued', { reason: out.delivered === 'socket' ? '' : out.reason || '' });
      if (lv) lv.tick();
      send(200, { job: j, delivered: out.delivered });
    } catch (e) { fail(e); }
  });
}

export function createHubServer(dir = hubDir(), { live = true, teamSync = live, sessions = listSessions, respawn, peers = {} } = {}) {
  // peers: {sessionsDir, sockDir, holdMs} for the edit route (tests point these at fakes so no real session is ever reached)
  const listSessions = sessions; // injectable for tests (default: `claude agents --json`, cached 3 s)
  // restart a stopped report agent before delivering (respawn injectable for tests; default `claude respawn`)
  const sending = new Set(); // report ids with a Send to agent in flight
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
    if (req.method === 'GET' && p === '/') { const html = fs.readFileSync(path.join(here, '..', 'templates', 'hub.html'), 'utf8'); return send(200, html.replace('<head>', () => `<head><script>window.__BUILD=${JSON.stringify(buildId())}</script>`), 'text/html'); }
    if (req.method === 'GET' && vendorRoute(p, res, send)) return;
    if (p === '/hub.json' && req.method === 'GET') return send(200, hubView(dir));
    if (p === '/status' && req.method === 'GET') {
      // owner session + its live state for every report (from `claude agents --json`, cached 3 s)
      return listSessions().then((c) => {
        writeSessionMap(dir, c.list);
        const out = {};
        for (const r of loadHub(dir).reports) if (!r.deleted) { const o = ownerOf(dir, r); out[r.id] = { owner: o, ...statusOf(c.list, o) }; }
        // every live session's state by name (the page puts a status dot next to "Claude · <session>")
        const sessions = {};
        for (const s of c.list || []) if (s && s.name) sessions[s.name] = statusOf(c.list, s.name).status;
        send(200, { reports: out, sessions, cli: !c.err });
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
      if (rest === '/' && req.method === 'GET') return send(200, fs.readFileSync(path.join(d, 'report.html'), 'utf8'), 'text/html');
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
        const follow = !isTag && op.op === 'reply' && !op.noAgent ? followUpTarget(t, r && ownerOf(dir, r)) : null;
        if (!isTag && !follow) return;
        const picked = chip ? op.agent.trim() : null;
        // team store: you can only address your own sessions. @claude on a teammate's report reaches no agent
        // (it is a mention of them, in their Inbox).
        if (!picked && team.isTeam(dir) && !tagents.reportAgentIsMine(dir, r)) return;
        const ow = picked || follow || (r && ownerOf(dir, r));
        if (!ow) return;
        const at = new Date().toISOString();
        setClaudePending(d, t.id, { at, via: 'sending', owner: ow, status: '' });
        const lead = follow ? 'The user replied in a report thread you answered (a follow-up, no tag needed). Reply there.' : '@claude was tagged on a report comment. Reply there.';
        listSessions().then((c) => {
          writeSessionMap(dir, c.list);
          return deliverNow(dir, ow, `${lead}\n${compactRef(dir, id, [t.id])}`, { list: c.list, meta: { report: id, threads: [t.id], kind: follow ? 'follow-up' : 'tag' }, start: startOpt(() => setClaudePending(d, t.id, { at, via: 'starting', owner: ow, status: 'stopped' })) });
        }).then((r) => setClaudePending(d, t.id, { at, via: r.delivered, owner: ow, status: r.status, reason: r.reason || '' }))
          .catch((e) => console.warn(`@claude delivery: ${e.message}`));
      }, dir, (op) => {
        // record who a plain "@claude" goes to AT SEND TIME (stored as message.target, so the chip keeps showing that
        // session even after the report's agent session changes). Routing still ignores it: no "@<name>" chip in
        // the text means the report's agent session, decided in the hook above.
        if (!['add', 'reply'].includes(op.op) || (op.author || 'you') !== 'you' || !tagged(op.text)) return op;
        if (typeof op.agent === 'string' && op.agent.trim() && hasChip(op.text, op.agent.trim())) return op;
        const r = loadHub(dir).reports.find((x) => x.id === id), ow = r && ownerOf(dir, r);
        return ow ? { ...op, agent: ow } : op;
      });
      // the @ list: this machine's agent sessions, the report's agent session marked (state from rowState, the same
      // source as the Agent Session pill)
      if (rest === '/agents' && req.method === 'GET') {
        const r = loadHub(dir).reports.find((x) => x.id === id), ow = r && ownerOf(dir, r);
        return listSessions(url.searchParams.get('fresh') ? 0 : 30000).then((c) => {
          const all = allAgents(c.list);
          rememberInteractive(dir, all); // keeps sessionId + folder, so a closed terminal session can be restarted
          const rows = all.map((a) => ({ name: a.name, status: a.status, kind: a.kind, lastActive: a.lastActive, isReportAgent: !!ow && a.name === ow }));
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
        // "Send to agent": every open comment of this report, as a compact reference, to the owner's inbox
        const r = loadHub(dir).reports.find((x) => x.id === id);
        const ow = r && ownerOf(dir, r);
        if (!ow) return send(400, { error: 'this report has no owner session (hub.mjs owner <id> <session name>)' });
        let text;
        try { text = compactRef(dir, id); } catch (e) { return send(400, { error: e.message }); }
        // team store: only your own agent session can be sent to
        if (team.isTeam(dir) && !tagents.reportAgentIsMine(dir, r)) return send(400, { error: `This report's agent session belongs to ${(r.ownerPerson && (r.ownerPerson.name || r.ownerPerson.login)) || 'a teammate'}. You can only send to your own agent sessions.` });
        const count = load(path.join(d, 'comments.json')).threads.filter((t) => t.status === 'open').length;
        if (!count) return send(200, { ok: false, empty: true, owner: ow, count: 0 });
        // one send per report at a time: a double click (or two tabs) sends once
        if (sending.has(id)) return send(409, { error: `Already sending to ${ow}…` });
        sending.add(id);
        return listSessions().then(async (c) => {
          writeSessionMap(dir, c.list);
          const r = await deliverNow(dir, ow, `The user sent you their open comments on a report. Answer each one with comments.mjs reply.\n${text}`, { list: c.list, meta: { report: id, kind: 'send' }, start: startOpt() });
          send(200, { ok: true, id: r.id, owner: ow, count, delivered: r.delivered, reason: r.reason, ...statusOf(c.list, ow) });
        }).catch((e) => send(500, { error: e.message })).finally(() => sending.delete(id));
      }
      // The report's agent session, for display only: {person, machine, agent, state:'online'|'idle'|'offline', lastSeen} | null
      if (rest === '/agent' && req.method === 'GET') return send(200, tagents.agentPresence(dir, loadHub(dir).reports.find((x) => x.id === id)));
      if (rest === '/highlights') return highlightsRoute(req, send, path.join(d, 'highlights.json'), dir);
      if (rest === '/checklist') return checklistRoute(req, send, path.join(d, 'checklist.json'));
      if (rest === '/decisions') return checklistRoute(req, send, path.join(d, 'decisions.json'));
      if (rest.startsWith('/assets/') && req.method === 'GET' && !rest.includes('..')) return sendFile(res, send, path.join(d, decodeURIComponent(rest)));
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
