#!/usr/bin/env node
// Claude Code hook: hand report-hub messages (Send to agent, @claude tags) to the session that owns the report.
//   node inbox-hook.mjs                 run as a hook (reads the hook JSON on stdin)
//   node inbox-hook.mjs install         print the settings entries to add (user or project settings.json)
// Delivery: PostToolUse / UserPromptSubmit -> additionalContext; Stop -> {decision:"block", reason} so the session
// keeps going and answers. Each message is delivered once (ids are acked in <inbox>/<owner>.jsonl.done).
// Cost: the printed commands first test <store>/inbox/.pending in the shell (about 1 ms). Node only starts while
// some message is still undelivered. The store comes from report-kit.config.json next to SKILL.md (or REPORT_HUB_DIR).
// Session name: <inbox>/sessions.json (sessionId -> name, written by the hub); when this session is missing and mail
// is pending, the hook asks `claude agents --json` once and updates the map.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { hubDir } from './hub-store.mjs';
import { inboxDir, pending, ack, anyPending, writeSessionMap } from './agent-link.mjs';
import { isMain } from './is-main.mjs';

// stable path: ~/.report-hub-kit/<version>/... -> ~/.report-hub-kit/current/... so a new ship needs no settings edit
const selfPath = (p) => p.replace(/(\.report-hub-kit\/)[^/]+\//, '$1current/');
if (process.argv[2] === 'install') {
  const me = selfPath(path.resolve(process.argv[1]));
  const marker = path.join(inboxDir(hubDir()), '.pending');
  const gated = `test -e "${marker}" && node "${me}" || true`;
  const h = (matcher) => ({ ...(matcher ? { matcher } : {}), hooks: [{ type: 'command', command: gated }] });
  console.log(JSON.stringify({ hooks: { PostToolUse: [h('*')], UserPromptSubmit: [h()], Stop: [h()] } }, null, 2));
  console.log('\nMerge these into ~/.claude/settings.json (all sessions) or .claude/settings.json (one project).');
  process.exit(0);
}

// Hook input from inside a subagent carries agent_id + agent_type (captured from claude 2.1.332: a PostToolUse
// for a subagent's Bash call has both; the main session's own calls have neither). SubagentStop is a subagent too.
export const isSubagent = (ev) => !!(ev && (ev.agent_id || ev.agent_type || ev.hook_event_name === 'SubagentStop'));

if (!isMain(import.meta.url)) { /* imported by tests */ } else {
let input = '';
process.stdin.on('data', (d) => (input += d));
process.stdin.on('end', () => {
  try {
    const dir = hubDir(), ib = inboxDir(dir);
    if (!anyPending(dir)) { try { fs.rmSync(path.join(ib, '.pending'), { force: true }); } catch {} return; }
    const ev = JSON.parse(input || '{}');
    if (ev.stop_hook_active) return; // never loop on Stop
    if (isSubagent(ev)) return; // an in-process subagent shares the owner's session id: never consume the owner's inbox
    const mapFile = path.join(ib, 'sessions.json');
    let map = {};
    try { map = JSON.parse(fs.readFileSync(mapFile, 'utf8')); } catch {}
    let name = map[ev.session_id];
    if (!name && ev.session_id) {
      try { const list = JSON.parse(execFileSync('claude', ['agents', '--json'], { encoding: 'utf8', timeout: 4000, stdio: ['ignore', 'pipe', 'ignore'] })); writeSessionMap(dir, list); name = (list.find((s) => s.sessionId === ev.session_id) || {}).name; } catch {}
    }
    if (!name) return;
    const msgs = pending(dir, name);
    if (!msgs.length) return;
    const text = `Report hub messages for you (${name}):\n\n` + msgs.map((m) => m.text).join('\n\n') +
      '\n\nAnswer each comment in the page with comments.mjs reply (it shows as Claude), then carry on.';
    ack(dir, name, msgs.map((m) => m.id));
    if (!anyPending(dir)) try { fs.rmSync(path.join(ib, '.pending'), { force: true }); } catch {}
    const kind = ev.hook_event_name;
    if (kind === 'Stop' || kind === 'SubagentStop') process.stdout.write(JSON.stringify({ decision: 'block', reason: text }));
    else process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: kind, additionalContext: text } }));
  } catch { /* a hook must never break the session */ }
});
}
