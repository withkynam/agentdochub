// Pure highlight logic (no Node APIs): used by highlights-store.mjs and by the static Pages site.
import { rid } from './oplog-core.mjs';
export const COLORS = ['yellow', 'green', 'blue', 'pink', 'purple'];
export const newId = () => rid();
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
export function live(doc, id) {
  const h = find(doc, id);
  if (h.deleted) throw new Error(`highlight ${id} is removed`);
  return h;
}

// Pure part: apply one op to the doc (mutates) and return {doc, id}.
// ops: add {anchor, color, context?}, recolor {id, color}, remove {id} (soft), restore {id},
// reanchor {id, anchor} (moved or re-attached), detach {id, why?} (its text is gone).
// `note` needs the comments file, so it lives in applyToFile.
// ctx {at, by} comes from the log line (replay); op.hid fixes the new id.
export function apply(doc, op, ctx = {}) {
  const at = ctx.at || now();
  switch (op && op.op) {
    case 'add': {
      if (op.hid && doc.highlights.some((x) => x.id === op.hid)) throw new Error(`highlight ${op.hid} exists`);
      const h = { id: op.hid || newId(), anchor: cleanAnchor(op.anchor), color: color(op.color), at, ...(ctx.by ? { by: ctx.by } : {}) };
      if (op.context) h.context = String(op.context).replace(/\s+/g, ' ').trim().slice(0, 120);
      doc.highlights.push(h);
      return { doc, id: h.id };
    }
    case 'recolor': {
      const h = live(doc, op.id);
      h.color = color(op.color);
      h.edited = at;
      return { doc, id: h.id };
    }
    case 'remove': {
      const h = find(doc, op.id);
      if (!h.deleted) { h.deleted = at; if (op.via) h.removedWith = String(op.via).slice(0, 60); } // via 'thread:<id>' = removed with its comment thread
      return { doc, id: h.id };
    }
    case 'restore': {
      const h = find(doc, op.id);
      delete h.deleted;
      delete h.removedWith;
      return { doc, id: h.id };
    }
    case 'reanchor': {
      // the report was edited (or the reader pressed Re-attach): point the highlight at its new text;
      // origQuote keeps what the reader first highlighted
      const h = live(doc, op.id), a = cleanAnchor(op.anchor);
      if (!h.origQuote && h.anchor.quote !== a.quote) h.origQuote = h.anchor.quote;
      h.anchor = a;
      delete h.detached;
      delete h.detachWhy;
      return { doc, id: h.id };
    }
    case 'detach': { // its text is gone from the report: listed under "lost its place" until re-attached or removed
      const h = find(doc, op.id);
      if (!h.detached) h.detached = at;
      if (op.why) h.detachWhy = String(op.why).replace(/\s+/g, ' ').trim().slice(0, 300);
      return { doc, id: h.id };
    }
    case 'note': { // replay only: the comment itself is in the comments log
      const h = live(doc, op.id);
      if (ctx.threadId) h.threadId = ctx.threadId;
      h.edited = at;
      return { doc, id: h.id };
    }
    default:
      throw new Error(`unknown op ${op && op.op}`);
  }
}

