// Pure hub logic (no Node APIs): hub-store.mjs and the static Pages shell both use it.
import { rid } from './oplog-core.mjs';
export const newId = (title) =>
  `${String(title || 'report').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32) || 'report'}-${rid(2)}`;

const findR = (h, id) => { const r = h.reports.find((x) => x.id === id); if (!r) throw new Error(`no report ${id}`); return r; };
const findF = (h, id) => {
  const f = h.folders.find((x) => x.id === id || (x.name === id && !x.deleted));
  if (!f) throw new Error(`no folder ${id}`);
  return f;
};
// ---------- folder tree ----------
// A folder has parent (a folder id; absent = top level). Folders nest at most MAX_DEPTH deep.
// A deleted folder lifts its children up one level (they keep their parent link, so restoring it brings them back).
export const MAX_DEPTH = 5;
const fById = (h, id) => h.folders.find((x) => x.id === id);
// Effective parent of a folder: its nearest non-deleted ancestor (null = top level).
export function parentOf(h, f) {
  const seen = new Set([f.id]);
  let p = f.parent || null;
  while (p) {
    const pf = fById(h, p);
    if (!pf || seen.has(p)) return null;
    if (!pf.deleted) return p;
    seen.add(p); p = pf.parent || null;
  }
  return null;
}
// Effective folder of a report (null = loose at the top level).
export function homeOf(h, r) {
  const f = r && r.folder ? fById(h, r.folder) : null;
  if (!f) return null;
  return f.deleted ? parentOf(h, f) : f.id;
}
// Live folders from the top down to fid (inclusive).
export function pathOf(h, fid) {
  const out = [], seen = new Set();
  let f = fid ? fById(h, fid) : null;
  while (f && !seen.has(f.id)) { seen.add(f.id); if (!f.deleted) out.unshift(f); const p = parentOf(h, f); f = p ? fById(h, p) : null; }
  return out;
}
export const depthOf = (h, fid) => (fid ? pathOf(h, fid).length : 0);
export const pathName = (h, fid) => pathOf(h, fid).map((f) => f.name).join('/');
// Levels a folder occupies (itself + deepest live subfolder chain).
function heightOf(h, f, d = 0) {
  if (d > 50) return 1;
  let m = 0;
  for (const c of h.folders) if (!c.deleted && c.id !== f.id && parentOf(h, c) === f.id) m = Math.max(m, heightOf(h, c, d + 1));
  return 1 + m;
}
// Folder by id, name or "A/B/C" path; created (with missing levels) when create is set. null/'' = no folder.
// strict: names resolve only under base (folder-add); otherwise an exact name anywhere wins (add/move --folder Work).
function folderId(h, name, create, base = null, strict = false) {
  if (name == null || name === '') return base;
  const byId = h.folders.find((x) => x.id === name && !x.deleted);
  if (byId) return byId.id;
  if (!strict) { const f = h.folders.find((x) => x.name === name && !x.deleted); if (f) return f.id; }
  const parts = String(name).split('/').map((p) => p.trim()).filter(Boolean);
  if (!parts.length) return base;
  let cur = base, i = 0;
  for (; i < parts.length; i++) {
    const f = h.folders.find((x) => !x.deleted && x.name === parts[i] && parentOf(h, x) === cur);
    if (!f) break;
    cur = f.id;
  }
  if (i === parts.length) return cur;
  if (!create) throw new Error(`no folder ${name}`);
  if (depthOf(h, cur) + parts.length - i > MAX_DEPTH) throw new Error(`folders nest at most ${MAX_DEPTH} deep`);
  for (; i < parts.length; i++) {
    const nf = { id: (h.__fid && h.__fid.shift()) || newId(parts[i]), name: parts[i] };
    if (cur) nf.parent = cur;
    h.folders.push(nf);
    cur = nf.id;
  }
  return cur;
}
function placeAfter(h, r, afterId) {
  h.reports = h.reports.filter((x) => x !== r);
  const i = afterId ? h.reports.findIndex((x) => x.id === afterId) : -1;
  h.reports.splice(i >= 0 ? i + 1 : h.reports.length, 0, r);
}

