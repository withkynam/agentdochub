#!/usr/bin/env node
// Claude Code hook: hand report-hub messages (Send comments to agent, @claude tags) to the session that owns the report.
//   node inbox-hook.mjs                 run as a hook (reads the hook JSON on stdin)
//   node inbox-hook.mjs install         print the settings entries to add (user or project settings.json)
// Delivery: PostToolUse / UserPromptSubmit -> additionalContext; Stop -> {decision:"block", reason} so the session
// keeps going and answers. Each message is delivered once (ids are acked in <inbox>/<owner>.jsonl.done).
// Also: ONE reminder line when this session's own report has not been updated for REPORT_NUDGE_MIN minutes
// (default 30; at most once per that gap per report; never on a subagent call; never blocks). See report-nudge.mjs.
// Cost: the printed commands first run a shell-builtin gate (well under 1 ms, no fork): is mail pending
// (<store>/inbox/.pending), or is this session's next reminder check due (<store>/inbox/.due.<pid>)? Node only
// starts then. The store comes from report-kit.config.json next to SKILL.md (or REPORT_HUB_DIR).
// Session name: <inbox>/sessions.json (sessionId -> name, written by the hub); when this session is missing and mail
// is pending, the hook asks `claude agents --json` once and updates the map.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { hubDir } from './hub-store.mjs';
import { inboxDir, pending, ackMsgs, anyPending, writeSessionMap } from './agent-link.mjs';
import { isMain } from './is-main.mjs';
import { gateCommand, gateKey, armGate, checkNudge, nudgeLine, markNudged, nudgeMin, nameFromSessionFiles } from './report-nudge.mjs';

// stable path: ~/.report-hub-kit/<version>/... -> ~/.report-hub-kit/current/... so a new ship needs no settings edit
const selfPath = (p) => p.replace(/(\.report-hub-kit\/)[^/]+\//, '$1current/');
if (process.argv[2] === 'install') {
  const me = selfPath(path.resolve(process.argv[1]));
  const gated = gateCommand(inboxDir(hubDir()), me);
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
    const dir = hubDir(), ib = inboxDir(dir), now = Date.now(), key = gateKey();
    const arm = (at) => { try { armGate(dir, key, at, now); } catch {} };
    const mail = anyPending(dir);
    if (!mail) { try { fs.rmSync(path.join(ib, '.pending'), { force: true }); } catch {} }
    const ev = JSON.parse(input || '{}');
    // a subagent shares the owner's session id: never consume the owner's inbox, never remind it. Check again in a minute.
    if (ev.stop_hook_active || isSubagent(ev)) { arm(now + 60000); return; } // (stop_hook_active: never loop on Stop)
    const mapFile = path.join(ib, 'sessions.json');
    let map = {};
    try { map = JSON.parse(fs.readFileSync(mapFile, 'utf8')); } catch {}
    let name = map[ev.session_id];
    if (!name && ev.session_id && mail) {
      try { const list = JSON.parse(execFileSync('claude', ['agents', '--json'], { encoding: 'utf8', timeout: 4000, stdio: ['ignore', 'pipe', 'ignore'] })); writeSessionMap(dir, list); name = (list.find((s) => s.sessionId === ev.session_id) || {}).name; } catch {}
    }
    if (!name) name = nameFromSessionFiles(ev.session_id); // local files only: the reminder never calls the CLI
    const gap = (nudgeMin() || 30) * 60000, recheck = Math.min(gap, 10 * 60000);
    if (!name) { arm(now + recheck); return; }
    const msgs = mail ? pending(dir, name, ev.session_id) : []; // + the inbox files of this session's earlier names
    const kind = ev.hook_event_name, stop = kind === 'Stop' || kind === 'SubagentStop';
    // Reminder: "your report is stale". Never blocks: on Stop it only rides along with mail that blocks anyway;
    // otherwise it waits for the session's next tool call or prompt (the gate stays due).
    let line = '', dueAt = now + recheck;
    try {
      const c = checkNudge(dir, name, { now, sessionId: ev.session_id });
      dueAt = c.dueAt;
      if (c.due && (!stop || msgs.length)) { line = nudgeLine(c.target); markNudged(dir, c.target.id, now); dueAt = now + gap; }
    } catch {}
    arm(Math.min(dueAt, now + recheck));
    if (!msgs.length && !line) return;
    let text = line;
    if (msgs.length) {
      text = `Report hub messages for you (${name}):\n\n` + msgs.map((m) => m.text).join('\n\n') +
        '\n\nAnswer each comment in the page with comments.mjs reply (it shows as Claude), then carry on.' + (line ? `\n\n${line}` : '');
      ackMsgs(dir, msgs);
      if (!anyPending(dir)) try { fs.rmSync(path.join(ib, '.pending'), { force: true }); } catch {}
    }
    if (stop) process.stdout.write(JSON.stringify({ decision: 'block', reason: text }));
    else process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: kind, additionalContext: text } }));
  } catch { /* a hook must never break the session */ }
});
}
