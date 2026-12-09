// A /rename (same session id, new name) must update everything the kit shows or routes by session.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './tmp-clean.mjs'; // removes this file's temp dirs on exit
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { apply as applyOp } from '../comments-core.mjs';
import { load, applyToFile } from '../comments-store.mjs';
import { pushInbox, pending, ackMsgs, writeSessionMap, currentNames, nameNow, aliasesOf, idForName, rememberInteractive, interactiveInfo } from '../agent-link.mjs';
import { addReport } from '../hub.mjs';
import { hubOp, loadHub } from '../hub-store.mjs';
import { backfillIds } from '../backfill-agents.mjs';
import { createHubServer, followUpTarget } from '../serve-report.mjs';
import { replySession } from '../reply-session.mjs';
import { mineReports } from '../report-nudge.mjs';
process.env.REPORT_TZ = 'UTC';

const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const doc0 = () => ({ threads: [] });
function store() {
  const dir = tmp('rn-'), src = path.join(dir, 'r.md');
  fs.writeFileSync(src, '# R\n\nAlpha text\n');
  const id = addReport(dir, src, { author: 'old name' });
  return { dir, id, cf: path.join(dir, 'reports', id, 'comments.json') };
}

test('a reply stores the session id; after a rename it shows the NEW name, an unknown id keeps the stored name', () => {
  let d = applyOp(doc0(), { op: 'add', author: 'you', text: 'q', anchor: { quote: 'Alpha' } });
  const t = d.threads[0].id;
  d = applyOp(d, { op: 'reply', threadId: t, author: 'claude', text: 'answer', agent: { name: 'old name', sessionId: 'S1' } });
  const m = d.threads[0].messages[1];
  assert.deepEqual([m.agent.name, m.agent.sessionId], ['old name', 'S1']);
  assert.equal(nameNow({ S1: 'new name' }, m.agent), 'new name', 'renamed: the id resolves to the current name');
  assert.equal(nameNow({ OTHER: 'x' }, m.agent), 'old name', 'unknown id: the stored name');
  assert.equal(nameNow({}, { name: 'no id' }), 'no id');
  // follow-up routing uses the current name too
  assert.equal(followUpTarget(d.threads[0], 'owner', { S1: 'new name' }), 'new name');
  assert.equal(followUpTarget(d.threads[0], 'owner', {}), 'old name');
});

test("id backfill ops add ONLY the session id (text and name untouched, a second run changes nothing)", () => {
  let d = applyOp(doc0(), { op: 'add', author: 'you', text: '@claude look', anchor: { quote: 'Alpha' }, agent: 'old name' });
  const t = d.threads[0].id, tm = d.threads[0].messages[0].id;
  d = applyOp(d, { op: 'reply', threadId: t, author: 'claude', text: 'answer', agent: { name: 'old name' } });
  const rm = d.threads[0].messages[1].id;
  d = applyOp(d, { op: 'agent', threadId: t, messageId: rm, agent: { name: 'someone else', sessionId: 'S9' } });
  assert.equal(d.threads[0].messages[1].agent.sessionId, undefined, 'a different name never gets the id');
  d = applyOp(d, { op: 'agent', threadId: t, messageId: rm, agent: { name: 'old name', sessionId: 'S1' } });
  d = applyOp(d, { op: 'agent', threadId: t, messageId: rm, agent: { name: 'old name', sessionId: 'S2' } });
  d = applyOp(d, { op: 'target-id', threadId: t, messageId: tm, name: 'old name', sessionId: 'S1' });
  const [a, b] = d.threads[0].messages;
  assert.deepEqual(b.agent, { kind: 'agent', name: 'old name', person: '', personName: '', machine: '', sessionId: 'S1' });
  assert.equal(b.text, 'answer');
  assert.deepEqual(a.target, { name: 'old name', sessionId: 'S1' });
  assert.equal(a.text, '@claude look');
});