// Children of a folder (pid null = top level) = subfolders and tabs in one order, as keys "f:<id>" / "r:<id>".
// Saved in hub.top (top level) and hub.order[pid]; items missing from it follow (folders first, then tabs) so
// nothing is ever dropped. A deleted folder's children show in its place (one level up).
const savedOrder = (h, pid) => (pid ? (h.order && h.order[pid]) || [] : h.top || []);
export function childKeys(h, pid = null) {
  const ok = (k) => {
    if (k.startsWith('f:')) { const f = fById(h, k.slice(2)); return !!f && !f.deleted && parentOf(h, f) === pid; }
    const r = h.reports.find((x) => x.id === k.slice(2));
    return !!r && !r.deleted && homeOf(h, r) === pid;
  };
  const out = [];
  const push = (k) => { if (ok(k) && !out.includes(k)) out.push(k); };
  const walk = (list, d) => {
    for (const k of list) {
      const f = k.startsWith('f:') ? fById(h, k.slice(2)) : null;
      if (f && f.deleted && d < 8) {
        walk(savedOrder(h, f.id), d + 1);
        for (const c of h.folders) if (c.parent === f.id) walk([`f:${c.id}`], d + 1);
        for (const r of h.reports) if (r.folder === f.id) push(`r:${r.id}`);
        continue;
      }
      push(k);
    }
  };
  walk(savedOrder(h, pid), 0);
  for (const f of h.folders) push(`f:${f.id}`);
  for (const r of h.reports) push(`r:${r.id}`);
  return out;
}
export const topKeys = (h) => childKeys(h, null);
const keyOf = (b) => (b == null || b === '' ? null : /^[fr]:/.test(b) ? b : `r:${b}`);
function setOrder(h, pid, list) {
  if (!pid) h.top = list;
  else (h.order ||= {})[pid] = list;
}
function placeIn(h, pid, key, before) {
  const t = childKeys(h, pid).filter((k) => k !== key);
  const i = before ? t.indexOf(keyOf(before)) : -1;
  t.splice(i >= 0 ? i : t.length, 0, key);
  setOrder(h, pid, t);
}
// Where a key lives now (its effective parent).
function parentOfKey(h, k) {
  if (!k) return undefined;
  if (k.startsWith('f:')) { const f = fById(h, k.slice(2)); return f ? parentOf(h, f) : undefined; }
  const r = h.reports.find((x) => x.id === k.slice(2));
  return r ? homeOf(h, r) : undefined;
}
// Drop deleted folders for good (purge): their children move to the deleted folder's effective parent first.
export function purgeFolders(h) {
  for (const f of h.folders) if (!f.deleted) { const p = parentOf(h, f); if (p) f.parent = p; else delete f.parent; }
  for (const r of h.reports) if (r.folder) r.folder = homeOf(h, r);
  const gone = new Set(h.folders.filter((f) => f.deleted).map((f) => f.id));
  h.folders = h.folders.filter((f) => !f.deleted);
  if (h.order) for (const id of Object.keys(h.order)) if (gone.has(id)) delete h.order[id];
  return h;
}

// Where the agent session runs (team): machine id + the person whose session it is (synced with the hub log).
function ownerWhere(r, op) {
  if (op.ownerMachine) r.ownerMachine = String(op.ownerMachine).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40);
  if (op.ownerPerson && typeof op.ownerPerson === 'object') r.ownerPerson = { login: String(op.ownerPerson.login || '').slice(0, 60), name: String(op.ownerPerson.name || '').slice(0, 120), email: String(op.ownerPerson.email || '').slice(0, 200) };
}
// Personal ops: kept out of the shared log (each teammate has their own pins / opened / handled).
// my-agent = this person's own pick of the agent session for a report (personal: never synced to teammates)
export const isPersonal = (op) => !!op && (['pin', 'unpin', 'opened', 'handled', 'unhandled', 'my-agent', 'my-fork'].includes(op.op) || (op.op === 'move' && !!op.pinned));

