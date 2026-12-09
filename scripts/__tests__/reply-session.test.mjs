import { test } from 'node:test';
import assert from 'node:assert/strict';
import './tmp-clean.mjs'; // removes this file's temp dirs on exit
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { replySession, reportOwner } from '../reply-session.mjs';
import { apply } from '../comments-core.mjs';
import { load } from '../comments-store.mjs';
import { addReport } from '../hub.mjs';

const here = path.dirname(new URL(import.meta.url).pathname);
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'rs-'));
function sessionsDir(files) {
  const d = tmp();
  for (const [pid, body] of Object.entries(files)) fs.writeFileSync(path.join(d, `${pid}.json`), JSON.stringify(body));
  return d;
}
const noParent = () => 0;

test('lookup order: flag > env > CLAUDE_PID file > session id > parent pids > report owner > none', () => {
  const sd = sessionsDir({ 100: { name: 'by pid', sessionId: 'a' }, 200: { name: 'by session id', sessionId: 'sid-2' }, 300: { name: 'parent session', sessionId: 'c' } });
  const env = { REPORT_AGENT_SESSION: 'from env', CLAUDE_PID: '100', CLAUDE_CODE_SESSION_ID: 'sid-2' };
  assert.deepEqual(replySession({ flag: 'from flag', env, sessionsDir: sd, parentOf: noParent }), { name: 'from flag', source: 'flag' });
  assert.equal(replySession({ env, sessionsDir: sd, parentOf: noParent }).name, 'from env');
  assert.equal(replySession({ env: { CLAUDE_SESSION_NAME: 'cc name', CLAUDE_PID: '100' }, sessionsDir: sd, parentOf: noParent }).name, 'cc name');
  assert.deepEqual(replySession({ env: { CLAUDE_PID: '100', CLAUDE_CODE_SESSION_ID: 'sid-2' }, sessionsDir: sd, parentOf: noParent }), { name: 'by pid', source: 'session file (CLAUDE_PID)', sessionId: 'a' });
  assert.equal(replySession({ env: { CLAUDE_PID: '999', CLAUDE_CODE_SESSION_ID: 'sid-2' }, sessionsDir: sd, parentOf: noParent }).name, 'by session id');
  // walk up: 50 -> 40 -> 300 (has a session file)
  const parents = { 50: 40, 40: 300, 300: 1 };
  const r = replySession({ env: {}, sessionsDir: sd, pid: 50, parentOf: (p) => parents[p] || 0 });
  assert.deepEqual(r, { name: 'parent session', source: 'session file (parent pid 300)', sessionId: 'c' });
  assert.deepEqual(replySession({ env: {}, sessionsDir: tmp(), pid: 50, parentOf: noParent }), { name: '', source: 'none' });
  assert.equal(replySession({ flag: '   ', env: { REPORT_AGENT_SESSION: '  ' }, sessionsDir: tmp(), pid: 0, parentOf: noParent }).name, '', 'blank values are skipped');
});

test('page: "You" only for my own messages (by vs /team/me); a teammate shows name + avatar', async () => {
  const tpl = (await import('../report-lib.mjs')).reportTemplate();
  assert.match(tpl, /fetch\('\/team\/me'\)/);
  assert.match(tpl, /function isMine\(m\)\{if\(!m\.by\|\|!meId\)return true;/);
  // mine: my GitHub face + login + "(you)" from /team/people (isMe); "You" + "Y" only without gh data
  assert.match(tpl, /fetch\('\/team\/people'\)[\s\S]*?x\.isMe&&x\.login/);
  assert.match(tpl, /function humanWho\(m\)\{if\(isMine\(m\)\)\{if\(!myP\)return \{av:AU\.stamp\(el\('span','av you','Y'\),m\),name:el\('span','who you','You'\)\};/);
  assert.match(tpl, /el\('span','youm',' \(you\)'\)/);
  // a teammate: their login (full name in the tooltip) + avatar, initials under a failed image
  assert.match(tpl, /var w=m\.who\|\|\{\},full=w\.name\|\|m\.by\.name\|\|w\.login\|\|'Teammate',nm=w\.login\|\|full,av=AU\.stamp\(faceAv\('mate',w\.login,full,w\.avatar\),m\)/);
  assert.match(tpl, /im\.onerror=function\(\)\{im\.remove\(\)\}/);
  assert.doesNotMatch(tpl, /el\('span','who '\+m\.author,'You'\)/);
});

test("fallback: the report's Agent Session (hub owner)", () => {
  const store = tmp(), md = path.join(store, 'r.md');
  fs.writeFileSync(md, '# R\n\ntext\n');
  const id = addReport(store, md, { author: 'harness › report-kit OSS' });
  const cf = path.join(store, 'reports', id, 'comments.json');
  assert.equal(reportOwner(cf), 'harness › report-kit OSS');
  assert.deepEqual(replySession({ env: {}, sessionsDir: tmp(), pid: 0, parentOf: noParent, commentsFile: cf }), { name: 'harness › report-kit OSS', source: "report's Agent Session" });
  assert.equal(reportOwner(path.join(tmp(), 'plan.comments.json')), '', 'single-file reports have no hub owner');
});

test('store: a Claude reply keeps agent {name, personName}; a user reply never does', () => {
  const doc = { threads: [] };
  apply(doc, { op: 'add', anchor: { quote: 'q' }, text: 'Why?', author: 'you', agent: { name: 'nope' } });
  const t = doc.threads[0];
  apply(doc, { op: 'reply', threadId: t.id, text: 'Because.', author: 'claude', agent: { name: 'harness › report-kit OSS', personName: 'Alice' } });
  apply(doc, { op: 'reply', threadId: t.id, text: 'Old style.', author: 'claude' });
  assert.equal(t.messages[0].agent, undefined);
  assert.equal(t.messages[1].agent.name, 'harness › report-kit OSS');
  assert.equal(t.messages[1].agent.personName, 'Alice');
  assert.equal(t.messages[2].agent, undefined);
});

test('CLI reply records the session (flag, then automatic) and says which one', () => {
  const store = tmp(), md = path.join(store, 'r.md');
  fs.writeFileSync(md, '# R\n\ntext\n');
  const id = addReport(store, md, { author: 'owner session' });
  const cf = path.join(store, 'reports', id, 'comments.json');
  fs.writeFileSync(cf, JSON.stringify({ threads: [{ id: 't1', status: 'open', anchor: { quote: 'text' }, messages: [{ id: 'm', author: 'you', text: 'Q?', at: new Date().toISOString() }] }] }));
  const cli = path.join(here, '..', 'comments.mjs');
  const env = { ...process['env'], REPORT_AGENT_SESSION: '', CLAUDE_SESSION_NAME: '', CLAUDE_PID: '', CLAUDE_CODE_SESSION_ID: '', HOME: tmp() };
  const out1 = execFileSync('node', [cli, 'reply', cf, 't1', 'first answer', '--agent-session', 'named session'], { encoding: 'utf8', env });
  assert.match(out1, /as "named session" \(flag\)/);
  const out2 = execFileSync('node', [cli, 'reply', cf, 't1', 'second', 'answer'], { encoding: 'utf8', env });
  assert.match(out2, /as "owner session" \(report's Agent Session\)/);
  const ms = load(cf).threads[0].messages;
  assert.deepEqual(ms.slice(1).map((m) => [m.text, m.agent && m.agent.name]), [['first answer', 'named session'], ['second answer', 'owner session']]);
});
