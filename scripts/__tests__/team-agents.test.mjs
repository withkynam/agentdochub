// Agent sessions in a team: two people on two simulated machines (clones of a local bare repo, own git identity
// and machine id). You can only address YOUR OWN agent sessions; anyone else's tag is a mention of that person.
// Agent sessions are simulated (sync's `agents` option); a delivery = the inbox of the delivering store.
import test from 'node:test';
import assert from 'node:assert/strict';
import './tmp-clean.mjs'; // removes this file's temp dirs on exit
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-agents-'));
fs.writeFileSync(path.join(tmp, 'gitconfig'), '[init]\n\tdefaultBranch = main\n');
process.env.GIT_CONFIG_GLOBAL = path.join(tmp, 'gitconfig');
process.env.GIT_CONFIG_NOSYSTEM = '1';
process.env.REPORT_TEAM_SYNC = 'off';
process.env.REPORT_TEAM_GH = 'off';
process.env.REPORT_TEAM_AGENTS = 'off';
process.env.REPORT_MACHINE_ID = 'unused';

const { init, join, sync, footer } = await import('../team.mjs');
const { addReport } = await import('../hub.mjs');
const { paths, loadHub } = await import('../hub-store.mjs');
const { applyToFile: comment, load: loadComments } = await import('../comments-store.mjs');
const { pending } = await import('../agent-link.mjs');
const { needsYou } = await import('../needs-you.mjs');
const TA = await import('../team-agents.mjs');

const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const ALICE_AGENTS = [{ name: 'alice-agent', state: 'idle', kind: 'background' }];
const BOB_AGENTS = [{ name: 'Bob Agent › backend', state: 'busy', kind: 'background' }];
let n = 0;
async function team() {
  const root = path.join(tmp, `c${++n}`);
  const bare = path.join(root, 'remote.git');
  fs.mkdirSync(bare, { recursive: true });
  git(bare, 'init', '-q', '--bare', '-b', 'main');
  const A = path.join(root, 'A');
  fs.mkdirSync(A);
  git(A, 'init', '-q', '-b', 'main');
  git(A, 'config', 'user.name', 'Alice Ng'); git(A, 'config', 'user.email', 'alice@example.com'); git(A, 'config', 'hub.machine', 'mac-alice');
  const md = path.join(root, 'r.md');
  fs.writeFileSync(md, '# Plan\n\nIntro line.\n\n## Risks\n\nSome risk here.\n');
  const id = addReport(A, md, { title: 'Plan', owner: 'alice-agent' });
  assert.equal(init(A, bare).error, null);
  const B = path.join(root, 'B');
  await join(bare, { dir: B, configure: false });
  git(B, 'config', 'user.name', 'Bob Tran'); git(B, 'config', 'user.email', 'bob@example.com'); git(B, 'config', 'hub.machine', 'mac-bob');
  await sync(A, { agents: ALICE_AGENTS });
  await sync(B, { agents: BOB_AGENTS });
  await sync(A, { agents: ALICE_AGENTS });
  return { root, bare, A, B, id };
}
const cf = (dir, id) => path.join(paths(dir).report(id), 'comments.json');
const say = (dir, id, text, extra = {}) => { const d = comment(cf(dir, id), { op: 'add', anchor: { quote: 'Some risk' }, text, author: 'you', ...extra }); return d.threads[d.threads.length - 1]; };
const inboxCount = (...dirs) => dirs.reduce((s, d) => s + pending(d, 'alice-agent').length + pending(d, 'Bob Agent › backend').length, 0);

test('agents: the report records where its agent session runs; presence shows its status to a teammate (display only, no paths)', async () => {
  const { A, B, id } = await team();
  const r = loadHub(B).reports.find((x) => x.id === id);
  assert.equal(r.ownerMachine, 'mac-alice');
  assert.equal(r.ownerPerson.login, 'alice');
  const p = TA.agentPresence(B, r);
  assert.deepEqual([p.person.login, p.state, p.agent], ['alice', 'online', 'idle']);
  const g = TA.teamAgents(B);
  assert.ok(g.find((x) => x.person.login === 'bob').isMe);
  assert.deepEqual(g.find((x) => x.person.login === 'alice').agents.map((a) => [a.name, a.label, a.online]), [['alice-agent', 'alice-agent (Alice)', true]]);
  assert.doesNotMatch(fs.readFileSync(path.join(B, 'presence', 'mac-alice.json'), 'utf8'), /\/Users\/|sessionId|cwd/);
});

test('agents: Alice tags @claude -> only Alice\'s machine delivers to Alice\'s agent; Bob\'s sync of that op delivers nothing', async () => {
  const { A, B, id } = await team();
  const t = say(A, id, '@claude what is the risk?');
  const d = TA.routeLocal(A, id, t.id); // what Alice's hub does when she posts it
  assert.equal(d.delivered, true);
  const msg = pending(A, 'alice-agent');
  assert.equal(msg.length, 1);
  assert.match(msg[0].text, /^@claude was tagged on a report comment\. Reply there\./);
  assert.equal(TA.routeLocal(A, id, t.id).delivered, false, 'once');
  const sa = await sync(A, { agents: ALICE_AGENTS });
  const sb = await sync(B, { agents: BOB_AGENTS });
  assert.deepEqual([sa.routed.length, sb.routed.length], [0, 0], 'sync never delivers');
  assert.equal(inboxCount(B), 0, 'nothing delivered on Bob\'s machine');
  assert.ok(loadComments(cf(B, id)).threads.some((x) => x.id === t.id), 'Bob sees it as a normal comment');
  assert.equal(needsYou(B).items.filter((i) => i.kind === 'mention').length, 0, 'not a mention of Bob');
});

