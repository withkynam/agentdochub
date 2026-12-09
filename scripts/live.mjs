// Live hub: watch the store and the kit's design files, push change events to open pages (SSE).
// Polls file mtimes (portable, no native watchers). Events:
//   {type:'hub'}                 hub.json changed (tabs, folders, order)
//   {type:'report', id}          report.html changed (agent re-rendered, or report.md edited -> re-rendered here)
//   {type:'comments'|'decisions'|'checklist'|'highlights', id}
//   {type:'design'}              template / renderer changed -> every report re-rendered
//   {type:'hub-ui'}              the hub page itself changed
//   {type:'reads', id}           reply read markers changed
//   {type:'claude', id}          pending-claude.json changed (a tagged thread is waiting for / got a Claude reply)
//   {type:'edits', id}           edits.json changed (an "Edit with the agent" job moved: received, a step, done, failed)
//   {type:'needs-you'}          once per tick when any input of GET /needs-you changed (refetch it)
//   {type:'team', ...status}     team sync finished (GET /team/status shape; `replaced` lists report.md last-writer-wins)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { paths, loadHub } from './hub-store.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
// the report template is report.html plus its parts in templates/report/ (see report-lib expandTemplate)
const PARTS = (() => { try { return fs.readdirSync(path.join(here, '..', 'templates', 'report')).map((f) => '../templates/report/' + f); } catch { return []; } })();
const DESIGN = ['../templates/report.html', ...PARTS, 'report-lib.mjs', 'blocks-extra.mjs', 'blocks-more.mjs', 'viz.mjs', 'anchor.mjs'].map((f) => path.join(here, f));
const HUB_UI = path.join(here, '..', 'templates', 'hub.html');
const mt = (f) => { try { return fs.statSync(f).mtimeMs; } catch { return 0; } };

export function snapshot(dir, extra = {}) {
  const s = { hub: mt(paths(dir).hub), design: Math.max(...DESIGN.map(mt)), hubUi: mt(HUB_UI), r: {} };
  for (const r of loadHub(dir).reports) {
    if (r.deleted) continue;
    const d = paths(dir).report(r.id);
    s.r[r.id] = { html: mt(path.join(d, 'report.html')), md: mt(path.join(d, 'report.md')), comments: mt(path.join(d, 'comments.json')), decisions: mt(path.join(d, 'decisions.json')), checklist: mt(path.join(d, 'checklist.json')), highlights: mt(path.join(d, 'highlights.json')), reads: mt(path.join(d, 'reads.json')), claude: mt(path.join(d, 'pending-claude.json')), edits: mt(path.join(d, 'edits.json')) };
  }
  return Object.assign(s, extra);
}

// Pure: what changed between two snapshots.
export function diff(a, b) {
  const ev = [];
  if (!a) return ev;
  if (a.hub !== b.hub) ev.push({ type: 'hub' });
  if (a.design !== b.design) ev.push({ type: 'design' });
  if (a.hubUi !== b.hubUi) ev.push({ type: 'hub-ui' });
  for (const [id, n] of Object.entries(b.r)) {
    const o = a.r[id];
    if (!o) continue; // a new tab arrives with the hub event
    if (o.html !== n.html) ev.push({ type: 'report', id });
    for (const k of ['comments', 'decisions', 'checklist', 'highlights', 'reads', 'claude', 'edits']) if (o[k] !== undefined && o[k] !== n[k]) ev.push({ type: k, id });
  }
  return ev;
}

export function createLive(dir, { render, every = 600, build = null } = {}) {
  const clients = new Set(), pings = new Set();
  let last = null, timer = null;
  const send = (ev) => { const line = `data: ${JSON.stringify(ev)}\n\n`; for (const c of clients) { try { c.write(line); } catch {} } };
  function tick() {
    let cur;
    try { cur = snapshot(dir); } catch { return; }
    const ev = diff(last, cur);
    // report.md edited without a re-render, or the design changed: re-render here so the page follows
    const stale = last ? Object.entries(cur.r).filter(([id, x]) => last.r[id] && last.r[id].md !== x.md && last.r[id].html === x.html).map(([id]) => id) : [];
    const all = ev.some((e) => e.type === 'design') ? Object.keys(cur.r) : stale;
    if (render && all.length) {
      for (const id of all) { try { render(dir, id); } catch (e) { console.warn(`live re-render ${id}: ${e.message.split('\n')[0]}`); } }
      try { cur = snapshot(dir); } catch {}
      for (const id of all) if (!ev.find((e) => e.type === 'report' && e.id === id)) ev.push({ type: 'report', id });
    }
    last = cur;
    // the hub page forwards 'comments' to the open report, which then re-reads /claude too
    for (const e of ev.filter((x) => x.type === 'claude')) if (!ev.some((x) => x.type === 'comments' && x.id === e.id)) ev.push({ type: 'comments', id: e.id });
    if (ev.some((e) => ['hub', 'report', 'comments', 'decisions', 'reads'].includes(e.type))) ev.push({ type: 'needs-you' });
    for (const e of ev) send(e);
  }
  return {
    start() { tick(); timer = setInterval(tick, every); timer.unref?.(); return this; },
    stop() { clearInterval(timer); for (const p of pings) clearInterval(p); for (const c of clients) try { c.end(); } catch {} },
    tick,
    notify(ev) { send(ev); },
    route(req, res) {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
      res.write('retry: 2000\n\n');
      if (build) res.write(`data: ${JSON.stringify({ type: 'hello', build: typeof build === 'function' ? build() : build })}\n\n`);
      clients.add(res);
      const ping = setInterval(() => { try { res.write(': ping\n\n'); } catch {} }, 20000);
      ping.unref?.(); pings.add(ping);
      req.on('close', () => { clearInterval(ping); clients.delete(res); });
    },
  };
}

// Version stamp per report for hub.json (lets the poll fallback notice changes too).
export function versionOf(dir, id) { return Math.round(mt(path.join(paths(dir).report(id), 'report.html'))); }
