// Comment threads stored as <report>.comments.json next to the report.
// Shape: {threads:[{id, anchor, status:"open"|"resolved", messages:[{id, author, text, at}]}]}
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { withLock } from './hub-store.mjs';

export function commentsPathFor(reportPath) {
  const dir = path.dirname(reportPath);
  const base = path.basename(reportPath).replace(/\.(html|md)$/i, '');
  return path.join(dir, `${base}.comments.json`);
}

export function load(file) {
  try {
    const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Array.isArray(doc.threads) ? doc : { threads: [] };
  } catch {
    return { threads: [] };
  }
}

export function save(file, doc) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(doc, null, 2) + '\n');
  fs.renameSync(tmp, file);
}

const id = () => crypto.randomBytes(5).toString('hex');
const now = () => new Date().toISOString();
const cleanAuthor = (a) => (a === 'claude' ? 'claude' : 'you');

function needText(t) {
  const s = String(t ?? '').trim();
  if (!s) throw new Error('text is required');
  if (s.length > 10000) throw new Error('text too long');
  return s;
}
function thread(doc, threadId) {
  const t = doc.threads.find((x) => x.id === threadId);
  if (!t) throw new Error(`no thread ${threadId}`);
  return t;
}
function message(t, messageId) {
  const m = t.messages.find((x) => x.id === messageId);
  if (!m) throw new Error(`no message ${messageId}`);
  return m;
}

// Apply one operation to the doc (mutates) and return the doc.
// ops: add {anchor, text, author}, reply {threadId, text, author}, edit {threadId, messageId, text},
// delete {threadId, messageId?} (no messageId or last message = whole thread), resolve/reopen {threadId}.
export function apply(doc, op) {
  switch (op && op.op) {
    case 'add': {
      const a = op.anchor || {};
      if (!a.quote) throw new Error('anchor.quote is required');
      const anchor = {
        headingId: String(a.headingId || ''),
        quote: String(a.quote),
        prefix: String(a.prefix || ''),
        suffix: String(a.suffix || ''),
        ...(a.block ? { block: String(a.block).slice(0, 80) } : {}),
        ...(a.item ? { item: String(a.item).slice(0, 80) } : {}),
        ...(a.inner ? { inner: 1 } : {}),
      };
      const t = { id: id(), anchor, status: 'open', messages: [{ id: id(), author: cleanAuthor(op.author), text: needText(op.text), at: now() }] };
      doc.threads.push(t);
      return doc;
    }
    case 'reply':
      thread(doc, op.threadId).messages.push({ id: id(), author: cleanAuthor(op.author), text: needText(op.text), at: now() });
      return doc;
    case 'edit': {
      const m = message(thread(doc, op.threadId), op.messageId);
      m.text = needText(op.text);
      m.edited = now();
      return doc;
    }
    case 'delete': {
      // Soft delete: nothing is removed from the file. `comments.mjs purge` removes for real.
      const t = thread(doc, op.threadId);
      const live = t.messages.filter((m) => !m.deleted);
      if (op.messageId && live.length > 1) {
        const m = message(t, op.messageId);
        m.deleted = now();
      } else {
        if (t.status !== 'deleted') t.prevStatus = t.status;
        t.status = 'deleted';
        t.deleted = now();
      }
      return doc;
    }
    case 'restore': {
      const t = thread(doc, op.threadId);
      if (op.messageId) delete message(t, op.messageId).deleted;
      else if (t.status === 'deleted') { t.status = t.prevStatus || 'open'; delete t.deleted; }
      return doc;
    }
    case 'resolve':
    case 'reopen':
      thread(doc, op.threadId).status = op.op === 'resolve' ? 'resolved' : 'open';
      return doc;
    default:
      throw new Error(`unknown op ${op && op.op}`);
  }
}

export function logPathFor(commentsFile) {
  return commentsFile.endsWith('comments.json') ? commentsFile.replace(/comments\.json$/, 'comments.log.jsonl') : commentsFile + '.log.jsonl';
}

// Every change: apply ONE op to the current file, append it to the append-only log, then write.
// The page can only send ops (never a whole file), so a stale tab cannot wipe other threads.
export function applyToFile(file, op) {
  return withLock(file + '.lock', () => applyLocked(file, op));
}
function applyLocked(file, op) {
  const before = load(file);
  const known = new Set(before.threads.flatMap((t) => [t.id, ...t.messages.map((m) => m.id)]));
  const doc = apply(before, op);
  const created = doc.threads.flatMap((t) => [t.id, ...t.messages.map((m) => m.id)]).filter((x) => !known.has(x));
  fs.appendFileSync(logPathFor(file), JSON.stringify({ at: now(), op, created }) + '\n');
  save(file, doc);
  return doc;
}

// Remove soft-deleted threads and messages for real (CLI only).
export function purge(file) {
  return withLock(file + '.lock', () => purgeLocked(file));
}
function purgeLocked(file) {
  const doc = load(file);
  const n = doc.threads.length;
  doc.threads = doc.threads.filter((t) => t.status !== 'deleted');
  for (const t of doc.threads) t.messages = t.messages.filter((m) => !m.deleted);
  fs.appendFileSync(logPathFor(file), JSON.stringify({ at: now(), op: { op: 'purge' }, removedThreads: n - doc.threads.length }) + '\n');
  save(file, doc);
  return n - doc.threads.length;
}

export { localTime } from './config.mjs';
