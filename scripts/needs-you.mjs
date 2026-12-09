#!/usr/bin/env node
// "Needs you": what the user is waiting on, across every live report in the hub.
//   node needs-you.mjs list [--json]           (agents: what is the user waiting on?)
// Kinds (newest first):
//   mention     a teammate's comment/reply that @mentions me (my GitHub login, email local part, email or name)
//   reply       an open thread whose newest message is from claude, or a teammate's reply in a thread I wrote in,
//               not yet read (reads.json)
//   decision    a decision card with no choice and no action in decisions.json
//   new-report  a report never opened (hub op {op:'opened'} or the page's own `seen` list)
//   callout     a `> [!needs-you] ...` line not handled (hub op {op:'handled', id, key}, or a resolved
//               comment thread whose quote sits inside the callout text)
// Filters (needsYou opts; GET /needs-you query): scope 'me' (default: only what is addressed to me) | 'all'
// (team view: every mention and reply), types (comma list), person (who wrote / tagged / owns), report, folder.
// Every item has who:{name, login?} and folder; the result also has facets {types, people, reports} and total.
// Read markers: <report>/reads.json {threads:{<threadId>: <claude message count read>}, seen:{<messageId>:1}}, one op per change,
// locked, logged to reads.log.jsonl. Opened / handled live in hub.json (logged in hub.log.jsonl).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { paths, loadHub, withLock, hubDir } from './hub-store.mjs';
import { load as loadComments } from './comments-store.mjs';
import { decisionId, decisionOptions } from './blocks-more.mjs';
import { isMain } from './is-main.mjs';
import { whoAmI, isMine, handleOf } from './people.mjs';

const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const mtimeIso = (f) => { try { return fs.statSync(f).mtime.toISOString(); } catch { return null; } };
// when the report was added: meta.json birth time (meta.created is a display string, minute precision)
const bornIso = (f) => { try { const s = fs.statSync(f); return (s.birthtimeMs ? s.birthtime : s.mtime).toISOString(); } catch { return null; } };
const oneLine = (s, n = 140) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };
export const calloutKey = (text) => crypto.createHash('sha1').update(oneLine(text, 10000)).digest('hex').slice(0, 10);
// the report's agent session by its CURRENT name (ownerSessionId -> inbox/sessions.json), else the stored name
const ownerOf = (dir, r) => (r.ownerSessionId && readJson(path.join(dir, 'inbox', 'sessions.json'), {})[r.ownerSessionId]) || r.owner || readJson(path.join(paths(dir).report(r.id), 'meta.json'), {}).author || null;

// ---------- read markers ----------
export const readsPath = (dir, id) => path.join(paths(dir).report(id), 'reads.json');
export function loadReads(file) { const d = readJson(file, {}); return { threads: (d && d.threads) || {}, seen: (d && d.seen) || {} }; }
const claudeCount = (t) => t.messages.filter((m) => !m.deleted && m.author === 'claude').length;
// op {op:'read', threadId, count?}: count defaults to the thread's current claude message count.
export function readOp(dir, id, op) {
  if (!op || op.op !== 'read' || !op.threadId) throw new Error('read op must be {op:"read", threadId}');
  const d = paths(dir).report(id);
  if (!fs.existsSync(d)) throw new Error(`no report ${id}`);
  const file = readsPath(dir, id);
  return withLock(file + '.lock', () => {
    const t = loadComments(path.join(d, 'comments.json')).threads.find((x) => x.id === op.threadId);
    if (!t) throw new Error(`no thread ${op.threadId}`);
    const doc = loadReads(file);
    doc.threads[t.id] = Number.isInteger(op.count) ? op.count : claudeCount(t);
    for (const m of t.messages) doc.seen[m.id] = 1; // teammates' replies and mentions in this thread: read
    fs.appendFileSync(file.replace(/\.json$/, '.log.jsonl'), JSON.stringify({ at: new Date().toISOString(), op }) + '\n');
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(doc, null, 2) + '\n');
    fs.renameSync(tmp, file);
    return doc;
  });
}

// ---------- the list ----------
export function calloutsOf(md) {
  const out = [];
  const lines = String(md || '').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^>\s*\[!needs-you\]\s*(.*)$/i);
    if (!m) continue;
    const parts = [m[1]];
    while (i + 1 < lines.length && /^>/.test(lines[i + 1]) && !/^>\s*\[!/.test(lines[i + 1])) parts.push(lines[++i].replace(/^>\s?/, ''));
    const text = parts.join(' ').trim();
    if (text) out.push({ key: calloutKey(text), text });
  }
  return out;
}

