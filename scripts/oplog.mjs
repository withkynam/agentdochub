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
import { config } from './config.mjs';
export { parseLog, replayText };

const ids = new Map(), gitVals = new Map();
// Author of local changes: git config user.name/user.email of the store (falls back to $USER).
export function identity(dir) {
  const key = path.resolve(dir || '.');
  // Which store is this (dir may be a report folder inside it)? Walk up: a .git first = a team store (a repo: its own
  // config). The configured store folder or a hub.json / hub.log.jsonl first = a LOCAL store, which is no repo: git
  // must never walk further up into a parent folder's repo (someone else's identity). There the name + GitHub login
  // come from the gh identity (people cache, written by people.mjs) and the email from the GLOBAL git config (older
  // comments stay mine), else the noreply address.
  const store = storeOf(key);
  const peopleFile = store.git ? null : path.join(store.root, '.hub-people.json');
  const mt = peopleFile ? (() => { try { return fs.statSync(peopleFile).mtimeMs; } catch { return 0; } })() : 0;
  const hit = ids.get(key);
  if (hit && hit.mt === mt) return hit.by;
  let cwd = key;
  while (cwd && !fs.existsSync(cwd)) cwd = path.dirname(cwd);
  // git is asked once per STORE, not once per report folder: every folder of one store has the same git user, and
  // two `git config` processes on the first comment of each report made that save slow (about 190 ms measured)
  const get = (k) => {
    const gk = `${store.git ? store.root : '~global'}\n${k}\n${process.env.GIT_CONFIG_GLOBAL || ''}`;
    if (!gitVals.has(gk)) { let v = ''; try { v = execFileSync('git', store.git ? ['config', k] : ['config', '--global', k], { cwd: store.git ? cwd : os.homedir(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch {} gitVals.set(gk, v); }
    return gitVals.get(gk);
  };
  let gh = null;
  if (peopleFile && mt) { try { const c = JSON.parse(fs.readFileSync(peopleFile, 'utf8')); if (c.me && c.me.login) gh = c.me; } catch {} }
  const name = process.env.REPORT_GIT_NAME || (gh && gh.name) || get('user.name') || process.env.USER || 'you';
  const email = process.env.REPORT_GIT_EMAIL || get('user.email') || (gh ? `${gh.login}@users.noreply.github.com` : '');
  const by = { name, email, ...(gh ? { gh: gh.login } : {}) };
  ids.set(key, { by, mt }); // re-read when the people cache changes (gh identity arrives)
  return by;
}
export const resetIdentityCache = () => { ids.clear(); gitVals.clear(); };
// { root, git }: the nearest folder (dir or above) that is a repo (.git) or a store (configured store folder,
// hub.json, hub.log.jsonl). Neither found: the folder itself, no git.
function storeOf(key) {
  let conf = '';
  try { conf = path.resolve(config.storeDir); } catch {}
  for (let d = key; ; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, '.git'))) return { root: d, git: true };
    if (d === conf || fs.existsSync(path.join(d, 'hub.json')) || fs.existsSync(path.join(d, 'hub.log.jsonl'))) return { root: d, git: false };
    if (path.dirname(d) === d) return { root: key, git: false };
  }
}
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
