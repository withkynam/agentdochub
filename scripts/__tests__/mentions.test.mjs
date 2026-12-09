// Team mentions + filterable Inbox: two people = two clones of a local bare repo with two git identities.
import test from 'node:test';
import assert from 'node:assert/strict';
import './tmp-clean.mjs'; // removes this file's temp dirs on exit
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-mentions-'));
fs.writeFileSync(path.join(tmp, 'gitconfig'), '[init]\n\tdefaultBranch = main\n');
process.env.GIT_CONFIG_GLOBAL = path.join(tmp, 'gitconfig');
process.env.GIT_CONFIG_NOSYSTEM = '1';
process.env.REPORT_TEAM_SYNC = 'off';
process.env.REPORT_TEAM_AGENTS = 'off'; // never list the real `claude agents` from tests
process.env.REPORT_MACHINE_ID = 'test-machine'; // never create ~/.config/report-hub/machine.json from tests
process.env.REPORT_TEAM_GH = 'off';

const { init, join, sync } = await import('../team.mjs');
const { addReport } = await import('../hub.mjs');
const { paths, hubOp } = await import('../hub-store.mjs');
const { applyToFile: comment, load: loadComments, parseMentions } = await import('../comments-store.mjs');
const { needsYou, readOp, inboxQuery } = await import('../needs-you.mjs');
const { people } = await import('../people.mjs');
const { createClient } = await import('../static-client.mjs');
const { fakeGitHub } = await import('./fake-github.mjs');

const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
let n = 0;
async function team() {
  const root = path.join(tmp, `c${++n}`);
  const bare = path.join(root, 'remote.git');
  fs.mkdirSync(bare, { recursive: true });
  git(bare, 'init', '-q', '--bare', '-b', 'main');
  const A = path.join(root, 'A');
  fs.mkdirSync(A);
  git(A, 'init', '-q', '-b', 'main');
  git(A, 'config', 'user.name', 'Alice Ng'); git(A, 'config', 'user.email', 'alice@example.com');
  git(A, 'config', 'hub.pagesRepo', 'acme/reports');
  const md = path.join(root, 'r.md');
  fs.writeFileSync(md, '# Plan\n\nIntro line.\n\n## Risks\n\nSome risk here.\n');
  const id = addReport(A, md, { title: 'Plan', author: 'lane-a' });
  hubOp({ op: 'opened', id }, A);
  fs.writeFileSync(md, '# Other\n\nOther text.\n');
  const id2 = addReport(A, md, { title: 'Other', author: 'lane-a', folder: 'Q4' });
  hubOp({ op: 'opened', id: id2 }, A);
  assert.equal(init(A, bare).error, null);
  const B = path.join(root, 'B');
  await join(bare, { dir: B, configure: false });
  git(B, 'config', 'user.name', 'Bob Tran'); git(B, 'config', 'user.email', 'bob@example.com');
  for (const r of [id, id2]) hubOp({ op: 'opened', id: r }, B);
  return { root, bare, A, B, id, id2 };
}
const cf = (dir, id) => path.join(paths(dir).report(id), 'comments.json');
const kinds = (r) => r.items.map((i) => i.kind);

test('mentions: parsed from text (GitHub-login shape), @claude and emails excluded', () => {
  assert.deepEqual(parseMentions('hey @Bob, ping @alice-ng. cc @claude, mail x@y.com and @bob again'), ['bob', 'alice-ng']);
});

test('mentions: A mentions B -> after sync B\'s Inbox has it (author A), A\'s does not; reading clears it', async () => {
  const { A, B, id } = await team();
  comment(cf(A, id), { op: 'add', anchor: { quote: 'Some risk' }, text: '@bob can you check this?', author: 'you' });
  const op = fs.readFileSync(path.join(paths(A).report(id), 'comments.log.jsonl'), 'utf8').trim().split('\n').pop();
  assert.deepEqual(JSON.parse(op).op.mentioned, ['bob'], 'mentioned is stored in the synced op');
  await sync(A); await sync(B);
  const b = needsYou(B);
  assert.deepEqual(kinds(b), ['mention']);
  assert.equal(b.items[0].who.name, 'Alice Ng');
  assert.equal(b.items[0].who.login, 'alice');
  assert.ok(b.items[0].forMe);
  assert.deepEqual(kinds(needsYou(A)), [], 'the author never sees their own mention');
  // team view on A: the mention shows, addressed to bob, not for A
  const all = needsYou(A, { scope: 'all' });
  assert.equal(all.items[0].kind, 'mention');
  assert.equal(all.items[0].forMe, false);
  assert.deepEqual(all.items[0].to, ['bob']);
  // B replies in the thread -> A (who wrote in it) gets a reply from Bob; B reads the thread -> the mention clears
  const tid = loadComments(cf(B, id)).threads[0].id;
  comment(cf(B, id), { op: 'reply', threadId: tid, text: 'Looked, it is fine.', author: 'you' });
  readOp(B, id, { op: 'read', threadId: tid });
  assert.deepEqual(kinds(needsYou(B)), []);
  await sync(B); await sync(A);
  const a = needsYou(A);
  assert.deepEqual(kinds(a), ['reply']);
  assert.equal(a.items[0].who.name, 'Bob Tran');
});

