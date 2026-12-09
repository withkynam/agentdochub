// "Keep your report current": which reports belong to this session, how old they are, and the hook's reminder.
//   mineReports(dir, name)   reports whose Agent Session is <name>, newest update first, with their age
//   checkNudge(dir, name)    is the session's newest report stale (and not reminded lately)?
//   gateCommand(inbox, me)   the shell command the hook entries run (builtins only until something is due)
// "Last updated" = mtime of <store>/reports/<id>/report.md. `hub.mjs update <id> <file>` rewrites it; a design
// re-render only rewrites report.html, so it never hides a stale report.
// Settings (env): REPORT_NUDGE_MIN   minutes before a report counts as stale, also the gap between two
//                                    reminders for one report (default 30; 0 or "off" = no reminders)
//                 REPORT_NUDGE_MAX_H stop reminding about a report older than this many hours (default 24)
// Everything here reads local files only: no network, no child process.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { paths, loadHub } from './hub-store.mjs';
import { inboxDir, stablePath } from './agent-link.mjs';
import { machineId } from './oplog.mjs';
import { replySession, SESSIONS_DIR } from './reply-session.mjs';

const MIN = 60000;
const here = path.dirname(fileURLToPath(import.meta.url));
export const hubCli = () => stablePath(path.join(here, 'hub.mjs'));
const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();

export function nudgeMin(env = process.env) {
  const v = String(env.REPORT_NUDGE_MIN ?? '').trim().toLowerCase();
  if (v === '') return 30;
  if (v === 'off') return 0;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : 30;
}
export function nudgeMaxMs(env = process.env) {
  const n = Number(env.REPORT_NUDGE_MAX_H);
  return (Number.isFinite(n) && n > 0 ? n : 24) * 60 * MIN;
}

// "47 min", "3 h 05 min", "4 days"
export function ageText(ms) {
  const m = Math.max(0, Math.floor(ms / MIN));
  if (m < 60) return `${m} min`;
  if (m < 48 * 60) return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`;
  return `${Math.floor(m / 1440)} days`;
}

// Reports whose Agent Session is this session (live tabs only unless all), newest update first.
// Matched by session id first (ownerSessionId: a renamed session keeps its reports), then by name.
export function mineReports(dir, name, { now = Date.now(), all = false, sessionId = '' } = {}) {
  const want = norm(name);
  if (!want && !sessionId) return [];
  let machine = null;
  const out = [];
  for (const r of loadHub(dir).reports) {
    if (!(sessionId && r.ownerSessionId ? r.ownerSessionId === sessionId : want && norm(r.owner) === want)) continue;
    if (!all && (r.deleted || r.archived)) continue;
    if (r.ownerMachine) { // team store: a teammate's session can carry the same name on another machine
      if (machine === null) { try { machine = machineId(dir) || ''; } catch { machine = ''; } }
      if (machine && r.ownerMachine !== machine) continue;
    }
    let updatedMs = 0;
    try { updatedMs = fs.statSync(path.join(paths(dir).report(r.id), 'report.md')).mtimeMs; } catch { continue; }
    out.push({ id: r.id, title: r.title || r.id, folder: r.folder || null, archived: !!r.archived, deleted: !!r.deleted, updatedMs, ageMs: Math.max(0, now - updatedMs) });
  }
  return out.sort((a, b) => b.updatedMs - a.updatedMs);
}

// `hub.mjs mine`: the session name comes from the same lookup comments.mjs reply uses (reply-session.mjs).
export function mine(dir, opts = {}) {
  const who = replySession({ flag: opts.flag, env: opts.env, sessionsDir: opts.sessionsDir, pid: opts.pid, parentOf: opts.parentOf });
  return { ...who, reports: mineReports(dir, who.name, { now: opts.now, all: opts.all, sessionId: who.sessionId || '' }) };
}

// The hook's lookup: session id -> name from Claude Code's own session files (no CLI call, no process walk).
export function nameFromSessionFiles(sessionId, sessionsDir = SESSIONS_DIR) {
  if (!sessionId) return '';
  return replySession({ env: { CLAUDE_CODE_SESSION_ID: sessionId }, sessionsDir, pid: 0, parentOf: () => 0 }).name;
}

// ---------- the reminder ----------
const stateFile = (dir) => path.join(inboxDir(dir), '.nudged.json');
function readState(dir) { try { return JSON.parse(fs.readFileSync(stateFile(dir), 'utf8')) || {}; } catch { return {}; } }
export function markNudged(dir, id, now = Date.now()) {
  const s = readState(dir), keep = {};
  for (const [k, v] of Object.entries(s)) if (now - Number(v) < 7 * 24 * 60 * MIN) keep[k] = v; // forget old entries
  keep[id] = now;
  fs.mkdirSync(inboxDir(dir), { recursive: true });
  const f = stateFile(dir), tmp = `${f}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(keep) + '\n'); fs.renameSync(tmp, f);
}

