#!/usr/bin/env node
// Serve reports on localhost (127.0.0.1 only).
//   node serve-report.mjs --hub [--port 4790]          the report hub (all reports, sidebar, comments per report)
//   node serve-report.mjs <report.html> [--port 4790]   one report file with comments next to it
// Comments: GET/POST comments (one op per POST, never a whole file). Files are read fresh on every request.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { commentsPathFor, load, applyToFile } from './comments-store.mjs';
import { hubDir, paths, loadHub, hubOp, topKeys } from './hub-store.mjs';
import { reference, renderInto } from './hub.mjs';
import { createLive, versionOf } from './live.mjs';
import { listSessions, statusOf, writeSessionMap, pushInbox, compactRef, tagged } from './agent-link.mjs';
// owner = the hub's owner field, else the author recorded when the report was added
function ownerOf(dir, r) { if (r.owner) return r.owner; try { return JSON.parse(fs.readFileSync(path.join(paths(dir).report(r.id), 'meta.json'), 'utf8')).author || null; } catch { return null; } }
import { config } from './config.mjs';
import { VENDOR, vendorPath } from './viz.mjs';
import { checklistPathFor, loadChecklist, checkToFile } from './checklist-store.mjs';
import { isMain } from './is-main.mjs';
import { highlightsPathFor, load as loadHighlights, applyToFile as applyHighlight } from './highlights-store.mjs';
import { needsYou, readOp } from './needs-you.mjs';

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
function commentsRoute(req, send, file, onOp) {
  if (req.method === 'GET') return send(200, load(file));
  if (req.method !== 'POST') return send(405, { error: 'method' });
  readBody(req, (body) => {
    try {
      const op = JSON.parse(body);
      if (!op || typeof op.op !== 'string' || op.op === 'purge' || 'threads' in op) throw new Error('send one op, not a file');
      const doc = applyToFile(file, op);
      send(200, doc);
      if (onOp) try { onOp(op, doc); } catch (e) { console.warn(`comment hook: ${e.message}`); }
    } catch (e) { send(400, { error: e.message }); }
  });
}

// Highlights: GET the file, POST one op ({op:add|recolor|note|remove|restore, ...}); never a whole file.
function highlightsRoute(req, send, file) {
  if (req.method === 'GET') return send(200, loadHighlights(file));
  if (req.method !== 'POST') return send(405, { error: 'method' });
  readBody(req, (body) => {
    try {
      const op = JSON.parse(body);
      if (!op || typeof op.op !== 'string' || 'highlights' in op || 'threads' in op) throw new Error('send one op, not a file');
      send(200, applyHighlight(file, op));
    } catch (e) { send(400, { error: e.message }); }
  });
}