test('inbox filters: type, person, report, folder, scope; facets; old shape kept', async () => {
  const { A, B, id, id2 } = await team();
  comment(cf(A, id), { op: 'add', anchor: { quote: 'Some risk' }, text: '@bob risk?', author: 'you' });
  comment(cf(A, id2), { op: 'add', anchor: { quote: 'Other' }, text: 'note for @bob', author: 'you' });
  fs.appendFileSync(path.join(paths(A).report(id2), 'report.md'), '\n> [!needs-you] Approve the budget\n');
  await sync(A); await sync(B);
  const all = needsYou(B);
  assert.equal(typeof all.count, 'number');
  assert.ok(Array.isArray(all.items));
  assert.deepEqual(all.facets.types, { mention: 2, reply: 0, decision: 0, callout: 1, 'new-report': 0 });
  assert.equal(needsYou(B, { types: ['mention'] }).count, 2);
  assert.equal(needsYou(B, { types: ['callout'] }).count, 1);
  assert.equal(needsYou(B, { types: ['mention'], person: 'alice' }).count, 2);
  assert.equal(needsYou(B, { person: 'Alice Ng' }).count, 2);
  assert.equal(needsYou(B, { person: 'carol' }).count, 0);
  assert.equal(needsYou(B, { report: id }).count, 1);
  const q4 = all.items.find((i) => i.report === id2).folder;
  assert.ok(q4);
  assert.deepEqual(needsYou(B, { folder: q4 }).items.map((i) => i.report), [id2, id2]);
  assert.equal(needsYou(B, { folder: '-' }).count, 1);
  assert.ok(all.facets.people.some((p) => p.login === 'alice' && p.count === 2));
  // query-string parsing used by GET /needs-you and /inbox
  const qo = inboxQuery(new URLSearchParams('type=mention,callout&person=alice&scope=all&seen=x'));
  assert.deepEqual([qo.types, qo.person, qo.scope, qo.seen], [['mention', 'callout'], 'alice', 'all', ['x']]);
});

test('people: git authors as fallback (no gh), isMe from the git identity', async () => {
  const { A, B } = await team();
  fs.writeFileSync(path.join(B, 'touch.txt'), 'x');
  await sync(B); await sync(A);
  const p = people(A, { refresh: true });
  assert.deepEqual(p.map((x) => x.login).sort(), ['alice', 'bob']);
  assert.equal(p.find((x) => x.login === 'alice').isMe, true);
  assert.equal(p.find((x) => x.login === 'bob').name, 'Bob Tran');
});

test('mentions: a web-app comment with @alice lands in Alice\'s Inbox (author = GitHub login)', async () => {
  const { A, bare, root, id } = await team();
  const gh = fakeGitHub(bare, root);
  const c = createClient({ repo: 'acme/reports', token: 't', fetch: gh.fetch });
  await c.append(id, 'comments', { op: 'add', anchor: { quote: 'Intro' }, text: '@alice from my phone' });
  const put = JSON.parse(Buffer.from(JSON.parse(gh.log.find((x) => x.method === 'PUT').body).content, 'base64').toString());
  assert.deepEqual(put.line.op.mentioned, ['alice']);
  await sync(A);
  const a = needsYou(A);
  assert.deepEqual(kinds(a), ['mention']);
  assert.equal(a.items[0].who.login, 'octo');
});

test('who-did-what: comments, replies and highlights in the hub payload carry who:{login, name, avatar}', async () => {
  const { A, B, id } = await team();
  comment(cf(B, id), { op: 'add', anchor: { quote: 'Some risk' }, text: 'from Bob', author: 'you' });
  const { applyToFile: highlight } = await import('../highlights-store.mjs');
  highlight(path.join(paths(B).report(id), 'highlights.json'), { op: 'add', anchor: { quote: 'Intro line' }, color: 'green' });
  await sync(B); await sync(A);
  // people cache as sync writes it with gh on: bob is a collaborator with an avatar; alice is me with a known login
  fs.writeFileSync(path.join(A, '.git', 'hub-people.json'), JSON.stringify({ at: new Date().toISOString(), meLogin: 'alice-gh', people: [{ login: 'bob', name: 'Bob Tran', avatar: 'https://avatars.example/bob.png', email: 'bob@example.com' }] }));
  const tid = loadComments(cf(A, id)).threads[0].id;
  comment(cf(A, id), { op: 'reply', threadId: tid, text: 'reply from Alice', author: 'you' });
  const { createHubServer } = await import('../serve-report.mjs');
  const srv = createHubServer(A, { live: false });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}/r/${id}/`;
  try {
    const c = await (await fetch(base + 'comments')).json();
    const [m1, m2] = c.threads[0].messages;
    assert.deepEqual(m1.who, { login: 'bob', name: 'Bob Tran', avatar: 'https://avatars.example/bob.png' });
    assert.deepEqual(m2.who, { login: 'alice-gh', name: 'Alice Ng', avatar: 'https://avatars.githubusercontent.com/alice-gh?s=64' });
    const h = await (await fetch(base + 'highlights')).json();
    assert.deepEqual(h.highlights[0].who, { login: 'bob', name: 'Bob Tran', avatar: 'https://avatars.example/bob.png' });
    const post = await (await fetch(base + 'comments', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'reply', threadId: tid, text: 'again', author: 'you' }) })).json();
    assert.equal(post.threads[0].messages.at(-1).who.login, 'alice-gh', 'POST answers carry who too');
    assert.ok(!('who' in JSON.parse(fs.readFileSync(cf(A, id), 'utf8')).threads[0].messages[0]), 'files are never changed');
  } finally { srv.close(); }
});