test('agents: Bob writes @claude on Alice\'s report -> nothing is delivered anywhere; it is a mention of Alice (her Inbox)', async () => {
  const { A, B, id } = await team();
  const t = say(B, id, '@claude please check the risk');
  const d = TA.routeLocal(B, id, t.id);
  assert.deepEqual([d.delivered, d.reason, d.mention], [false, 'not your agent', 'alice']);
  await sync(B, { agents: BOB_AGENTS }); await sync(A, { agents: ALICE_AGENTS });
  assert.equal(inboxCount(A, B), 0);
  const items = needsYou(A).items.filter((i) => i.kind === 'mention');
  assert.equal(items.length, 1);
  assert.deepEqual([items[0].who.name, items[0].via, items[0].forMe], ['Bob Tran', 'agent-tag', true]);
});

test('agents: Bob writes @alice/alice-agent -> not delivered; a mention of Alice. Bob mentions @alice -> Alice\'s Inbox', async () => {
  const { A, B, id } = await team();
  const t1 = say(B, id, '@alice/alice-agent can your agent look?');
  assert.equal(TA.routeLocal(B, id, t1.id).delivered, false);
  assert.deepEqual(loadComments(cf(B, id)).threads.find((x) => x.id === t1.id).messages[0].mentioned, ['alice']);
  say(B, id, '@alice FYI');
  await sync(B, { agents: BOB_AGENTS }); await sync(A, { agents: ALICE_AGENTS });
  assert.equal(TA.routeLocal(A, id, t1.id).delivered, false, 'Alice\'s hub does not deliver a tag Bob wrote');
  assert.equal(inboxCount(A, B), 0);
  const ms = needsYou(A).items.filter((i) => i.kind === 'mention');
  assert.equal(ms.length, 2);
  assert.ok(ms.every((i) => i.who.name === 'Bob Tran' && i.forMe));
});

test('agents: tagging my own other session (@me/agent, or lane 6\'s op.agent) on my machine is delivered', async () => {
  const { B, id } = await team();
  const t = say(B, id, '@bob/bob-agent-backend look at this');
  assert.equal(TA.routeLocal(B, id, t.id).delivered, true);
  const t2 = say(B, id, 'second', { agent: 'Bob Agent › backend' });
  assert.equal(TA.routeLocal(B, id, t2.id).delivered, true);
  assert.equal(pending(B, 'Bob Agent › backend').length, 2);
});

test('agents: a reply written by an agent records which session (and whose) wrote it', async () => {
  const { A, B, id } = await team();
  const t = say(A, id, '@claude hi');
  process.env.CLAUDE_SESSION_NAME = 'alice-agent';
  comment(cf(A, id), { op: 'reply', threadId: t.id, text: 'Hello.', author: 'claude' });
  delete process.env.CLAUDE_SESSION_NAME;
  await sync(A, { agents: ALICE_AGENTS }); await sync(B, { agents: BOB_AGENTS });
  const rep = loadComments(cf(B, id)).threads.find((x) => x.id === t.id).messages[1];
  assert.deepEqual(rep.agent, { kind: 'agent', name: 'alice-agent', person: 'alice', personName: 'Alice Ng', machine: 'mac-alice' });
});

test('footer: one call with repo, sync state, people online, me, my agents; local store says "Not shared"', async () => {
  const { A } = await team();
  git(A, 'config', 'hub.pagesRepo', 'acme/reports');
  const f = await footer(A, { agents: [{ name: 'a1', state: 'busy' }, { name: 'a2', state: 'idle' }, { name: 'a3', state: 'blocked' }] });
  assert.equal(f.local, false);
  assert.deepEqual([f.repo.slug, f.repo.url, f.repo.branch], ['acme/reports', 'https://github.com/acme/reports', 'main']);
  assert.equal(f.sync.state, 'synced');
  assert.ok(f.sync.lastSync);
  assert.deepEqual([f.me.name, f.me.initials], ['Alice Ng', 'AN']);
  assert.deepEqual([f.myAgents.busy, f.myAgents.idle, f.myAgents.waiting, f.myAgents.total], [1, 1, 1, 3]);
  const bob = f.people.find((p) => p.login === 'bob');
  assert.deepEqual([bob.state, bob.agents.live, bob.agents.busy], ['online', 1, 1]);
  assert.ok(f.people.find((p) => p.login === 'alice').isMe);
  const local = fs.mkdtempSync(path.join(tmp, 'local-'));
  const lf = await footer(local, { agents: [] });
  assert.deepEqual([lf.local, lf.label, lf.action], [true, 'Not shared', 'Set up team']);
});
