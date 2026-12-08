#!/usr/bin/env node
// "Needs you": what the user is waiting on, across every live report in the hub.
//   node needs-you.mjs list [--json]           (agents: what is the user waiting on?)
// Kinds (newest first):
//   reply       an open thread whose newest message is from claude and is not yet read (reads.json)
//   decision    a decision card with no choice and no action in decisions.json
//   new-report  a report never opened (hub op {op:'opened'} or the page's own `seen` list)
//   callout     a `> [!needs-you] ...` line not handled (hub op {op:'handled', id, key}, or a resolved
//               comment thread whose quote sits inside the callout text)
// Read markers: <report>/reads.json {threads:{<threadId>: <claude message count read>}}, one op per change,
// locked, logged to reads.log.jsonl. Opened / handled live in hub.json (logged in hub.log.jsonl).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { paths, loadHub, withLock, hubDir } from './hub-store.mjs';
import { load as loadComments } from './comments-store.mjs';
import { decisionId, decisionOptions } from './blocks-more.mjs';
import { isMain } from './is-main.mjs';

const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const mtimeIso = (f) => { try { return fs.statSync(f).mtime.toISOString(); } catch { return null; } };
// when the report was added: meta.json birth time (meta.created is a display string, minute precision)
const bornIso = (f) => { try { const s = fs.statSync(f); return (s.birthtimeMs ? s.birthtime : s.mtime).toISOString(); } catch { return null; } };
const oneLine = (s, n = 140) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };
export const calloutKey = (text) => crypto.createHash('sha1').update(oneLine(text, 10000)).digest('hex').slice(0, 10);
const ownerOf = (dir, r) => r.owner || readJson(path.join(paths(dir).report(r.id), 'meta.json'), {}).author || null;

// ---------- read markers ----------
export const readsPath = (dir, id) => path.join(paths(dir).report(id), 'reads.json');
export function loadReads(file) { const d = readJson(file, {}); return { threads: (d && d.threads) || {} }; }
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

export function needsYou(dir = hubDir(), { seen = [] } = {}) {
  const seenSet = new Set(seen);
  const items = [];
  for (const r of loadHub(dir).reports) {
    if (r.deleted || r.archived) continue;
    const d = paths(dir).report(r.id);
    const base = { report: r.id, title: r.title, owner: ownerOf(dir, r) };
    const created = bornIso(path.join(d, 'meta.json')) || mtimeIso(path.join(d, 'report.md')) || mtimeIso(path.join(d, 'report.html'));
    let md = '';
    try { md = fs.readFileSync(path.join(d, 'report.md'), 'utf8'); } catch {}
    const threads = loadComments(path.join(d, 'comments.json')).threads;
    // 1. agent replies
    const reads = loadReads(path.join(d, 'reads.json')).threads;
    for (const t of threads) {
      if (t.status !== 'open') continue;
      const live = t.messages.filter((m) => !m.deleted);
      const last = live[live.length - 1];
      if (!last || last.author !== 'claude' || claudeCount(t) <= (reads[t.id] || 0)) continue;
      items.push({ kind: 'reply', ...base, text: oneLine(last.text), at: last.at, target: { type: 'thread', id: t.id } });
    }
    // 2. unanswered decisions
    const st = readJson(path.join(d, 'decisions.json'), {}).decisions || {};
    const fences = [...md.matchAll(/^```decision[^\n]*\n([\s\S]*?)^```/gm)];
    fences.forEach((m, n) => {
      let spec; try { spec = JSON.parse(m[1]); } catch { return; }
      const id = decisionId(spec, n + 1), s = st[id];
      if (s && (s.choice || s.action)) return;
      const opts = decisionOptions(spec), rec = opts.find((o) => o.id === spec.recommended || o.label === spec.recommended);
      items.push({ kind: 'decision', ...base, text: oneLine(spec.question), at: created, target: { type: 'decision', id }, options: opts.map((o) => ({ id: o.id, label: o.label })), recommended: rec ? rec.id : null });
    });
    // 3. unopened new report
    if (!r.opened && !seenSet.has(r.id)) items.push({ kind: 'new-report', ...base, text: oneLine(r.title), at: created, target: { type: 'report', id: r.id } });
    // 4. open [!needs-you] callouts
    const handled = r.handled || {};
    const resolvedQuotes = threads.filter((t) => t.status === 'resolved').map((t) => oneLine(t.anchor && t.anchor.quote, 10000)).filter(Boolean);
    for (const c of calloutsOf(md)) {
      if (handled[c.key]) continue;
      const flat = oneLine(c.text, 10000);
      if (resolvedQuotes.some((q) => flat.includes(q))) continue;
      items.push({ kind: 'callout', ...base, text: oneLine(c.text), at: created, target: { type: 'callout', id: c.key } });
    }
  }
  const order = { reply: 0, decision: 1, callout: 2, 'new-report': 3 };
  items.sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')) || order[a.kind] - order[b.kind]);
  return { count: items.length, items };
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