export function createServer(reportPath) {
  const file = commentsPathFor(reportPath);
  return http.createServer((req, res) => {
    const send = sender(res);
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
  for (const r of h.reports) {
    r.v = versionOf(dir, r.id);
    try { r.size = fs.statSync(path.join(paths(dir).report(r.id), 'report.html')).size; } catch { r.size = 0; }
    r.open = load(path.join(paths(dir).report(r.id), 'comments.json')).threads.filter((t) => t.status === 'open').length;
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

export function createHubServer(dir = hubDir(), { live = true } = {}) {
  const lv = live ? createLive(dir, { render: renderInto }).start() : null;
  const server = http.createServer((req, res) => {
    const send = sender(res);
    const url = new URL(req.url, 'http://localhost');
    const p = url.pathname;
    if (req.method === 'GET' && p === '/') return send(200, fs.readFileSync(path.join(here, '..', 'templates', 'hub.html'), 'utf8'), 'text/html');
    if (req.method === 'GET' && vendorRoute(p, res, send)) return;
    if (p === '/hub.json' && req.method === 'GET') return send(200, hubView(dir));
    if (p === '/status' && req.method === 'GET') {
      // owner session + its live state for every report (from `claude agents --json`, cached 3 s)
      return listSessions().then((c) => {
        writeSessionMap(dir, c.list);
        const out = {};
        for (const r of loadHub(dir).reports) if (!r.deleted) { const o = ownerOf(dir, r); out[r.id] = { owner: o, ...statusOf(c.list, o) }; }
        send(200, { reports: out, cli: !c.err });
      });
    }
    if (p === '/events' && req.method === 'GET') { if (!lv) return send(404, { error: 'live off' }); return lv.route(req, res); }
    // Needs you: GET ?seen=a,b (ids the page has opened locally); POST one op:
    //   {op:'opened', id} | {op:'handled', id, key} | {op:'unhandled', id, key}  -> hub ops (hub.log.jsonl)
    //   {op:'read', id, threadId}                                              -> <report>/reads.json (reads.log.jsonl)
    if (p === '/needs-you' && req.method === 'GET') return send(200, needsYou(dir, { seen: (url.searchParams.get('seen') || '').split(',').filter(Boolean) }));
    if (p === '/needs-you' && req.method === 'POST') {
      return readBody(req, (body) => {
        try {
          const op = JSON.parse(body);
          if (op && op.op === 'read') readOp(dir, String(op.id || ''), op);
          else if (op && ['opened', 'handled', 'unhandled'].includes(op.op)) hubOp(op, dir);
          else throw new Error('needs-you op must be opened | handled | unhandled | read');
          send(200, needsYou(dir, { seen: Array.isArray(op.seen) ? op.seen : [] }));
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
        // @claude in a new comment or reply: send that thread to the report's owner session
        if (!['add', 'reply'].includes(op.op) || !tagged(op.text)) return;
        const r = loadHub(dir).reports.find((x) => x.id === id);
        const t = op.op === 'add' ? doc.threads[doc.threads.length - 1] : doc.threads.find((x) => x.id === op.threadId);
        const ow = r && ownerOf(dir, r);
        if (ow && t) { pushInbox(dir, ow, `@claude was tagged on a report comment. Reply there.\n${compactRef(dir, id, [t.id])}`, { report: id, threads: [t.id], kind: 'tag' }); listSessions().then((c) => writeSessionMap(dir, c.list)); }
      });
      if (rest === '/send' && req.method === 'POST') {
        // "Send to agent": every open comment of this report, as a compact reference, to the owner's inbox
        const r = loadHub(dir).reports.find((x) => x.id === id);
        const ow = r && ownerOf(dir, r);
        if (!ow) return send(400, { error: 'this report has no owner session (hub.mjs owner <id> <session name>)' });
        let text;
        try { text = compactRef(dir, id); } catch (e) { return send(400, { error: e.message }); }
        const msg = pushInbox(dir, ow, `The user sent you their open comments on a report. Answer each one with comments.mjs reply.\n${text}`, { report: id, kind: 'send' });
        return listSessions().then((c) => { writeSessionMap(dir, c.list); send(200, { ok: true, id: msg.id, owner: ow, ...statusOf(c.list, ow) }); });
      }
      if (rest === '/highlights') return highlightsRoute(req, send, path.join(d, 'highlights.json'));
      if (rest === '/checklist') return checklistRoute(req, send, path.join(d, 'checklist.json'));
      if (rest === '/decisions') return checklistRoute(req, send, path.join(d, 'decisions.json'));
      if (rest.startsWith('/assets/') && req.method === 'GET' && !rest.includes('..')) return sendFile(res, send, path.join(d, decodeURIComponent(rest)));
      if (rest === '/ref' && req.method === 'GET') {
        try { return send(200, reference(dir, id), 'text/plain'); } catch (e) { return send(404, { error: e.message }); }
      }
    }
    send(404, { error: 'not found' });
  });
  server.on('close', () => lv && lv.stop());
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
    createHubServer(dir).listen(port, '127.0.0.1', () => {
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
