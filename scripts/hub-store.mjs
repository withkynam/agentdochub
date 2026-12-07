// Report hub: one shared store for every report, outside git.
//   <dir>/hub.json            {folders:[{id,name,archived?,deleted?}], reports:[{id,title,folder,pinned?,archived?,deleted?,after?}]}
//   <dir>/hub.log.jsonl       append-only history of every hub op
//   <dir>/reports/<id>/       report.md, report.html, comments.json, comments.log.jsonl, meta.json
// Every change is one op, applied under a file lock, logged before the write. Archive/delete are soft.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

import { config } from './config.mjs';
export function hubDir() {
  return config.storeDir;
}
export const paths = (dir = hubDir()) => ({
  dir,
  hub: path.join(dir, 'hub.json'),
  log: path.join(dir, 'hub.log.jsonl'),
  lock: path.join(dir, 'hub.lock'),
  report: (id) => path.join(dir, 'reports', id),
});

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// Cross-process lock (O_EXCL lock file). Stale locks (>15 s) are taken over.
export function withLock(lockFile, fn) {
  fs.mkdirSync(path.dirname(lockFile), { recursive: true });
  const start = Date.now();
  for (;;) {
    try {
      const fd = fs.openSync(lockFile, 'wx');
      fs.writeSync(fd, String(process.pid));
      fs.closeSync(fd);
      break;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      try { if (Date.now() - fs.statSync(lockFile).mtimeMs > 15000) fs.rmSync(lockFile, { force: true }); } catch {}
      if (Date.now() - start > 20000) throw new Error(`lock busy: ${lockFile}`);
      sleep(15 + Math.random() * 30);
    }
  }
  try { return fn(); } finally { fs.rmSync(lockFile, { force: true }); }
}

export function loadHub(dir = hubDir()) {
  try {
    const h = JSON.parse(fs.readFileSync(paths(dir).hub, 'utf8'));
    return { folders: h.folders || [], reports: h.reports || [] };
  } catch {
    return { folders: [], reports: [] };
  }
}
function saveHub(dir, hub) {
  const p = paths(dir).hub, tmp = `${p}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(hub, null, 2) + '\n');
  fs.renameSync(tmp, p);
}

export const newId = (title) =>
  `${String(title || 'report').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32) || 'report'}-${crypto.randomBytes(2).toString('hex')}`;

const findR = (h, id) => { const r = h.reports.find((x) => x.id === id); if (!r) throw new Error(`no report ${id}`); return r; };
const findF = (h, id) => {
  const f = h.folders.find((x) => x.id === id || (x.name === id && !x.deleted));
  if (!f) throw new Error(`no folder ${id}`);
  return f;
};
// Folder by name; created when missing (returns its id). null/'' = no folder.
function folderId(h, name, create) {
  if (!name) return null;
  const f = h.folders.find((x) => (x.id === name || x.name === name) && !x.deleted);
  if (f) return f.id;
  if (!create) throw new Error(`no folder ${name}`);
  const nf = { id: newId(name), name: String(name) };
  h.folders.push(nf);
  return nf.id;
}
function placeAfter(h, r, afterId) {
  h.reports = h.reports.filter((x) => x !== r);
  const i = afterId ? h.reports.findIndex((x) => x.id === afterId) : -1;
  h.reports.splice(i >= 0 ? i + 1 : h.reports.length, 0, r);
}

// Pure: apply one op to a hub object.
export function applyHub(h, op) {
  switch (op && op.op) {
    case 'add': {
      if (h.reports.some((x) => x.id === op.id)) throw new Error(`report ${op.id} exists`);
      const r = { id: op.id, title: String(op.title || op.id), folder: folderId(h, op.folder, true) };
      if (op.icon) r.icon = String(op.icon).slice(0, 8);
      if (op.after) { const src = findR(h, op.after); r.after = src.id; if (!op.folder) r.folder = src.folder; }
      placeAfter(h, r, op.after);
      return h;
    }
    case 'rename': findR(h, op.id).title = String(op.title); return h;
    case 'icon': { const r = findR(h, op.id); if (op.icon) r.icon = String(op.icon).slice(0, 8); else delete r.icon; return h; }
    case 'move': {
      const r = findR(h, op.id);
      r.folder = op.folder === null || op.folder === '' ? null : folderId(h, op.folder, true);
      if (op.before) {
        h.reports = h.reports.filter((x) => x !== r);
        const i = h.reports.findIndex((x) => x.id === op.before);
        h.reports.splice(i >= 0 ? i : h.reports.length, 0, r);
      } else placeAfter(h, r, null);
      return h;
    }
    case 'pin': findR(h, op.id).pinned = true; return h;
    case 'unpin': delete findR(h, op.id).pinned; return h;
    case 'archive': findR(h, op.id).archived = true; return h;
    case 'unarchive': delete findR(h, op.id).archived; return h;
    case 'delete': findR(h, op.id).deleted = true; return h;
    case 'restore': { const r = findR(h, op.id); delete r.deleted; delete r.archived; return h; }
    case 'folder-add': folderId(h, op.name, true); return h;
    case 'folder-rename': findF(h, op.id).name = String(op.name); return h;
    case 'folder-archive': findF(h, op.id).archived = true; return h;
    case 'folder-unarchive': delete findF(h, op.id).archived; return h;
    case 'folder-delete': findF(h, op.id).deleted = true; return h;
    default: throw new Error(`unknown hub op ${op && op.op}`);
  }
}

// Apply one op to the hub on disk: lock, apply, log, write.
export function hubOp(op, dir = hubDir()) {
  const p = paths(dir);
  fs.mkdirSync(dir, { recursive: true });
  return withLock(p.lock, () => {
    const h = applyHub(loadHub(dir), op);
    fs.appendFileSync(p.log, JSON.stringify({ at: new Date().toISOString(), pid: process.pid, op }) + '\n');
    saveHub(dir, h);
    return h;
  });
}

// CLI only: remove deleted reports/folders from hub.json (their files stay on disk under reports/).
export function purgeHub(dir = hubDir()) {
  const p = paths(dir);
  return withLock(p.lock, () => {
    const h = loadHub(dir);
    const n = h.reports.filter((r) => r.deleted).length;
    h.reports = h.reports.filter((r) => !r.deleted);
    h.folders = h.folders.filter((f) => !f.deleted);
    fs.appendFileSync(p.log, JSON.stringify({ at: new Date().toISOString(), op: { op: 'purge' }, removed: n }) + '\n');
    saveHub(dir, h);
    return n;
  });
}