const lc = (x) => String(x || '').toLowerCase();
const whoOf = (by, fallback) => (by ? { name: by.name || by.gh || 'someone', ...(by.gh || by.email ? { login: by.gh || handleOf(by.email, by.name) } : {}) } : fallback ? { name: fallback } : null);
const TYPES = ['mention', 'reply', 'decision', 'callout', 'new-report'];

export function needsYou(dir = hubDir(), { seen = [], scope = 'me', types = null, person = null, report = null, folder = null } = {}) {
  const seenSet = new Set(seen);
  const me = whoAmI(dir);
  const human = (m) => m.author !== 'claude';
  const mine = (m) => human(m) && (!m.by || isMine(m.by, me)); // no `by` = written in this hub before team sync
  const items = [];
  const h = loadHub(dir);
  for (const r of h.reports) {
    if (r.deleted || r.archived) continue;
    const d = paths(dir).report(r.id);
    const owner = ownerOf(dir, r);
    const base = { report: r.id, title: r.title, owner, folder: r.folder || null };
    const created = bornIso(path.join(d, 'meta.json')) || mtimeIso(path.join(d, 'report.md')) || mtimeIso(path.join(d, 'report.html'));
    let md = '';
    try { md = fs.readFileSync(path.join(d, 'report.md'), 'utf8'); } catch {}
    const threads = loadComments(path.join(d, 'comments.json')).threads;
    const reads = loadReads(path.join(d, 'reads.json'));
    for (const t of threads) {
      if (t.status === 'deleted' || (t.kind === 'update' && !t.messages.some((m) => !m.deleted && m.author !== 'claude'))) continue; // an update note counts as "needs you" only once someone replied in it
      const live = t.messages.filter((m) => !m.deleted);
      if (!live.length) continue;
      const inThread = live.some(mine);
      const mentioned = new Set();
      // 1. mentions (any status but deleted): a teammate's message naming me (scope all: anyone named)
      // Someone else's @claude (or agent tag) on MY report is not delivered to my agent; it is a mention of me.
      const myReport = !!r.ownerPerson && (me.handles.includes(lc(r.ownerPerson.login)) || (!!r.ownerPerson.email && lc(r.ownerPerson.email) === lc(me.email)));
      const tagsMyAgent = (m) => myReport && (/(^|[^\w@])@claude\b/i.test(m.text || '') || !!m.target);
      for (const m of live) {
        if (!human(m) || reads.seen[m.id]) continue;
        const named = m.mentioned || [];
        const viaTag = !mine(m) && tagsMyAgent(m);
        if (!named.length && !viaTag) continue;
        const forMe = !mine(m) && (viaTag || named.some((x) => me.handles.includes(lc(x))));
        if (!forMe && scope !== 'all') continue;
        mentioned.add(m.id);
        items.push({ kind: 'mention', ...base, text: oneLine(m.text), at: m.at, who: whoOf(m.by), to: viaTag ? [...new Set([...named, lc(r.ownerPerson.login)])] : named, forMe, ...(viaTag ? { via: 'agent-tag' } : {}), target: { type: 'thread', id: t.id, message: m.id } });
      }
      if (t.status !== 'open') continue;
      // 2. replies: the agent (in a thread I started or wrote in), or a teammate in a thread I wrote in
      const last = live[live.length - 1];
      if (last.author === 'claude') {
        if (claudeCount(t) <= (reads.threads[t.id] || 0)) continue;
        if (scope !== 'all' && !mine(live[0]) && !inThread) continue;
        items.push({ kind: 'reply', ...base, text: oneLine(last.text), at: last.at, who: { name: 'Claude', login: 'claude', ...(last.agent && last.agent.app ? { app: last.agent.app } : {}) /* authors: which agent app, for the row's colour */ }, target: { type: 'thread', id: t.id } });
      } else if (!mine(last) && !mentioned.has(last.id) && !reads.seen[last.id] && (inThread || scope === 'all') && live.length > 1) {
        items.push({ kind: 'reply', ...base, text: oneLine(last.text), at: last.at, who: whoOf(last.by), target: { type: 'thread', id: t.id, message: last.id } });
      }
    }
    // 3. unanswered decisions
    const st = readJson(path.join(d, 'decisions.json'), {}).decisions || {};
    const fences = [...md.matchAll(/^```decision[^\n]*\n([\s\S]*?)^```/gm)];
    fences.forEach((m, n) => {
      let spec; try { spec = JSON.parse(m[1]); } catch { return; }
      const id = decisionId(spec, n + 1), s = st[id];
      if (s && (s.choice || s.action)) return;
      const opts = decisionOptions(spec), rec = opts.find((o) => o.id === spec.recommended || o.label === spec.recommended);
      items.push({ kind: 'decision', ...base, text: oneLine(spec.question), at: created, who: whoOf(null, owner), target: { type: 'decision', id }, options: opts.map((o) => ({ id: o.id, label: o.label })), recommended: rec ? rec.id : null });
    });
    // 4. unopened new report
    if (!r.opened && !seenSet.has(r.id)) items.push({ kind: 'new-report', ...base, text: oneLine(r.title), at: created, who: whoOf(null, owner), target: { type: 'report', id: r.id } });
    // 5. open [!needs-you] callouts
    const handled = r.handled || {};
    const resolvedQuotes = threads.filter((t) => t.status === 'resolved').map((t) => oneLine(t.anchor && t.anchor.quote, 10000)).filter(Boolean);
    for (const c of calloutsOf(md)) {
      if (handled[c.key]) continue;
      const flat = oneLine(c.text, 10000);
      if (resolvedQuotes.some((q) => flat.includes(q))) continue;
      items.push({ kind: 'callout', ...base, text: oneLine(c.text), at: created, who: whoOf(null, owner), target: { type: 'callout', id: c.key } });
    }
  }
  const order = { mention: 0, reply: 1, decision: 2, callout: 3, 'new-report': 4 };
  items.sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')) || order[a.kind] - order[b.kind]);
  // facets over the scoped list (before the user's filters), so the filter menus show what exists
  const facets = { types: Object.fromEntries(TYPES.map((k) => [k, items.filter((i) => i.kind === k).length])), people: [], reports: [] };
  const ppl = new Map(), rps = new Map();
  for (const i of items) {
    if (i.who) { const k = lc(i.who.login || i.who.name); const p = ppl.get(k) || { key: k, name: i.who.name, login: i.who.login || null, count: 0 }; p.count++; ppl.set(k, p); }
    const rp = rps.get(i.report) || { id: i.report, title: i.title, folder: i.folder, count: 0 }; rp.count++; rps.set(i.report, rp);
  }
  facets.people = [...ppl.values()].sort((a, b) => b.count - a.count);
  facets.reports = [...rps.values()];
  const fol = new Map();
  for (const i of items) if (i.folder) { const f = h.folders.find((x) => x.id === i.folder); const e = fol.get(i.folder) || { id: i.folder, name: f ? f.name : i.folder, count: 0 }; e.count++; fol.set(i.folder, e); }
  facets.folders = [...fol.values()];
  const want = types && types.length ? new Set(types) : null;
  const pk = person ? lc(person) : null;
  const out = items.filter((i) => (!want || want.has(i.kind))
    && (!pk || (i.who && (lc(i.who.login) === pk || lc(i.who.name) === pk)))
    && (!report || i.report === report)
    && (!folder || i.folder === folder || (folder === '-' && !i.folder)));
  // forMeCount: the sidebar badge ("For me", no filters), whatever filters the list uses
  const forMeCount = scope === 'me' ? items.length : needsYou(dir, { seen }).total;
  return { count: out.length, items: out, total: items.length, forMeCount, scope, facets, me: { name: me.name, login: me.login, handles: me.handles } };
}