test('backfill --ids: resolves names from the hub records, logs ops, skips ambiguous names, idempotent', () => {
  const { dir, id, cf } = store();
  applyToFile(cf, { op: 'add', author: 'you', text: '@claude hi', anchor: { quote: 'Alpha' }, agent: 'old name' });
  const t = load(cf).threads[0].id;
  applyToFile(cf, { op: 'reply', threadId: t, author: 'claude', text: 'r1', agent: { name: 'old name' } });
  applyToFile(cf, { op: 'reply', threadId: t, author: 'claude', text: 'r2', agent: { name: 'twin' } });
  applyToFile(cf, { op: 'reply', threadId: t, author: 'claude', text: 'r3', agent: { name: 'never seen' } });
  // the hub's records: a listing before and after the rename, and a name used by two sessions
  writeSessionMap(dir, [{ name: 'old name', sessionId: 'S1' }, { name: 'twin', sessionId: 'T1' }]);
  writeSessionMap(dir, [{ name: 'new name', sessionId: 'S1' }, { name: 'twin', sessionId: 'T2' }]);
  const before = fs.readFileSync(cf.replace(/comments\.json$/, 'comments.log.jsonl'), 'utf8');
  const r = backfillIds(dir);
  assert.deepEqual([r.replies, r.tags, r.ambiguous, r.unknown], [1, 1, 1, 1]);
  const ms = load(cf).threads[0].messages;
  assert.equal(ms[0].target.sessionId, 'S1'); assert.equal(ms[1].agent.sessionId, 'S1');
  assert.equal(ms[2].agent.sessionId, undefined); assert.equal(ms[3].agent.sessionId, undefined);
  assert.deepEqual(ms.map((m) => m.text), ['@claude hi', 'r1', 'r2', 'r3'], 'no text changed');
  const after = fs.readFileSync(cf.replace(/comments\.json$/, 'comments.log.jsonl'), 'utf8');
  assert.equal(after.split('\n').filter(Boolean).length - before.split('\n').filter(Boolean).length, 2, 'two logged ops');
  assert.equal(backfillIds(dir).replies + backfillIds(dir).tags, 0, 'second run: nothing to do');
  // an old owner name recorded only through the report's rename op
  const s2 = store();
  hubOp({ op: 'owner', id: s2.id, owner: 'renamed owner', ownerSessionId: 'O1', rename: true }, s2.dir);
  applyToFile(s2.cf, { op: 'add', author: 'you', text: 'q', anchor: { quote: 'Alpha' } });
  applyToFile(s2.cf, { op: 'reply', threadId: load(s2.cf).threads[0].id, author: 'claude', text: 'x', agent: { name: 'old name' } });
  assert.equal(backfillIds(s2.dir).replies, 1);
  assert.equal(load(s2.cf).threads[0].messages[1].agent.sessionId, 'O1');
});

test('inbox: a message queued under the old name reaches the renamed session (aliases), acked once', () => {
  const dir = tmp('rn-ib-');
  writeSessionMap(dir, [{ name: 'old name', sessionId: 'S1' }]);
  pushInbox(dir, 'old name', 'hello', { report: 'x' });
  writeSessionMap(dir, [{ name: 'new name', sessionId: 'S1' }]);
  assert.deepEqual(aliasesOf(dir, 'S1'), ['old name', 'new name']);
  assert.equal(currentNames(dir)['S1'], 'new name');
  assert.equal(idForName(dir, 'old name'), 'S1');
  assert.equal(pending(dir, 'new name').length, 0, 'without the id: only its own file');
  const msgs = pending(dir, 'new name', 'S1');
  assert.equal(msgs.length, 1);
  ackMsgs(dir, msgs);
  assert.equal(pending(dir, 'new name', 'S1').length, 0);
  assert.equal(pending(dir, 'old name').length, 0, 'acked in the file it came from');
});

test('name takeover: A was "foo", renamed to "bar", B takes "foo" -> mail for B never reaches A', () => {
  const dir = tmp('rn-tk-');
  writeSessionMap(dir, [{ name: 'foo', sessionId: 'A' }]);
  writeSessionMap(dir, [{ name: 'bar', sessionId: 'A' }]);
  writeSessionMap(dir, [{ name: 'bar', sessionId: 'A' }, { name: 'foo', sessionId: 'B' }]);
  pushInbox(dir, 'foo', 'for B', { report: 'x' });
  assert.deepEqual(aliasesOf(dir, 'A'), ['bar'], 'the taken name is dropped from A');
  assert.equal(pending(dir, 'bar', 'A').length, 0, 'A does not get B mail');
  assert.equal(pending(dir, 'foo', 'B').length, 1, 'B gets it');
  // even with a stale aliases file, pending() skips a name a different session holds now
  fs.writeFileSync(path.join(dir, 'inbox', 'aliases.json'), JSON.stringify({ A: ['foo', 'bar'], B: ['foo'] }));
  assert.equal(pending(dir, 'bar', 'A').length, 0);
});

