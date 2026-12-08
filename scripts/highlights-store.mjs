// Highlights stored as <report>.highlights.json next to the report (hub: reports/<id>/highlights.json).
// Shape: {highlights:[{id, anchor:{headingId, quote, prefix, suffix, block?, item?, inner?}, color, context?, threadId?, at, edited?, deleted?}]}
// Every change is ONE op, appended to highlights.log.jsonl, written under a lock (same model as comments-store).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { withLock } from './hub-store.mjs';
import { applyToFile as applyComment } from './comments-store.mjs';
import { stamp, replay } from './oplog.mjs';
import { COLORS, apply, newId, live } from './highlights-core.mjs';
export { COLORS, apply };


export function highlightsPathFor(reportPath) {
  const base = path.basename(reportPath).replace(/\.(html|md)$/i, '');
  return path.join(path.dirname(reportPath), `${base}.highlights.json`);
}
// the comments file that sits next to a highlights file (hub: comments.json, single report: <name>.comments.json)
export const commentsFileFor = (file) => file.replace(/highlights\.json$/, 'comments.json');
export const logPathFor = (file) => file.replace(/highlights\.json$/, 'highlights.log.jsonl');

export function load(file) {
  try {
    const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Array.isArray(doc.highlights) ? doc : { highlights: [] };
  } catch {
    return { highlights: [] };
  }
}
function save(file, doc) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(doc, null, 2) + '\n');
  fs.renameSync(tmp, file);
}

// One op -> highlights.json (+ log line). `note {id, text, author?}` adds a comment thread with the
// highlight's anchor to the comments file next to it (or replies to the linked thread) and stores threadId.
// Returns {highlights, id, threadId?}.
export function applyToFile(file, op) {
  return withLock(file + '.lock', () => {
    const doc = load(file);
    const st = stamp(path.dirname(file));
    if (op && op.op === 'add') op = { ...op, hid: newId() };
    let res;
    if (op && op.op === 'note') {
      const h = live(doc, op.id);
      const cf = commentsFileFor(file);
      const linked = h.threadId && (() => { try { const c = JSON.parse(fs.readFileSync(cf, 'utf8')); return (c.threads || []).find((t) => t.id === h.threadId && t.status !== 'deleted'); } catch { return null; } })();
      if (linked) applyComment(cf, { op: 'reply', threadId: h.threadId, text: op.text, author: op.author });
      else {
        const c = applyComment(cf, { op: 'add', anchor: h.anchor, text: op.text, author: op.author });
        h.threadId = c.threads[c.threads.length - 1].id;
      }
      h.edited = st.at;
      res = { doc, id: h.id };
    } else res = apply(doc, op, st);
    const tid = doc.highlights.find((x) => x.id === res.id)?.threadId;
    fs.appendFileSync(logPathFor(file), JSON.stringify({ ...st, op, id: res.id, ...(op.op === 'note' && tid ? { threadId: tid } : {}) }) + '\n');
    save(file, doc);
    const h = doc.highlights.find((x) => x.id === res.id);
    return { highlights: doc.highlights, id: res.id, ...(h && h.threadId ? { threadId: h.threadId } : {}) };
  });
}

// Rebuild highlights.json from highlights.log.jsonl (team sync). Old add lines get their id from `id`.
export function replayLog(logFile) {
  return replay(logFile, () => ({ highlights: [] }), (doc, e) => {
    const op = e.op.op === 'add' && !e.op.hid && e.id ? { ...e.op, hid: e.id } : e.op;
    apply(doc, op, { at: e.at, by: e.by, threadId: e.threadId });
    return doc;
  });
}

// Report order: heading order in report.md (intro first, unknown headings last), then quote position.
export function ordered(highlights, md = '', headingIds = []) {
  const rank = (h) => (!h.anchor.headingId ? -1 : headingIds.includes(h.anchor.headingId) ? headingIds.indexOf(h.anchor.headingId) : 1e6);
  const pos = (h) => { const i = md.indexOf(h.anchor.quote); return i < 0 ? 1e12 : i; };
  return [...highlights].sort((a, b) => rank(a) - rank(b) || pos(a) - pos(b) || String(a.at).localeCompare(String(b.at)));
}

// One-time, idempotent migration (run on every GET; writes only when something changes):
// a highlight is only a coloured mark now. A legacy `note` text that is not yet in a comment thread
// becomes a normal thread with the same anchor (linked by threadId); the note field is then dropped.
// Threads made by the old `note` op already live in comments.json and stay as normal threads.
export function migrateNotes(file) {
  if (!fs.existsSync(file)) return 0;
  return withLock(file + '.lock', () => {
    const doc = load(file);
    const todo = doc.highlights.filter((h) => typeof h.note === 'string');
    if (!todo.length) return 0;
    const cf = commentsFileFor(file);
    let threads = [];
    try { threads = JSON.parse(fs.readFileSync(cf, 'utf8')).threads || []; } catch {}
    for (const h of todo) {
      const text = h.note.trim();
      const has = (t) => t.status !== 'deleted' && t.messages.some((m) => !m.deleted && m.text === text);
      const linked = threads.find((t) => t.id === h.threadId && has(t)) || threads.find((t) => t.anchor && t.anchor.quote === h.anchor.quote && has(t));
      if (linked) h.threadId = linked.id;
      else if (text) {
        const c = applyComment(cf, { op: 'add', anchor: h.anchor, text, author: 'you' });
        threads = c.threads;
        h.threadId = threads[threads.length - 1].id;
      }
      delete h.note;
      fs.appendFileSync(logPathFor(file), JSON.stringify({ ...stamp(path.dirname(file)), op: { op: 'migrate-note', id: h.id }, id: h.id, threadId: h.threadId || null }) + '\n');
    }
    save(file, doc);
    return todo.length;
  });
}
