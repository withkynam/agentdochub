// Checklist ticks for a report: {lists:{<listId>:{<itemId>:{done, at}}}}; one op per change, locked, logged.
import fs from 'node:fs';
import path from 'node:path';
import { withLock } from './hub-store.mjs';
import { stamp, replay } from './oplog.mjs';
import { applyChecklist } from './checklist-core.mjs';
export { applyChecklist };

export const checklistPathFor = (commentsFile) => commentsFile.replace(/comments\.json$/, 'checklist.json');
export function loadChecklist(file) {
  try { const d = JSON.parse(fs.readFileSync(file, 'utf8')); return d && (d.lists || d.decisions) ? { lists: {}, decisions: {}, ...d } : { lists: {}, decisions: {} }; } catch { return { lists: {}, decisions: {} }; }
}
export function checkToFile(file, op) {
  return withLock(file + '.lock', () => {
    const st = stamp(path.dirname(file));
    const doc = applyChecklist(loadChecklist(file), op, st);
    fs.appendFileSync(file.replace(/\.json$/, '.log.jsonl'), JSON.stringify({ ...st, op }) + '\n');
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(doc, null, 2) + '\n');
    fs.renameSync(tmp, file);
    return doc;
  });
}
// Rebuild checklist.json / decisions.json from its log (team sync).
export function replayLog(logFile) {
  return replay(logFile, () => ({ lists: {}, decisions: {} }), (doc, e) => applyChecklist(doc, e.op, { at: e.at, by: e.by }));
}
