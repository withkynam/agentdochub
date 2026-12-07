#!/usr/bin/env node
// Claude Code hook: hand report-hub messages (Send to agent, @claude tags) to the session that owns the report.
// Register for PostToolUse, UserPromptSubmit and Stop. It is fast and silent when there is nothing to deliver.
//   node inbox-hook.mjs                 run as a hook (reads the hook JSON on stdin)
//   node inbox-hook.mjs install         print the settings snippet to add (user or project settings.json)
// Delivery: PostToolUse / UserPromptSubmit -> additionalContext; Stop -> {decision:"block", reason} so the session
// keeps going and answers. Each message is delivered once (ids are acked in <inbox>/<owner>.jsonl.done).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { hubDir } from './hub-store.mjs';
import { inboxDir, pending, ack } from './agent-link.mjs';

const self = fileURLToPath(import.meta.url);
if (process.argv[2] === 'install') {
  const cmd = `node "${self}"`;
  const h = (ev, matcher) => ({ ...(matcher ? { matcher } : {}), hooks: [{ type: 'command', command: cmd }] });
  console.log(JSON.stringify({ hooks: { PostToolUse: [h('PostToolUse', '*')], UserPromptSubmit: [h('UserPromptSubmit')], Stop: [h('Stop')] } }, null, 2));
  console.log('\nAdd these entries to ~/.claude/settings.json (all sessions) or .claude/settings.json (one project).');
  process.exit(0);
}

let input = '';
process.stdin.on('data', (d) => (input += d));
process.stdin.on('end', () => {
  try {
    const dir = hubDir(), ib = inboxDir(dir);
    if (!fs.existsSync(ib)) return;
    const ev = JSON.parse(input || '{}');
    if (ev.stop_hook_active) return; // never loop on Stop
    let map = {};
    try { map = JSON.parse(fs.readFileSync(path.join(ib, 'sessions.json'), 'utf8')); } catch {}
    const name = map[ev.session_id];
    if (!name) return;
    const msgs = pending(dir, name);
    if (!msgs.length) return;
    const text = `Report hub messages for you (${name}):\n\n` + msgs.map((m) => m.text).join('\n\n') +
      '\n\nAnswer each comment in the page with comments.mjs reply (it shows as Claude), then carry on.';
    ack(dir, name, msgs.map((m) => m.id));
    const kind = ev.hook_event_name;
    if (kind === 'Stop' || kind === 'SubagentStop') process.stdout.write(JSON.stringify({ decision: 'block', reason: text }));
    else process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: kind, additionalContext: text } }));
  } catch { /* a hook must never break the session */ }
});
