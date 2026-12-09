// Which agent session is replying (comments.mjs reply records it as message.agent.name).
// Lookup order, first hit wins:
//   1. an explicit --agent-session "<name>" flag
//   2. env REPORT_AGENT_SESSION, then CLAUDE_SESSION_NAME (set them yourself to override)
//   3. Claude Code's own session file ~/.claude/sessions/<pid>.json "name":
//      CLAUDE_PID, then the file whose sessionId = CLAUDE_CODE_SESSION_ID, then each parent process up to init
//   4. the report's Agent Session (hub.json owner, or meta.json author)
//   5. none -> the page shows "Claude · unknown session"
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

export const SESSIONS_DIR = path.join(os.homedir(), '.claude', 'sessions');
const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 120);
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
function defaultParent(pid) {
  try { return Number(execFileSync('ps', ['-o', 'ppid=', '-p', String(pid)], { encoding: 'utf8', timeout: 2000 }).trim()) || 0; } catch { return 0; }
}

// the owner of the report a comments file belongs to (hub layout <store>/reports/<id>/comments.json)
export function reportOwner(commentsFile) {
  const d = path.dirname(path.resolve(commentsFile)), id = path.basename(d), store = path.dirname(path.dirname(d));
  if (path.basename(path.dirname(d)) !== 'reports') return '';
  const r = (readJson(path.join(store, 'hub.json')) || { reports: [] }).reports?.find((x) => x.id === id);
  return clean((r && r.owner) || (readJson(path.join(d, 'meta.json')) || {}).author);
}

// the report's recorded agent session id (hub.json ownerSessionId), for the same comments file
export function reportOwnerId(commentsFile) {
  const d = path.dirname(path.resolve(commentsFile)), id = path.basename(d), store = path.dirname(path.dirname(d));
  if (path.basename(path.dirname(d)) !== 'reports') return '';
  const r = (readJson(path.join(store, 'hub.json')) || { reports: [] }).reports?.find((x) => x.id === id);
  return String((r && r.ownerSessionId) || '');
}
// -> {name, source, sessionId?}: sessionId is the replying session's id whenever it is known (a session file, the
// session id env, or the report's ownerSessionId), so the page can follow a later /rename.
export function replySession({ flag, env = process.env, sessionsDir = SESSIONS_DIR, pid = process.ppid, parentOf = defaultParent, commentsFile } = {}) {
  const files = () => { try { return fs.readdirSync(sessionsDir).filter((f) => /^\d+\.json$/.test(f)).map((f) => readJson(path.join(sessionsDir, f))).filter(Boolean); } catch { return []; } };
  const withId = (r) => {
    if (!r.name || r.sessionId) return r;
    const envId = env.CLAUDE_CODE_SESSION_ID, all = files();
    // my own session id when its file carries this name (or has no name); else the one live session with that name
    const mine = envId && all.find((s) => s.sessionId === envId);
    if (mine && (!clean(mine.name) || clean(mine.name) === r.name)) return { ...r, sessionId: envId };
    const named = all.filter((s) => s.sessionId && clean(s.name) === r.name);
    if (named.length === 1) return { ...r, sessionId: named[0].sessionId };
    if (r.source === "report's Agent Session" && commentsFile) { const id = reportOwnerId(commentsFile); if (id) return { ...r, sessionId: id }; }
    return r;
  };
  if (clean(flag)) return withId({ name: clean(flag), source: 'flag' });
  for (const k of ['REPORT_AGENT_SESSION', 'CLAUDE_SESSION_NAME']) if (clean(env[k])) return withId({ name: clean(env[k]), source: `env ${k}` });
  const fileOf = (p) => readJson(path.join(sessionsDir, `${p}.json`)) || {};
  const byPid = (p) => clean(fileOf(p).name);
  const hit = (p, source) => ({ name: byPid(p), source, ...(fileOf(p).sessionId ? { sessionId: String(fileOf(p).sessionId) } : {}) });
  if (env.CLAUDE_PID && byPid(env.CLAUDE_PID)) return withId(hit(env.CLAUDE_PID, 'session file (CLAUDE_PID)'));
  if (env.CLAUDE_CODE_SESSION_ID) {
    for (const s of files()) {
      if (s.sessionId === env.CLAUDE_CODE_SESSION_ID && clean(s.name)) return { name: clean(s.name), source: 'session file (session id)', sessionId: String(s.sessionId) };
    }
  }
  for (let p = Number(pid), n = 0; p > 1 && n < 25; p = parentOf(p), n++) if (byPid(p)) return withId(hit(p, `session file (parent pid ${p})`));
  const owner = commentsFile ? reportOwner(commentsFile) : '';
  if (owner) return withId({ name: owner, source: "report's Agent Session" });
  return { name: '', source: 'none' };
}
