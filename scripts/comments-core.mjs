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
function tagInfo(op) {
  if (op.author === 'claude' && op.agent && typeof op.agent === 'object') return { agent: { kind: 'agent', name: cut(op.agent.name, 120), person: cut(op.agent.person, 60), personName: cut(op.agent.personName, 120), machine: cut(op.agent.machine, 40) } };
  if (op.author !== 'claude' && typeof op.agent === 'string' && op.agent) return { target: { name: cut(op.agent, 120), ...(op.person ? { person: cut(op.person, 60) } : {}) } };
  if (op.author !== 'claude' && op.target && op.target.name) return { target: { name: cut(op.target.name, 120), ...(op.target.person ? { person: cut(op.target.person, 60) } : {}) } };
  return {};
}
const cleanMentions = (a) => (Array.isArray(a) ? [...new Set(a.map((x) => String(x).toLowerCase().replace(/[^a-z0-9_-]/g, '')).filter(Boolean))].slice(0, 20) : null);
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
// ctx {at, by} (from the log line) makes the op replayable; op.tid / op.mid fix the new ids.
export function apply(doc, op, ctx = {}) {
  const at = ctx.at || now();
  const msg = (text) => { const men = cleanMentions(op.mentioned) || parseMentions(text); return { id: op.mid || id(), author: cleanAuthor(op.author), text: needText(text), at, ...(ctx.by ? { by: ctx.by } : {}), ...(men.length ? { mentioned: men } : {}), ...tagInfo(op) }; };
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
    case 'reanchor': {
      // the report was edited: point the thread at its new text (origQuote keeps what the reader first commented on)
      const t = thread(doc, op.threadId), a = op.anchor || {};
      if (!a.quote) throw new Error('anchor.quote is required');
      if (!t.origQuote && t.anchor.quote !== a.quote) t.origQuote = t.anchor.quote;
      t.anchor = { headingId: String(a.headingId || ''), quote: String(a.quote), prefix: String(a.prefix || ''), suffix: String(a.suffix || ''), ...(a.block ? { block: String(a.block).slice(0, 80) } : {}), ...(a.item ? { item: String(a.item).slice(0, 80) } : {}), ...(a.inner ? { inner: 1 } : {}) };
      delete t.detached;
      return doc;
    }
    case 'detach': // its text is gone from the report; the thread stays (and counts) until re-attached or resolved
      thread(doc, op.threadId).detached = at;
      return doc;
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