// Query string -> needsYou options (GET /needs-you?seen=a,b&scope=me|all&type=mention,reply&person=&report=&folder=)
export function inboxQuery(sp) {
  const list = (k) => (sp.get(k) || '').split(',').map((x) => x.trim()).filter(Boolean);
  return { seen: list('seen'), scope: sp.get('scope') === 'all' ? 'all' : 'me', types: list('type'), person: sp.get('person') || null, report: sp.get('report') || null, folder: sp.get('folder') || null };
}

const age = (at) => {
  if (!at) return '-';
  const s = Math.max(0, (Date.now() - Date.parse(at)) / 1000);
  return s < 3600 ? `${Math.round(s / 60)}m` : s < 86400 ? `${Math.round(s / 3600)}h` : `${Math.round(s / 86400)}d`;
};

if (isMain(import.meta.url)) {
  const [cmd, flag] = process.argv.slice(2);
  if (cmd !== 'list') { console.error('usage: needs-you.mjs list [--json]'); process.exit(2); }
  const out = needsYou();
  if (flag === '--json') console.log(JSON.stringify(out, null, 2));
  else if (!out.count) console.log('Nothing needs the user right now.');
  else {
    console.log(`${out.count} item(s) need the user:`);
    for (const i of out.items) console.log(`- [${i.kind}] ${i.report} "${i.title}" (${i.owner || 'no owner'}, ${age(i.at)} ago): ${i.text}`);
  }
}
