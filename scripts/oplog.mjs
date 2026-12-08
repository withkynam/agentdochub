// Op logs shared by every store (hub, comments, highlights, checklist/decisions).
// Each logged line: {at, oid, by:{name,email}, op, ...extra}. `oid` makes a line unique, so two clones whose
// logs were merged with git's union driver replay to the same document (see team.mjs rebuild).
// Old lines (no oid) still replay: their key is a hash of the raw line.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { parseLog, replayText } from './oplog-core.mjs';
export { parseLog, replayText };

const ids = new Map();
// Author of local changes: git config user.name/user.email of the store (falls back to $USER).
export function identity(dir) {
  const key = path.resolve(dir || '.');
  if (ids.has(key)) return ids.get(key);
  let cwd = key;
  while (cwd && !fs.existsSync(cwd)) cwd = path.dirname(cwd);
  const get = (k) => { try { return execFileSync('git', ['config', k], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return ''; } };
  const name = process.env.REPORT_GIT_NAME || get('user.name') || process.env.USER || 'you';
  const email = process.env.REPORT_GIT_EMAIL || get('user.email') || '';
  const by = { name, email };
  ids.set(key, by);
  return by;
}
export const resetIdentityCache = () => ids.clear();
// Stable id of this computer: git config hub.machine (store) > $REPORT_MACHINE_ID > ~/.config/report-hub/machine.json
export function machineId(dir) {
  let id = '';
  try { id = execFileSync('git', ['config', '--get', 'hub.machine'], { cwd: dir || '.', encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch {}
  id ||= process.env.REPORT_MACHINE_ID || '';
  if (!id) {
    const f = path.join(os.homedir(), '.config', 'report-hub', 'machine.json');
    try { id = JSON.parse(fs.readFileSync(f, 'utf8')).id; } catch {}
    if (!id) { id = crypto.randomBytes(4).toString('hex'); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify({ id, host: os.hostname() }) + '\n'); }
  }
  return id.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40);
}
export const initials = (name) => String(name || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';

// One stamp per change: when, unique op id, who.
// `at` is strictly increasing within a process: two ops in the same millisecond get +1 ms, so the log's time order
// (parseLog sorts by at, ties by oid for lines from different clones) always equals the order the ops were applied.
let lastAt = 0;
export function stamp(dir) {
  let t = Date.now();
  if (t <= lastAt) t = lastAt + 1;
  lastAt = t;
  return { at: new Date(t).toISOString(), oid: crypto.randomBytes(6).toString('hex'), by: identity(dir) };
}

export function readLog(file) { let raw = ''; try { raw = fs.readFileSync(file, 'utf8'); } catch {} return parseLog(raw); }
export function replay(file, empty, step) { let raw = ''; try { raw = fs.readFileSync(file, 'utf8'); } catch {} return replayText(raw, empty, step); }

export function writeJson(file, doc) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(doc, null, 2) + '\n');
  fs.renameSync(tmp, file);
}
