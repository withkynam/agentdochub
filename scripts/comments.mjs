#!/usr/bin/env node
// Agent side of report comments.
//   node comments.mjs list    <report.comments.json> [--all]
//   node comments.mjs show    <report.comments.json> <threadId>   (one thread + the report text around it)
//   node comments.mjs reply   <report.comments.json> <threadId> "text" [--agent-session "<name>"]
//                             (records which session replied; without the flag it is found automatically)
//   node comments.mjs resolve <report.comments.json> <threadId>
//   node comments.mjs reopen  <report.comments.json> <threadId>
//   node comments.mjs delete  <report.comments.json> <threadId> [messageId]   (soft; no messageId = whole thread + its highlight)
//   node comments.mjs restore <report.comments.json> <threadId> [messageId]   (undo a delete)
//   node comments.mjs reanchor <report.comments.json> <threadId> "<new quote>"   (point a moved/detached comment at new text)
//   node comments.mjs purge   <report.comments.json>   (removes soft-deleted threads/messages for real)
import fs from 'node:fs';
import path from 'node:path';
import { load, applyToFile, localTime, purge } from './comments-store.mjs';
import { sendable, humanReplied, quoteOf } from './comments-core.mjs';
import { replySession } from './reply-session.mjs';
import { modelForMarkdown, anchorFor } from './reanchor.mjs';
import { findAnchor } from './anchor.mjs';

const [cmd, file, ...rest] = process.argv.slice(2);
const die = (m) => { console.error(m); process.exit(2); };
if (!cmd || !file) die('usage: comments.mjs list|reply|resolve|reopen <report.comments.json> ...');