// Pure: apply one op to a hub object. op._fid = ids for folders the op creates (replayable).
export function applyHub(h, op) {
  h.__fid = Array.isArray(op && op._fid) ? [...op._fid] : null;
  try { return applyHubInner(h, op); } finally { delete h.__fid; }
}
function applyHubInner(h, op) {
  switch (op && op.op) {
    case 'add': {
      if (h.reports.some((x) => x.id === op.id)) throw new Error(`report ${op.id} exists`);
      const r = { id: op.id, title: String(op.title || op.id), folder: folderId(h, op.folder, true) };
      if (op.icon) r.icon = String(op.icon).slice(0, 8);
      if (op.owner) r.owner = String(op.owner).slice(0, 120);
      ownerWhere(r, op);
      if (op.after) { const src = findR(h, op.after); r.after = src.id; if (!op.folder) r.folder = src.folder; }
      placeAfter(h, r, op.after);
      if (op.after) {
        const pid = homeOf(h, r), t = childKeys(h, pid).filter((k) => k !== `r:${r.id}`), i = t.indexOf(`r:${op.after}`);
        if (i >= 0) { t.splice(i + 1, 0, `r:${r.id}`); setOrder(h, pid, t); }
      }
      return h;
    }
    case 'rename': findR(h, op.id).title = String(op.title); return h;
    case 'owner': {
      const r = findR(h, op.id);
      // a rename of the same session (same ownerSessionId) only updates the name; where/who stays
      // (also used once to record the session id of an owner set by name only)
      if (op.rename && op.ownerSessionId && op.owner && (!r.ownerSessionId || r.ownerSessionId === op.ownerSessionId)) { r.owner = String(op.owner).slice(0, 120); r.ownerSessionId = String(op.ownerSessionId).slice(0, 80); return h; }
      delete r.ownerMachine; delete r.ownerPerson; delete r.ownerSessionId;
      if (op.owner) { r.owner = String(op.owner).slice(0, 120); if (op.ownerSessionId) r.ownerSessionId = String(op.ownerSessionId).slice(0, 80); ownerWhere(r, op); } else delete r.owner;
      return h;
    }
    case 'my-agent': {
      const r = findR(h, op.id);
      if (op.name) r.myAgent = { name: String(op.name).slice(0, 120), ...(op.sessionId ? { sessionId: String(op.sessionId).slice(0, 80) } : {}) }; else delete r.myAgent;
      return h;
    }
    // my-fork = this person's "Keep <agent>'s chat clean" switch for a report (personal): hub work runs in a background
    // subagent of the agent session (mode 'subagent', the default) or in a fork of it (mode 'fork'). Off = straight in.
    case 'my-fork': { const r = findR(h, op.id); if (op.on) r.myFork = op.mode === 'fork' || op.mode === 'background' ? op.mode : 'subagent'; else delete r.myFork; return h; }
    case 'icon': { const r = findR(h, op.id); if (op.icon) r.icon = String(op.icon).slice(0, 8); else delete r.icon; return h; }
    case 'folder-icon': { const f = findF(h, op.id); if (op.icon) f.icon = String(op.icon).slice(0, 8); else delete f.icon; return h; }
    case 'move': {
      const r = findR(h, op.id);
      if (op.pinned) { // reorder inside the Pinned section (folder kept); before = a pinned report id or null
        r.pinned = true;
        h.reports = h.reports.filter((x) => x !== r);
        const pi = op.before ? h.reports.findIndex((x) => x.id === keyOf(op.before).slice(2)) : -1;
        h.reports.splice(pi >= 0 ? pi : h.reports.length, 0, r);
        return h;
      }
      const to = op.folder === null || op.folder === '' || op.folder === undefined ? null : folderId(h, op.folder, true);
      delete r.pinned;
      const key = `r:${r.id}`, from = homeOf(h, r);
      setOrder(h, from, childKeys(h, from).filter((k) => k !== key));
      r.folder = to;
      placeIn(h, homeOf(h, r), key, op.before);
      if (r.folder === null && op.before && keyOf(op.before).startsWith('f:')) return h;
      const before = op.before && keyOf(op.before).startsWith('r:') ? keyOf(op.before).slice(2) : null;
      if (before) {
        h.reports = h.reports.filter((x) => x !== r);
        const i = h.reports.findIndex((x) => x.id === before);
        h.reports.splice(i >= 0 ? i : h.reports.length, 0, r);
      } else placeAfter(h, r, null);
      return h;
    }
    // needs-you: the user opened a report / handled a [!needs-you] callout (key = calloutKey of its text)
    case 'opened': { const r = findR(h, op.id); if (!r.opened) r.opened = op._at || new Date().toISOString(); return h; }
    case 'handled': { const r = findR(h, op.id); const k = String(op.key || '').replace(/[^a-f0-9]/g, '').slice(0, 16); if (!k) throw new Error('handled needs key'); (r.handled ||= {})[k] = op._at || new Date().toISOString(); return h; }
    case 'unhandled': { const r = findR(h, op.id); if (r.handled) delete r.handled[String(op.key)]; return h; }
    case 'pin': findR(h, op.id).pinned = true; return h;
    case 'unpin': delete findR(h, op.id).pinned; return h;
    case 'archive': findR(h, op.id).archived = true; return h;
    case 'unarchive': delete findR(h, op.id).archived; return h;
    case 'delete': findR(h, op.id).deleted = true; return h;
    case 'restore': { const r = findR(h, op.id); delete r.deleted; delete r.archived; return h; }
    case 'folder-add': {
      // name may be a path "A/B/C" (missing levels are created); parent = folder id/name to create it under
      if (!String(op.name || '').trim()) throw new Error('folder-add needs a name');
      const base = op.parent ? findF(h, op.parent).id : null;
      const id = folderId(h, op.name, true, base, true);
      if (op.before) placeIn(h, parentOf(h, fById(h, id)), `f:${id}`, op.before);
      return h;
    }
    case 'folder-move': {
      // before = a sibling key ("f:<id>" / "r:<id>") or null for the end; parent = new parent folder (null = top).
      // Without parent, the folder lands at the level of `before` (or stays at its level). Cycles and depth > 5 refused.
      const f = findF(h, op.id), key = `f:${f.id}`, from = parentOf(h, f);
      let to;
      if ('parent' in op) to = op.parent ? findF(h, op.parent).id : null;
      else if (op.before && parentOfKey(h, keyOf(op.before)) !== undefined) to = parentOfKey(h, keyOf(op.before));
      else to = from;
      if (to && (to === f.id || pathOf(h, to).some((x) => x.id === f.id))) throw new Error('cannot move a folder into itself');
      if (to !== from && depthOf(h, to) + heightOf(h, f) > MAX_DEPTH) throw new Error(`folders nest at most ${MAX_DEPTH} deep`);
      if (keyOf(op.before) === key) return h;
      setOrder(h, from, childKeys(h, from).filter((k) => k !== key));
      if (to) f.parent = to; else delete f.parent;
      placeIn(h, to, key, op.before);
      if (!to) {
        const order = h.top.filter((k) => k.startsWith('f:')).map((k) => k.slice(2));
        h.folders.sort((a, b) => (order.indexOf(a.id) + 1 || 1e9) - (order.indexOf(b.id) + 1 || 1e9));
      }
      return h;
    }
    case 'folder-restore': { const f = findF(h, op.id); delete f.deleted; delete f.archived; return h; }
    case 'folder-rename': findF(h, op.id).name = String(op.name); return h;
    case 'folder-archive': findF(h, op.id).archived = true; return h;
    case 'folder-unarchive': delete findF(h, op.id).archived; return h;
    case 'folder-delete': findF(h, op.id).deleted = true; return h;
    default: throw new Error(`unknown hub op ${op && op.op}`);
  }
}


// Shared replay step (hub.log.jsonl): personal op types are ignored; a shared move never changes pins.
export function sharedHubStep(h, e) {
  if (e.op.op === 'purge') { h.reports = h.reports.filter((r) => !r.deleted); purgeFolders(h); return h; }
  if (isPersonal(e.op)) return h;
  const r = e.op.op === 'move' ? h.reports.find((x) => x.id === e.op.id) : null;
  const keep = r && r.pinned;
  applyHub(h, e.op);
  if (keep) r.pinned = true;
  return h;
}
