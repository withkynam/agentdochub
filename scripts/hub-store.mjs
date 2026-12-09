// Report hub: one shared store for every report, outside git.
//   <dir>/hub.json            {folders:[{id,name,parent?,archived?,deleted?}], reports:[{id,title,folder,pinned?,archived?,deleted?,after?}],
//                             top:[keys], order:{<folderId>:[keys]}}  keys "f:<id>" / "r:<id>" = children order per level
//   Folders nest (parent = folder id, max 5 deep). Deleting a folder lifts its children up one level; restoring it
//   brings them back (they keep their parent link). Archive keeps the path.
//   <dir>/hub.log.jsonl       append-only history of every SHARED hub op (tabs, folders, names, icons, order)
//   <dir>/hub.local.log.jsonl personal ops (pin/unpin/pinned order, opened, handled); never synced in a team store
//   hub.json is the materialized view (shared + personal); team.mjs rebuilds it from both logs after a pull.
//   <dir>/reports/<id>/       report.md, report.html, comments.json, comments.log.jsonl, meta.json
// Every change is one op, applied under a file lock, logged before the write. Archive/delete are soft.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

import { config } from './config.mjs';
import { stamp, replay, machineId } from './oplog.mjs';
// my GitHub login when known (people cache), else the email's local part
function personLogin(dir) {
  try { const c = JSON.parse(fs.readFileSync(path.join(dir, '.git', 'hub-people.json'), 'utf8')); if (c.meLogin) return c.meLogin; } catch {}
  const e = String(stamp(dir).by.email || ''); return e.split('@')[0].toLowerCase().replace(/[^a-z0-9_-]/g, '') || null;
}
import { newId, topKeys, childKeys, pathName, parentOf, homeOf, applyHub, isPersonal, sharedHubStep, purgeFolders } from './hub-core.mjs';
export { newId, topKeys, childKeys, pathName, parentOf, homeOf, applyHub, isPersonal };
export function hubDir() {
  return config.storeDir;
}
export const paths = (dir = hubDir()) => ({
  dir,
  hub: path.join(dir, 'hub.json'),
  log: path.join(dir, 'hub.log.jsonl'),
  localLog: path.join(dir, 'hub.local.log.jsonl'),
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
    return { folders: h.folders || [], reports: h.reports || [], top: h.top || [], order: h.order || {} };
  } catch {
    return { folders: [], reports: [], top: [], order: {} };
  }
}
function saveHub(dir, hub) {
  const p = paths(dir).hub, tmp = `${p}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(hub, null, 2) + '\n');
  fs.renameSync(tmp, p);
}

// Apply one op to the hub on disk: lock, apply, log, write.
export function hubOp(op, dir = hubDir()) {
  const p = paths(dir);
  fs.mkdirSync(dir, { recursive: true });
  return withLock(p.lock, () => {
    const st = stamp(dir);
    if (op && (op.op === 'add' || op.op === 'owner') && op.owner && !op.ownerMachine && fs.existsSync(path.join(dir, '.git'))) op = { ...op, ownerMachine: machineId(dir), ownerPerson: { login: personLogin(dir), name: st.by.name, email: st.by.email } };
    const before = loadHub(dir);
    const had = new Set(before.folders.map((f) => f.id));
    const wasPinned = op && op.op === 'move' && !op.pinned && before.reports.some((r) => r.id === op.id && r.pinned);
    const h = applyHub(before, op);
    const fid = h.folders.filter((f) => !had.has(f.id)).map((f) => f.id);
    if (fid.length) op = { ...op, _fid: fid };
    if (['opened', 'handled'].includes(op.op)) op = { ...op, _at: st.at };
    fs.appendFileSync(isPersonal(op) ? p.localLog : p.log, JSON.stringify({ ...st, op }) + '\n');
    // moving a pinned tab out unpins it: keep that personal too, so a rebuild agrees
    if (wasPinned) fs.appendFileSync(p.localLog, JSON.stringify({ ...stamp(dir), op: { op: 'unpin', id: op.id } }) + '\n');
    saveHub(dir, h);
    return h;
  });
}

// Rebuild hub.json: shared log (personal op types in it are ignored: they predate the split), then the
// personal log on top. Ops that no longer apply (e.g. a tab another teammate deleted) are skipped.
const PERSONAL_KEYS = ['pinned', 'opened', 'handled', 'myAgent', 'myFork'];
export function replayHub(dir = hubDir()) {
  const p = paths(dir);
  const empty = () => ({ folders: [], reports: [], top: [], order: {} });
  const shared = replay(p.log, empty, sharedHubStep).doc;
  for (const r of shared.reports) for (const k of PERSONAL_KEYS) delete r[k];
  return replay(p.localLog, () => shared, (h, e) => applyHub(h, e.op)).doc;
}
export function rebuildHub(dir = hubDir()) {
  const p = paths(dir);
  return withLock(p.lock, () => { const h = replayHub(dir); saveHub(dir, h); return h; });
}

// CLI only: remove deleted reports/folders from hub.json (their files stay on disk under reports/).
export function purgeHub(dir = hubDir()) {
  const p = paths(dir);
  return withLock(p.lock, () => {
    const h = loadHub(dir);
    const n = h.reports.filter((r) => r.deleted).length;
    h.reports = h.reports.filter((r) => !r.deleted);
    purgeFolders(h);
    fs.appendFileSync(p.log, JSON.stringify({ ...stamp(dir), op: { op: 'purge' }, removed: n }) + '\n');
    saveHub(dir, h);
    return n;
  });
}
