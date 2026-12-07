#!/usr/bin/env node
// Agent side of report comments.
//   node comments.mjs list    <report.comments.json> [--all]
//   node comments.mjs reply   <report.comments.json> <threadId> "text"
//   node comments.mjs resolve <report.comments.json> <threadId>
//   node comments.mjs reopen  <report.comments.json> <threadId>
//   node comments.mjs purge   <report.comments.json>   (removes soft-deleted threads/messages for real)
import { load, applyToFile, localTime, purge } from './comments-store.mjs';

const [cmd, file, ...rest] = process.argv.slice(2);
const die = (m) => { console.error(m); process.exit(2); };
if (!cmd || !file) die('usage: comments.mjs list|reply|resolve|reopen <report.comments.json> ...');

try {
  if (cmd === 'list') {
    const all = rest.includes('--all');
    const ts = load(file).threads.filter((t) => t.status !== 'deleted' && (all || t.status === 'open'));
    if (!ts.length) console.log(all ? 'No comments.' : 'No open comments.');
    for (const t of ts) {
      console.log(`[${t.id}] ${t.status}  #${t.anchor.headingId || '-'}`);
      console.log(`  quote: "${t.anchor.quote.replace(/\s+/g, ' ').slice(0, 200)}"`);
      for (const m of t.messages.filter((x) => !x.deleted)) console.log(`  ${m.author} (${localTime(m.at)}): ${m.text.replace(/\n/g, '\n    ')}`);
      console.log('');
    }
  } else if (cmd === 'reply') {
    const [threadId, ...words] = rest;
    applyToFile(file, { op: 'reply', threadId, text: words.join(' '), author: 'claude' });
    console.log(`replied to ${threadId}`);
  } else if (cmd === 'resolve' || cmd === 'reopen') {
    applyToFile(file, { op: cmd, threadId: rest[0] });
    console.log(`${cmd}d ${rest[0]}`);
  } else if (cmd === 'purge') {
    console.log(`purged ${purge(file)} deleted threads (log kept)`);
  } else die(`unknown command ${cmd}`);
} catch (e) {
  die(e.message);
}