// Only the session's newest report counts (its current tracker); older finished ones stay quiet.
// -> { due, target, dueAt } : due = remind now; dueAt = the earliest time a reminder can be needed (ms).
export function checkNudge(dir, name, { now = Date.now(), env = process.env, sessionId = '' } = {}) {
  const n = nudgeMin(env);
  if (!n) return { due: false, target: null, dueAt: now + 24 * 60 * MIN };
  const gap = n * MIN;
  const target = mineReports(dir, name, { now, sessionId })[0] || null;
  if (!target || target.ageMs > nudgeMaxMs(env)) return { due: false, target: null, dueAt: now + gap };
  const last = Number(readState(dir)[target.id]) || 0;
  const dueAt = Math.max(target.updatedMs + gap, last + gap);
  return { due: dueAt < now, target, dueAt };
}
export function nudgeLine(target, { cli = hubCli() } = {}) {
  const title = String(target.title).replace(/[\u0000-\u001f'"`]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  return `Your report '${title}' was last updated ${ageText(target.ageMs)} ago. Update it: node ${cli} update ${target.id} <file.md>`;
}

// ---------- the shell gate ----------
// The hook entries run this on every tool call, so it must cost almost nothing: shell builtins only (one small
// write + three stats, no fork). Node starts only when mail is pending or this session's next check is due.
//   <inbox>/.now          rewritten on each call, so its mtime is "now"
//   <inbox>/.due.<key>    mtime = when this session's next reminder check is due (key = the session process id)
// A missing .due file counts as due: the first run creates it.
export function gateCommand(inbox, me, run = `node "${me}"`) {
  const now = path.join(inbox, '.now'), due = path.join(inbox, '.due.$PPID'), marker = path.join(inbox, '.pending');
  return `export REPORT_NUDGE_KEY=$PPID; { echo >"${now}"; test ! -e "${due}" || test "${now}" -nt "${due}"; } 2>/dev/null || test -e "${marker}" && ${run} || true`;
}
export const gateKey = (env = process.env) => String(env.REPORT_NUDGE_KEY || '').replace(/[^0-9]/g, '').slice(0, 12);
export function armGate(dir, key, dueAtMs, now = Date.now()) {
  if (!key) return;
  const ib = inboxDir(dir), f = path.join(ib, `.due.${key}`);
  fs.mkdirSync(ib, { recursive: true });
  if (!fs.existsSync(f)) {
    fs.writeFileSync(f, '');
    // sessions that ended leave their file behind: drop the ones whose due time passed two days ago
    try { for (const n of fs.readdirSync(ib)) if (/^\.due\.\d+$/.test(n) && now - fs.statSync(path.join(ib, n)).mtimeMs > 48 * 60 * MIN) fs.rmSync(path.join(ib, n), { force: true }); } catch {}
  }
  const t = new Date(Math.max(dueAtMs, now + 1000)); // whole seconds: /bin/sh compares mtimes by the second
  fs.utimesSync(f, t, t);
}
