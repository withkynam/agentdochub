// Comment threads stored as <report>.comments.json next to the report.
// Shape: {threads:[{id, anchor, status:"open"|"resolved", messages:[{id, author, text, at}]}]}
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { withLock } from './hub-store.mjs';
import { stamp, replay, machineId } from './oplog.mjs';
import { apply, purgeDoc, parseMentions } from './comments-core.mjs';
import { rid as id } from './oplog-core.mjs';
import { load as loadHighlights, applyToFile as applyHighlight } from './highlights-store.mjs';
export { apply, purgeDoc, parseMentions };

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

export function logPathFor(commentsFile) {
  return commentsFile.endsWith('comments.json') ? commentsFile.replace(/comments\.json$/, 'comments.log.jsonl') : commentsFile + '.log.jsonl';
}

// Every change: apply ONE op to the current file, append it to the append-only log, then write.
// The page can only send ops (never a whole file), so a stale tab cannot wipe other threads.
export function applyToFile(file, op) {
  const doc = withLock(file + '.lock', () => applyLocked(file, op));
  // after the comments lock is released (the highlight 'note' op takes the locks the other way round)
  try { cascadeHighlights(file, op, doc); } catch (e) { console.warn(`highlight follow-up: ${e.message}`); }
  return doc;
}
// A deleted thread takes its highlight with it (the highlight linked by threadId, or one on exactly the same
// anchor); restoring the thread brings back the highlights it removed. Both are normal logged highlight ops.
const sameAnchor = (a, b) => ['quote', 'headingId', 'prefix', 'suffix', 'block', 'item'].every((k) => String(a[k] || '') === String(b[k] || ''));
function cascadeHighlights(file, op, doc) {
  if (!op || !op.threadId || !(op.op === 'delete' || (op.op === 'restore' && !op.messageId))) return;
  const t = doc.threads.find((x) => x.id === op.threadId), hf = file.replace(/comments\.json$/, 'highlights.json');
  if (!t || hf === file || !fs.existsSync(hf)) return;
  const via = `thread:${t.id}`;
  for (const h of loadHighlights(hf).highlights) {
    if (op.op === 'delete' && t.status === 'deleted' && !h.deleted && (h.threadId === t.id || sameAnchor(h.anchor, t.anchor))) applyHighlight(hf, { op: 'remove', id: h.id, via });
    if (op.op === 'restore' && t.status !== 'deleted' && h.deleted && h.removedWith === via) applyHighlight(hf, { op: 'restore', id: h.id });
  }
}
function applyLocked(file, op) {
  const before = load(file);
  const st = stamp(path.dirname(file));
  // fix the new ids in the op itself so every clone replays the same document
  if (op && (op.op === 'add' || op.op === 'reply')) { const { mentioned: _drop, ...rest } = op; const men = parseMentions(op.text); op = { ...rest, mid: id(), ...(op.op === 'add' ? { tid: id() } : {}), ...(men.length ? { mentioned: men } : {}) }; }
  if (op && (op.op === 'add' || op.op === 'reply') && op.author === 'claude' && !(op.agent && typeof op.agent === 'object') && fs.existsSync(path.join(path.dirname(file), '..', '..', '.git'))) {
    const login = String(st.by.email || '').split('@')[0].toLowerCase().replace(/[^a-z0-9_-]/g, '');
    op = { ...op, agent: { name: process.env.CLAUDE_SESSION_NAME || process.env.REPORT_AUTHOR || 'claude', person: login, personName: st.by.name, machine: machineId(path.dirname(file)) } };
  }
  const doc = apply(before, op, st);
  const created = op.op === 'add' ? [op.tid, op.mid] : op.op === 'reply' ? [op.mid] : [];
  fs.appendFileSync(logPathFor(file), JSON.stringify({ ...st, op, created }) + '\n');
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
  fs.appendFileSync(logPathFor(file), JSON.stringify({ ...stamp(path.dirname(file)), op: { op: 'purge' }, removedThreads: n - doc.threads.length }) + '\n');
  save(file, doc);
  return n - doc.threads.length;
}

// Rebuild comments.json from comments.log.jsonl (team sync, after a pull). Old lines get their ids from `created`.
export function replayLog(logFile) {
  return replay(logFile, () => ({ threads: [] }), (doc, e) => {
    let op = e.op;
    if (op.op === 'purge') return purgeDoc(doc);
    if (!op.mid && Array.isArray(e.created)) {
      if (op.op === 'add' && e.created.length >= 2) op = { ...op, tid: e.created[0], mid: e.created[1] };
      if (op.op === 'reply' && e.created.length >= 1) op = { ...op, mid: e.created[0] };
    }
    return apply(doc, op, { at: e.at, by: e.by });
  });
}

export { localTime } from './config.mjs';
