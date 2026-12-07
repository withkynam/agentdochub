// Checklist ticks for a report: {lists:{<listId>:{<itemId>:{done, at}}}}; one op per change, locked, logged.
import fs from 'node:fs';
import { withLock } from './hub-store.mjs';

export const checklistPathFor = (commentsFile) => commentsFile.replace(/comments\.json$/, 'checklist.json');
export function loadChecklist(file) {
  try { const d = JSON.parse(fs.readFileSync(file, 'utf8')); return d && (d.lists || d.decisions) ? { lists: {}, decisions: {}, ...d } : { lists: {}, decisions: {} }; } catch { return { lists: {}, decisions: {} }; }
}
const clean = (s) => String(s || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);
export function applyChecklist(doc, op) {
  if (op && op.op === 'decide') {
    const id = clean(op.id);
    if (!id) throw new Error('decision id is required');
    // actions: approve (the recommended option), pick (another option), edit (own text), ignore; choice null = undo
    const action = ['approve', 'pick', 'edit', 'ignore'].includes(op.action) ? op.action : (op.choice ? 'pick' : null);
    const e = { choice: op.choice ? clean(op.choice) : null, at: new Date().toISOString() };
    if (action && (e.choice || action === 'ignore' || action === 'edit')) e.action = action;
    if (action === 'edit') e.text = String(op.text || '').slice(0, 2000);
    (doc.decisions ||= {})[id] = e;
    return doc;
  }
  if (!op || op.op !== 'check') throw new Error('checklist op must be {op:"check", list, item, done}');
  const list = clean(op.list), item = clean(op.item);
  if (!list || !item) throw new Error('list and item are required');
  (doc.lists ||= {});
  (doc.lists[list] ||= {})[item] = { done: !!op.done, at: new Date().toISOString() };
  return doc;
}
export function checkToFile(file, op) {
  return withLock(file + '.lock', () => {
    const doc = applyChecklist(loadChecklist(file), op);
    fs.appendFileSync(file.replace(/\.json$/, '.log.jsonl'), JSON.stringify({ at: new Date().toISOString(), op }) + '\n');
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(doc, null, 2) + '\n');
    fs.renameSync(tmp, file);
    return doc;
  });
}
