// Pure comment-thread logic (no Node APIs): used by comments-store.mjs and by the static Pages site.
import { rid } from './oplog-core.mjs';
const id = () => rid();
// @handles in a text (GitHub-login shape), lowercased, unique; @claude is the agent, not a person.
// @alice/<agent> counts as a mention of alice: nobody can address another person's agent, so it goes to her Inbox.
export function parseMentions(text) {
  const out = [];
  for (const m of String(text || '').matchAll(/(^|[^\w@.])@([A-Za-z0-9](?:[A-Za-z0-9_-]{0,38}))(?![\w@])/g)) {
    const h = m[2].toLowerCase().replace(/[-_]+$/, '');
    if (h && h !== 'claude' && !out.includes(h)) out.push(h);
  }
  return out;
}
// Who a message is to / from, for multi-member @claude: a tag's target (lane 6 sends op.agent = '<name>') and the
// agent session that wrote a claude reply (op.agent = {name, person, machine}).
const cut = (x, n) => String(x || '').slice(0, n);
// The session id (when known) is stored next to the name: the page shows the id's CURRENT name, so a /rename
// follows; the stored name is only the fallback for an id nobody can resolve any more.
const sidOf = (x) => (x && x.sessionId ? { sessionId: cut(x.sessionId, 80) } : {});
// authors: which agent app wrote a reply ('codex', ...), when it is not Claude. The page colours the message by it
// (templates/report/authors.js KINDS); a name the registry does not know is drawn as Claude.
const appOf = (x) => { const a = String((x && x.app) || '').toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 24); return a && a !== 'claude' ? { app: a } : {}; };
function tagInfo(op) {
  if (op.author === 'claude' && op.agent && typeof op.agent === 'object') return { agent: { kind: 'agent', name: cut(op.agent.name, 120), person: cut(op.agent.person, 60), personName: cut(op.agent.personName, 120), machine: cut(op.agent.machine, 40), ...sidOf(op.agent), ...(op.agent.via === 'subagent' || op.agent.via === 'background' ? { via: op.agent.via } : {}), ...appOf(op.agent) } };
  if (op.author !== 'claude' && typeof op.agent === 'string' && op.agent) return { target: { name: cut(op.agent, 120), ...(op.person ? { person: cut(op.person, 60) } : {}), ...(op.agentSessionId ? { sessionId: cut(op.agentSessionId, 80) } : {}) } };
  if (op.author !== 'claude' && op.target && op.target.name) return { target: { name: cut(op.target.name, 120), ...(op.target.person ? { person: cut(op.target.person, 60) } : {}), ...sidOf(op.target) } };
  return {};
}
const cleanMentions = (a) => (Array.isArray(a) ? [...new Set(a.map((x) => String(x).toLowerCase().replace(/[^a-z0-9_-]/g, '')).filter(Boolean))].slice(0, 20) : null);
const now = () => new Date().toISOString();
// ---- update notes (update-notes.mjs): a thread of kind 'update' is the hub's note that an agent session added,
// changed or removed a section. It is a real comment thread (reply, follow-up to its agent, resolve, Open/Unread);
// only its colour and "Update" tag differ. The note itself is never sent anywhere; a human reply on it is, like any
// reply. It counts as "needs you" only once someone replied (replied()).
export const isNote = (t) => !!t && t.kind === 'update';
export const humanReplied = (t) => !!t && (t.messages || []).some((m) => !m.deleted && m.author !== 'claude');
// a thread that may go to an agent: every comment, and an update note only once a human wrote in it
// newcomment: what a reader or agent sees instead of the quote of a general (unanchored) comment
export const GENERAL_LABEL = 'General comment (no anchor)';
export const isGeneral = (t) => !!(t && t.anchor && t.anchor.general);
export const quoteOf = (t) => (isGeneral(t) ? GENERAL_LABEL : (t && t.anchor && t.anchor.quote) || '');
export const sendable = (t) => !isNote(t) || humanReplied(t);
const NOTE_TYPES = ['added', 'changed', 'removed'];
const cleanNote = (n) => ({ type: NOTE_TYPES.includes(n && n.type) ? n.type : 'changed', sec: cut(n && n.sec, 200), heading: cut(n && n.heading, 200), key: cut(n && n.key, 40), ...(n && n.removed ? { removed: cut(n.removed, 20000) } : {}) });
const cleanAnchor = (a) => ({ headingId: String(a.headingId || ''), quote: String(a.quote), prefix: String(a.prefix || ''), suffix: String(a.suffix || '') });
// ---- end update notes ----
const cleanAuthor = (a) => (a === 'claude' ? 'claude' : 'you');