try {
  if (cmd === 'list') {
    const all = rest.includes('--all');
    // update notes (the hub's own "this section changed" notes) need an answer only once someone replied in them;
    // an unanswered one is listed only with --all
    const ts = load(file).threads.filter((t) => t.status !== 'deleted' && (all || (t.status === 'open' && sendable(t))));
    if (!ts.length) console.log(all ? 'No comments.' : 'No open comments.');
    for (const t of ts) {
      console.log(`[${t.id}] ${t.status}${t.kind === 'update' ? (humanReplied(t) ? '  UPDATE NOTE (the user replied: answer it)' : '  UPDATE NOTE (no answer needed)') : ''}  #${t.anchor.headingId || '-'}${t.detached ? '  DETACHED (its text is gone: reanchor or resolve it)' : ''}`);
      console.log(t.anchor.general ? `  ${quoteOf(t)}` : `  quote: "${t.anchor.quote.replace(/\s+/g, ' ').slice(0, 200)}"`);
      for (const m of t.messages.filter((x) => !x.deleted)) {
        console.log(`  ${m.author} (${localTime(m.at)}): ${m.text.replace(/\n/g, '\n    ')}`);
        for (const f of m.files || []) console.log(`    attached ${f.name}: ${path.join(path.dirname(file), f.path)}`); // attachments
      }
      console.log('');
    }
  } else if (cmd === 'show') {
    // one thread with the report text around its quote: enough context, little noise
    const t = load(file).threads.find((x) => x.id === rest[0]);
    if (!t) die(`no comment ${rest[0]}`);
    let md = '';
    try { md = fs.readFileSync(file.replace(/comments\.json$/, 'report.md'), 'utf8'); } catch {}
    const q = t.anchor.quote.replace(/^\[[^\]]*\]\s*/, ''), i = md.indexOf(q);
    console.log(`[${t.id}] ${t.status}  #${t.anchor.headingId || '-'}${t.anchor.block ? `  block ${t.anchor.block}` : ''}${t.anchor.item ? `  item "${t.anchor.item}"` : ''}`);
    console.log(t.anchor.general ? quoteOf(t) : `quote: "${t.anchor.quote}"`);
    if (i >= 0 && q) console.log(`context:\n  …${md.slice(Math.max(0, i - 300), i + q.length + 300).replace(/\n/g, '\n  ')}…`);
    for (const m of t.messages.filter((x) => !x.deleted)) {
      console.log(`${m.author} (${localTime(m.at)}): ${m.text}`);
      for (const f of m.files || []) console.log(`  attached ${f.name}: ${path.join(path.dirname(file), f.path)}`); // attachments
    }
  } else if (cmd === 'reply') {
    // the replying session is recorded automatically (see reply-session.mjs for the lookup order)
    const fi = rest.indexOf('--agent-session'), flag = fi >= 0 ? rest[fi + 1] : '';
    const [threadId, ...words] = fi >= 0 ? rest.filter((_, i) => i !== fi && i !== fi + 1) : rest;
    const who = replySession({ flag, commentsFile: file });
    // REPORT_AGENT_VIA=subagent|background: the reply was written by a helper the hub started (subagent of the
    // session, or a fresh background session); the page signs it "· subagent" / "· background"
    const via = ['subagent', 'background'].includes(process.env.REPORT_AGENT_VIA) ? { via: process.env.REPORT_AGENT_VIA } : {};
    // authors: REPORT_AGENT_APP=codex (or another agent in templates/report/authors.js): the reply takes that agent's colour and mark
    const app = process.env.REPORT_AGENT_APP ? { app: process.env.REPORT_AGENT_APP } : {};
    applyToFile(file, { op: 'reply', threadId, text: words.join(' '), author: 'claude', ...(who.name ? { agent: { name: who.name, ...(who.sessionId ? { sessionId: who.sessionId } : {}), ...via, ...app } } : {}) });
    console.log(`replied to ${threadId} as ${who.name ? `"${who.name}" (${who.source})` : 'an unknown session (pass --agent-session "<name>")'}`);
  } else if (cmd === 'reanchor') {
    const [threadId, ...q] = rest, quote = q.join(' ').trim();
    if (!threadId || !quote) die('usage: comments.mjs reanchor <comments.json> <threadId> "<new quote>"');
    const mdFile = [path.join(path.dirname(file), 'report.md'), file.replace(/\.comments\.json$/, '.md')].find((f) => fs.existsSync(f));
    if (!mdFile) die('Could not find the report text (report.md next to the comments file). Re-anchor from the page instead: open the comment, press Re-attach, select the new text.');
    const t = load(file).threads.find((x) => x.id === threadId);
    if (!t) die(`No comment ${threadId} in ${file}. List them with: comments.mjs list ${file} --all`);
    const model = modelForMarkdown(fs.readFileSync(mdFile, 'utf8'));
    const r = findAnchor(model.text, { headingId: t.anchor.headingId, quote, prefix: '', suffix: '' }, model.secs);
    if (!r) die(`"${quote}" is not in the report text. Copy the exact words from the report (or close words; 80% match is enough) and try again.`);
    const a = anchorFor(model, r);
    applyToFile(file, { op: 'reanchor', threadId, anchor: a });
    console.log(`re-anchored ${threadId} to "${a.quote}"${r.fuzzy ? ' (closest match)' : ''}`);
  } else if (cmd === 'delete' || cmd === 'restore') {
    // soft: delete <threadId> = the whole thread (and its highlight); delete <threadId> <messageId> = one reply
    const [threadId, messageId] = rest;
    if (!threadId) die(`usage: comments.mjs ${cmd} <comments.json> <threadId> [messageId]`);
    applyToFile(file, { op: cmd, threadId, ...(messageId ? { messageId } : {}) });
    console.log(`${cmd === 'delete' ? 'deleted' : 'restored'} ${messageId ? `message ${messageId} in ` : ''}thread ${threadId}${cmd === 'delete' ? ` (undo: comments.mjs restore ${file} ${threadId}${messageId ? ' ' + messageId : ''})` : ''}`);
  } else if (cmd === 'resolve' || cmd === 'reopen') {
    applyToFile(file, { op: cmd, threadId: rest[0] });
    console.log(`${cmd}d ${rest[0]}`);
  } else if (cmd === 'purge') {
    console.log(`purged ${purge(file)} deleted threads (log kept)`);
  } else die(`unknown command ${cmd}`);
} catch (e) {
  die(e.message);
}
