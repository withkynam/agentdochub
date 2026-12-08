// Pure checklist / decision logic (no Node APIs): used by checklist-store.mjs and the static Pages site.
const clean = (s) => String(s || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);
export function applyChecklist(doc, op, ctx = {}) {
  const at = ctx.at || new Date().toISOString(), by = ctx.by ? { by: ctx.by } : {};
  if (op && op.op === 'decide') {
    const id = clean(op.id);
    if (!id) throw new Error('decision id is required');
    // actions: approve (the recommended option), pick (another option), edit (own text), ignore; choice null = undo
    const action = ['approve', 'pick', 'edit', 'ignore'].includes(op.action) ? op.action : (op.choice ? 'pick' : null);
    const e = { choice: op.choice ? clean(op.choice) : null, at, ...by };
    if (action && (e.choice || action === 'ignore' || action === 'edit')) e.action = action;
    if (action === 'edit') e.text = String(op.text || '').slice(0, 2000);
    (doc.decisions ||= {})[id] = e;
    return doc;
  }
  if (!op || op.op !== 'check') throw new Error('checklist op must be {op:"check", list, item, done}');
  const list = clean(op.list), item = clean(op.item);
  if (!list || !item) throw new Error('list and item are required');
  (doc.lists ||= {});
  (doc.lists[list] ||= {})[item] = { done: !!op.done, at, ...by };
  return doc;
}