// attachments on a message: [{path:'assets/att/<hex>.<ext>', name, size, type}], at most 10; anything else is dropped
export function cleanFiles(a) {
  if (!Array.isArray(a)) return [];
  return a.filter((f) => f && /^assets\/att\/[a-f0-9]{8,64}\.[a-z0-9]{1,10}$/.test(String(f.path))).slice(0, 10)
    .map((f) => ({ path: String(f.path), name: String(f.name || 'file').slice(0, 120), size: Math.max(0, Math.floor(+f.size || 0)), type: String(f.type || '').slice(0, 60) }));
}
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
// ctx {at, by} (from the log line) makes the op replayable; op.tid / op.mid fix the new ids.
export function apply(doc, op, ctx = {}) {
  const at = ctx.at || now();
  const fl = cleanFiles(op.files); // attachments
  const msg = (text) => { const men = cleanMentions(op.mentioned) || parseMentions(text); return { id: op.mid || id(), author: cleanAuthor(op.author), text: fl.length && !String(text ?? '').trim() ? '' : needText(text), at, ...(fl.length ? { files: fl } : {}), ...(ctx.by ? { by: ctx.by } : {}), ...(men.length ? { mentioned: men } : {}), ...tagInfo(op) }; };
  switch (op && op.op) {
    case 'add': {
      const a = op.anchor || {};
      // newcomment: a general comment (the "New Comment" button) has no anchor at all: no quote, no heading.
      // It lives in "Top of the report" and is never re-anchored or detached.
      if (!a.general && !a.quote) throw new Error('anchor.quote is required');
      const anchor = a.general ? { headingId: '', quote: '', prefix: '', suffix: '', general: 1 } : {
        headingId: String(a.headingId || ''),
        quote: String(a.quote),
        prefix: String(a.prefix || ''),
        suffix: String(a.suffix || ''),
        ...(a.block ? { block: String(a.block).slice(0, 80) } : {}),
        ...(a.item ? { item: String(a.item).slice(0, 80) } : {}),
        ...(a.inner ? { inner: 1 } : {}),
      };
      if (op.tid && doc.threads.some((x) => x.id === op.tid)) throw new Error(`thread ${op.tid} exists`);
      const t = { id: op.tid || id(), anchor, status: 'open', messages: [msg(op.text)] };
      doc.threads.push(t);
      return doc;
    }
    case 'reply':
      thread(doc, op.threadId).messages.push(msg(op.text));
      return doc;
    case 'edit': {
      const m = message(thread(doc, op.threadId), op.messageId);
      m.text = needText(op.text);
      m.edited = at;
      return doc;
    }
    case 'delete': {
      // Soft delete: nothing is removed from the file. `comments.mjs purge` removes for real.
      const t = thread(doc, op.threadId);
      const live = t.messages.filter((m) => !m.deleted);
      if (op.messageId && live.length > 1) {
        const m = message(t, op.messageId);
        m.deleted = at;
      } else {
        if (t.status !== 'deleted') t.prevStatus = t.status;
        t.status = 'deleted';
        t.deleted = at;
      }
      return doc;
    }
    case 'restore': {
      const t = thread(doc, op.threadId);
      if (op.messageId) delete message(t, op.messageId).deleted;
      else if (t.status === 'deleted') { t.status = t.prevStatus || 'open'; delete t.deleted; }
      return doc;
    }
    case 'agent': {
      // backfill: name the session of an old Claude reply once (inferred from the delivery record / hub log)
      const m = message(thread(doc, op.threadId), op.messageId), g = op.agent || {};
      if (m.author !== 'claude') throw new Error('only Claude replies have an agent session');
      if (!(m.agent && m.agent.name) && g.name) m.agent = { kind: 'agent', name: cut(g.name, 120), ...(g.inferred ? { inferred: true, from: cut(g.from, 40) } : {}), ...sidOf(g) };
      // id backfill: add ONLY the session id to a reply that names a session but has no id (name and text untouched)
      else if (m.agent && m.agent.name && !m.agent.sessionId && g.sessionId && (!g.name || g.name === m.agent.name)) m.agent = { ...m.agent, sessionId: cut(g.sessionId, 80) };
      return doc;
    }
    case 'target-id': {
      // id backfill for a person's @claude / @<session> tag: add ONLY target.sessionId (text and name untouched)
      const m = message(thread(doc, op.threadId), op.messageId);
      if (!m.target || !m.target.name) throw new Error('this message has no tagged agent session');
      if (!m.target.sessionId && op.sessionId && (!op.name || op.name === m.target.name)) m.target = { ...m.target, sessionId: cut(op.sessionId, 80) };
      return doc;
    }
    case 'reanchor': {
      // the report was edited: point the thread at its new text (origQuote keeps what the reader first commented on)
      const t = thread(doc, op.threadId), a = op.anchor || {};
      if (!a.quote) throw new Error('anchor.quote is required');
      if (!t.origQuote && t.anchor.quote !== a.quote) t.origQuote = t.anchor.quote;
      t.anchor = { headingId: String(a.headingId || ''), quote: String(a.quote), prefix: String(a.prefix || ''), suffix: String(a.suffix || ''), ...(a.block ? { block: String(a.block).slice(0, 80) } : {}), ...(a.item ? { item: String(a.item).slice(0, 80) } : {}), ...(a.inner ? { inner: 1 } : {}) };
      delete t.detached; delete t.detachWhy;
      return doc;
    }
    case 'detach': // its text is gone from the report; the thread stays (and counts) until re-attached or resolved
      { const t = thread(doc, op.threadId); if (!t.detached) t.detached = at; if (op.why) t.detachWhy = String(op.why).replace(/\s+/g, ' ').trim().slice(0, 300); }
      return doc;
    // ---- update notes ----
    case 'note': {
      // {text, note:{type, sec, heading, key, removed?}, agent:{name, sessionId}} + anchor (a new note thread) or
      // threadId (one more line in the open note thread of the same heading)
      const m = { id: op.mid || id(), author: 'claude', text: needText(op.text), at, ...(ctx.by ? { by: ctx.by } : {}), ...tagInfo({ author: 'claude', agent: op.agent }), note: cleanNote(op.note) };
      if (op.threadId) {
        const t = thread(doc, op.threadId);
        if (!isNote(t)) throw new Error(`thread ${op.threadId} is not an update note`);
        t.messages.push(m);
        return doc;
      }
      const a = op.anchor || {};
      if (!a.quote) throw new Error('anchor.quote is required');
      if (op.tid && doc.threads.some((x) => x.id === op.tid)) throw new Error(`thread ${op.tid} exists`);
      doc.threads.push({ id: op.tid || id(), kind: 'update', anchor: cleanAnchor(a), status: 'open', messages: [m] });
      return doc;
    }
    case 'resolve-notes': // "Resolve all updates": every open update note, in one op
      for (const t of doc.threads) if (isNote(t) && t.status === 'open') t.status = 'resolved';
      return doc;
    case 'reopen-notes': { // its Undo: exactly the notes that were resolved
      const ids = new Set(Array.isArray(op.ids) ? op.ids.map(String) : []);
      for (const t of doc.threads) if (isNote(t) && t.status === 'resolved' && ids.has(t.id)) t.status = 'open';
      return doc;
    }
    // ---- end update notes ----
    case 'resolve-many': { // "Resolve all" for the current filter: exactly these open threads, in one op
      const ids = new Set(Array.isArray(op.ids) ? op.ids.map(String) : []);
      if (!ids.size) throw new Error('ids are required');
      for (const t of doc.threads) if (t.status === 'open' && ids.has(t.id)) t.status = 'resolved';
      return doc;
    }
    case 'reopen-many': { // its Undo: exactly these resolved threads
      const ids = new Set(Array.isArray(op.ids) ? op.ids.map(String) : []);
      for (const t of doc.threads) if (t.status === 'resolved' && ids.has(t.id)) t.status = 'open';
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

export function purgeDoc(doc) {
  doc.threads = doc.threads.filter((t) => t.status !== 'deleted');
  for (const t of doc.threads) t.messages = t.messages.filter((m) => !m.deleted);
  return doc;
}