test('idForName never guesses between two sessions with the same name', () => {
  const dir = tmp('rn-dup-');
  assert.equal(idForName(dir, 'twin', [{ name: 'twin', sessionId: 'T1' }, { name: 'twin', sessionId: 'T2' }]), null);
  writeSessionMap(dir, [{ name: 'twin', sessionId: 'T1' }, { name: 'twin', sessionId: 'T2' }]);
  assert.equal(idForName(dir, 'twin'), null);
  assert.equal(nameNow({}, { name: 'twin' }), 'twin', 'the stored name stays');
});

test('interactive.json: a renamed terminal session replaces its old-name entry', () => {
  const dir = tmp('rn-in-');
  rememberInteractive(dir, [{ kind: 'interactive', name: 'old name', sessionId: 'S1', cwd: '/x' }]);
  rememberInteractive(dir, [{ kind: 'interactive', name: 'new name', sessionId: 'S1', cwd: '/x' }]);
  assert.equal(interactiveInfo(dir, 'old name'), null);
  assert.equal(interactiveInfo(dir, 'new name').sessionId, 'S1');
});

test('mine / stale nudge: reports found by session id after a rename; by name when no id', () => {
  const { dir, id } = store();
  hubOp({ op: 'owner', id, owner: 'old name', ownerSessionId: 'S1', rename: true }, dir);
  assert.deepEqual(mineReports(dir, 'new name', { sessionId: 'S1' }).map((r) => r.id), [id]);
  assert.deepEqual(mineReports(dir, 'old name').map((r) => r.id), [id]);
  assert.deepEqual(mineReports(dir, 'new name', { sessionId: 'S2' }).map((r) => r.id), []);
});

test('comments.mjs reply lookup returns the session id from the session file', () => {
  const sd = tmp('rn-sd-');
  fs.writeFileSync(path.join(sd, '4242.json'), JSON.stringify({ sessionId: 'S1', name: 'new name' }));
  assert.deepEqual(replySession({ env: { CLAUDE_PID: '4242' }, sessionsDir: sd, pid: 0 }), { name: 'new name', source: 'session file (CLAUDE_PID)', sessionId: 'S1' });
  assert.equal(replySession({ flag: 'new name', env: {}, sessionsDir: sd, pid: 0 }).sessionId, 'S1', 'a flag name: the one live session with it');
  assert.equal(replySession({ flag: 'nobody', env: {}, sessionsDir: sd, pid: 0 }).sessionId, undefined);
});

test('/status: ids map + a plain @claude tag stores target.sessionId', async () => {
  const { dir, id, cf } = store();
  let list = [{ pid: 9, name: 'old name', sessionId: 'S1', status: 'idle', state: 'done' }];
  const srv = createHubServer(dir, { live: false, teamSync: false, sessions: async () => ({ list }), respawn: async () => ({ ok: false, reason: 'test' }) }).listen(0);
  await new Promise((ok) => srv.once('listening', ok));
  const base = `http://127.0.0.1:${srv.address().port}`;
  let st = await fetch(`${base}/status`).then((x) => x.json()); // records the owner's session id (agentOf)
  assert.equal(st.ids.S1, 'old name');
  await fetch(`${base}/r/${id}/comments`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'add', author: 'you', text: '@claude hi', anchor: { quote: 'Alpha' } }) });
  const m = load(cf).threads[0].messages[0];
  assert.deepEqual(m.target, { name: 'old name', sessionId: 'S1' });
  list = [{ pid: 9, name: 'new name', sessionId: 'S1', status: 'idle', state: 'done' }];
  st = await fetch(`${base}/status`).then((x) => x.json());
  assert.equal(st.ids.S1, 'new name');
  assert.equal(st.reports[id].owner, 'new name');
  srv.close();
  assert.equal(loadHub(dir).reports.find((r) => r.id === id).owner, 'new name');
});
