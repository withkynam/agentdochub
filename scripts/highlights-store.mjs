// Highlights stored as <report>.highlights.json next to the report (hub: reports/<id>/highlights.json).
// Shape: {highlights:[{id, anchor:{headingId, quote, prefix, suffix, block?, item?, inner?}, color, context?, threadId?, at, edited?, deleted?}]}
// Every change is ONE op, appended to highlights.log.jsonl, written under a lock (same model as comments-store).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { withLock } from './hub-store.mjs';
import { applyToFile as applyComment } from './comments-store.mjs';

export const COLORS = ['yellow', 'green', 'blue', 'pink', 'purple'];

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

const newId = () => crypto.randomBytes(5).toString('hex');
const now = () => new Date().toISOString();
function color(c) {
  const s = String(c || '').toLowerCase();
  if (!COLORS.includes(s)) throw new Error(`color must be one of ${COLORS.join(', ')}`);
  return s;
}
function cleanAnchor(a = {}) {
  if (!a.quote || !String(a.quote).trim()) throw new Error('anchor.quote is required');
  return {
    headingId: String(a.headingId || ''),
    quote: String(a.quote).slice(0, 2000),
    prefix: String(a.prefix || '').slice(0, 200),
    suffix: String(a.suffix || '').slice(0, 200),
    ...(a.block ? { block: String(a.block).slice(0, 80) } : {}),
    ...(a.item ? { item: String(a.item).slice(0, 80) } : {}),
    ...(a.inner ? { inner: 1 } : {}),
  };
}
function find(doc, id) {
  const h = doc.highlights.find((x) => x.id === id);
  if (!h) throw new Error(`no highlight ${id}`);
  return h;
}
function live(doc, id) {
  const h = find(doc, id);
  if (h.deleted) throw new Error(`highlight ${id} is removed`);
  return h;
}

// Pure part: apply one op to the doc (mutates) and return {doc, id}.
// ops: add {anchor, color, context?}, recolor {id, color}, remove {id} (soft), restore {id}.
// `note` needs the comments file, so it lives in applyToFile.
export function apply(doc, op) {
  switch (op && op.op) {
    case 'add': {
      const h = { id: newId(), anchor: cleanAnchor(op.anchor), color: color(op.color), at: now() };
      if (op.context) h.context = String(op.context).replace(/\s+/g, ' ').trim().slice(0, 120);
      doc.highlights.push(h);
      return { doc, id: h.id };
    }
    case 'recolor': {
      const h = live(doc, op.id);
      h.color = color(op.color);
      h.edited = now();
      return { doc, id: h.id };
    }
    case 'remove': {
      const h = find(doc, op.id);
      if (!h.deleted) h.deleted = now();
      return { doc, id: h.id };
    }
    case 'restore': {
      const h = find(doc, op.id);
      delete h.deleted;
      return { doc, id: h.id };
    }
    default:
      throw new Error(`unknown op ${op && op.op}`);
  }
}

// One op -> highlights.json (+ log line). `note {id, text, author?}` adds a comment thread with the
// highlight's anchor to the comments file next to it (or replies to the linked thread) and stores threadId.
// Returns {highlights, id, threadId?}.
export function applyToFile(file, op) {
  return withLock(file + '.lock', () => {
    const doc = load(file);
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
      h.edited = now();
      res = { doc, id: h.id };
    } else res = apply(doc, op);
    fs.appendFileSync(logPathFor(file), JSON.stringify({ at: now(), op, id: res.id }) + '\n');
    save(file, doc);
    const h = doc.highlights.find((x) => x.id === res.id);
    return { highlights: doc.highlights, id: res.id, ...(h && h.threadId ? { threadId: h.threadId } : {}) };
  });
}

// Report order: heading order in report.md (intro first, unknown headings last), then quote position.
export function ordered(highlights, md = '', headingIds = []) {
  const rank = (h) => (!h.anchor.headingId ? -1 : headingIds.includes(h.anchor.headingId) ? headingIds.indexOf(h.anchor.headingId) : 1e6);
  const pos = (h) => { const i = md.indexOf(h.anchor.quote); return i < 0 ? 1e12 : i; };
  return [...highlights].sort((a, b) => rank(a) - rank(b) || pos(a) - pos(b) || String(a.at).localeCompare(String(b.at)));
}
