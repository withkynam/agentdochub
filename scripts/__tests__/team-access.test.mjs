// "Me" from gh in every store, "the team" = the PROJECT repo's collaborators (with avatars), and "Give the team
// access": the diff between project and reports-repo collaborators; invites / removals only on an explicit call.
// GitHub is a fake `gh` (fake-gh.mjs) over a JSON state file; every call is logged.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './tmp-clean.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { makeFakeGh } from './fake-gh.mjs';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rk-access-'));
fs.writeFileSync(path.join(tmp, 'gitconfig'), '[init]\n\tdefaultBranch = main\n[user]\n\tname = alex\n\temail = alex@example.com\n');
process.env.GIT_CONFIG_GLOBAL = path.join(tmp, 'gitconfig');
process.env.GIT_CONFIG_NOSYSTEM = '1';
process.env.REPORT_TEAM_SYNC = 'off';
process.env.REPORT_TEAM_AGENTS = 'off';
process.env.REPORT_MACHINE_ID = 'test-m';
delete process.env.REPORT_TEAM_GH; // this file talks to the FAKE gh only
process.env.REPORT_PROJECT_REPO = 'acme/project';

const AV = (l) => `https://avatars.githubusercontent.com/u/${l.length}?v=4`;
const col = (...ls) => ls.map((login) => ({ login, avatar_url: AV(login), type: 'User' }));
let n = 0;
function setup(state) {
  const box = path.join(tmp, `c${++n}`);
  const gh = makeFakeGh(path.join(box, 'gh'), state);
  process.env.REPORT_GH_BIN = gh.bin;
  process.env.FAKE_GH_STATE = path.join(box, 'gh', 'state.json');
  process.env.FAKE_GH_LOG = path.join(box, 'gh', 'log.jsonl');
  return { box, gh };
}
const baseState = () => ({
  user: { login: 'alexdev', name: 'Alex', avatar_url: AV('alexdev') },
  users: { alice: { name: 'Alice Ng' }, bob: { name: 'Bob Tran' } },
  repos: {
    'acme/project': { collaborators: col('alexdev', 'alice', 'bob', 'carol'), contributors: col('alexdev', 'alice') },
    'acme/reports': { collaborators: col('alexdev', 'alice', 'dave'), invitations: [{ invitee: { login: 'carol' } }] },
  },
});
const { people, whoAmI, reportPerson, cacheFile } = await import('../people.mjs');
const access = await import('../team-access.mjs');
const { addReport } = await import('../hub.mjs');
const { loadHub } = await import('../hub-store.mjs');

function localStore(box) { const d = path.join(box, 'local'); fs.mkdirSync(d, { recursive: true }); return d; }
function teamStore(box) {
  const d = path.join(box, 'team'); fs.mkdirSync(d, { recursive: true });
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: d });
  execFileSync('git', ['remote', 'add', 'origin', 'https://github.com/acme/reports.git'], { cwd: d });
  return d;
}

test('people: a LOCAL store gets "me" from gh (login + avatar) and the project collaborators, not an email guess', () => {
  const { box } = setup(baseState());
  const dir = localStore(box);
  const list = people(dir, { refresh: true });
  assert.equal(list[0].login, 'alexdev', 'me first');
  assert.equal(list[0].isMe, true);
  assert.equal(list[0].avatar, AV('alexdev'));
  assert.deepEqual(list.map((p) => p.login).sort(), ['alexdev', 'alice', 'bob', 'carol']);
  assert.ok(list.every((p) => p.avatar), 'every project person has a GitHub avatar');
  assert.equal(list.find((p) => p.login === 'alice').name, 'Alice Ng');
  assert.ok(!list.some((p) => p.login === 'alex'), 'no person guessed from my git email');
  assert.equal(whoAmI(dir).login, 'alexdev');
  assert.ok(fs.existsSync(cacheFile(dir)) && cacheFile(dir).endsWith('.hub-people.json'), 'local store cache file');
});

test('people: cached 10 min (no gh calls inside the window); at most 30 name lookups', () => {
  const st = baseState();
  st.repos['acme/project'].collaborators = col('alexdev', ...Array.from({ length: 40 }, (_, i) => `p${i}`));
  const { box, gh } = setup(st);
  const dir = localStore(box);
  people(dir, { refresh: true });
  const lookups = gh.log().filter((a) => /^users\//.test(a[1])).length;
  assert.ok(lookups <= 30, `${lookups} lookups`);
  gh.clearLog();
  people(dir);
  assert.equal(gh.log().length, 0, 'served from the cache');
});

test('people: collaborators not readable (no push access) -> contributors; gh missing -> git identity only', () => {
  const st = baseState(); st.repos['acme/project'].denyCollaborators = true;
  const { box } = setup(st);
  assert.deepEqual(people(localStore(box), { refresh: true }).map((p) => p.login).sort(), ['alexdev', 'alice']);
  process.env.REPORT_GH_BIN = path.join(box, 'no-such-gh');
  const d2 = path.join(box, 'local2'); fs.mkdirSync(d2);
  const l2 = people(d2, { refresh: true });
  assert.equal(whoAmI(d2).login, null, 'no gh: no login');
  assert.ok(l2.length === 0 || l2.every((p) => !p.avatar));
});

test('people: a report whose person was guessed from my git email resolves to my GitHub login (filter matches)', () => {
  const { box } = setup(baseState());
  const dir = localStore(box);
  people(dir, { refresh: true });
  const md = path.join(box, 'r.md'); fs.writeFileSync(md, '# R\n\nHi.\n');
  const id = addReport(dir, md, { author: 'me' });
  const r = loadHub(dir).reports.find((x) => x.id === id);
  assert.equal(reportPerson(dir, r).login, 'alexdev', 'local report = me');
  const old = { ...r, ownerPerson: { name: 'alex', email: 'alex@example.com', login: 'alex' } };
  assert.equal(reportPerson(dir, old).login, 'alexdev', 'old email guess -> gh login');
  const theirs = { ...r, ownerPerson: { name: 'Alice Ng', login: 'alice' } };
  assert.equal(reportPerson(dir, theirs).login, 'alice', 'someone else stays themselves');
});

test('identity: a local store inside someone else\'s git repo never takes that repo\'s identity (gh, else global git)', async (t) => {
  const { box } = setup(baseState());
  const { identity, resetIdentityCache } = await import('../oplog.mjs');
  const parent = path.join(box, 'someone-elses-repo');
  fs.mkdirSync(parent); execFileSync('git', ['init', '-q'], { cwd: parent });
  execFileSync('git', ['config', 'user.name', 'Parent Person'], { cwd: parent }); execFileSync('git', ['config', 'user.email', 'parent@example.com'], { cwd: parent });
  const dir = path.join(parent, 'reports'); fs.mkdirSync(dir);
  const prevHub = process.env.REPORT_HUB_DIR;
  process.env.REPORT_HUB_DIR = dir; // the configured store, still empty (no hub.json yet): the first op must not borrow the parent's identity
  t.after(() => { if (prevHub === undefined) delete process.env.REPORT_HUB_DIR; else process.env.REPORT_HUB_DIR = prevHub; });
  resetIdentityCache();
  const before = identity(dir);
  assert.deepEqual(identity(path.join(dir, 'reports', 'x')), before, 'a report folder inside the store: same identity');
  assert.deepEqual([before.name, before.email], ['alex', 'alex@example.com'], 'global git config, not the parent repo');
  people(dir, { refresh: true }); // writes the gh identity into the local store's cache
  resetIdentityCache();
  const after = identity(dir);
  assert.equal(after.name, 'Alex', 'name from gh');
  assert.equal(after.gh, 'alexdev');
  assert.equal(after.email, 'alex@example.com', 'email stays the global one (older comments stay mine)');
  assert.notEqual(after.name, 'Parent Person');
});

test('access: diff = project collaborators missing from the reports repo, pending invites, and people who left; me excluded', () => {
  const { box, gh } = setup(baseState());
  const dir = teamStore(box);
  const d = access.accessDiff(dir);
  assert.equal(d.error, undefined, d.error);
  assert.deepEqual([d.project, d.reports], ['acme/project', 'acme/reports']);
  assert.deepEqual(d.missing.map((p) => p.login), ['bob']);
  assert.deepEqual(d.pending.map((p) => p.login), ['carol']);
  assert.deepEqual(d.extra.map((p) => p.login), ['dave']);
  assert.ok(gh.log().every((a) => !a.includes('-X')), 'looking never changes anything');
});

test('access: invite only on an explicit call, only the named missing people, with push access', () => {
  const { box, gh } = setup(baseState());
  const dir = teamStore(box);
  gh.clearLog();
  const res = access.invite(dir, ['bob', 'eve', 'alice', 'dave']);
  const writes = gh.log().filter((a) => a.includes('-X'));
  assert.deepEqual(writes, [['api', '-X', 'PUT', 'repos/acme/reports/collaborators/bob', '-f', 'permission=push']]);
  assert.deepEqual(res.map((r) => [r.login, r.ok]), [['bob', true], ['eve', false], ['alice', false], ['dave', false]]);
  assert.match(res[1].error, /not a project collaborator missing/);
  const after = access.accessDiff(dir);
  assert.deepEqual(after.missing, []);
  assert.deepEqual(after.pending.map((p) => p.login).sort(), ['bob', 'carol']);
});

test('access: lists are read page by page: 150 project collaborators never show real teammates as removable', () => {
  const st = baseState();
  const many = Array.from({ length: 150 }, (_, i) => `m${String(i).padStart(3, '0')}`);
  st.repos['acme/project'].collaborators = col('alexdev', ...many);
  st.repos['acme/reports'].collaborators = col('alexdev', ...many.slice(120), 'dave'); // m120..m149 are on page 2 of the project
  const { box } = setup(st);
  const d = access.accessDiff(teamStore(box));
  assert.deepEqual(d.extra.map((p) => p.login), ['dave'], 'only dave (m120..m149 are project collaborators on page 2)');
  assert.equal(d.missing.length, 120);
});

test('access: never offers removing me, the repo owner or an admin; without a known "me", no removals at all', () => {
  const st = baseState();
  st.repos['acme/reports'].collaborators = [
    ...col('alexdev', 'alice', 'dave'),
    { login: 'erin', avatar_url: null, permissions: { admin: true } }, // an org admin
    { login: 'frank', avatar_url: null, role_name: 'admin' },
  ];
  const { box, gh } = setup(st);
  const dir = teamStore(box);
  const d = access.accessDiff(dir);
  assert.deepEqual(d.extra.map((p) => p.login), ['dave']);
  for (const l of ['alexdev', 'erin', 'frank']) assert.equal(access.removeAccess(dir, l).ok, false, l);
  assert.equal(gh.log().filter((a) => a.includes('DELETE')).length, 0);
  // gh not signed in: "me" unknown -> nothing is removable, with a plain note
  const s2 = gh.state(); s2.user = null; gh.set(s2);
  const box2 = path.join(box, 'nouser'); fs.mkdirSync(box2);
  const d2 = access.accessDiff(teamStore(box2));
  assert.deepEqual(d2.extra, []);
  assert.match(d2.note, /Removals are off until gh knows who you are/);
});

test('access: remove only someone who has access but isn\'t a project collaborator; GitHub refusals are plain words', () => {
  const { box, gh } = setup(baseState());
  const dir = teamStore(box);
  assert.equal(access.removeAccess(dir, 'alice').ok, false, 'a project collaborator is never removed here');
  assert.equal(gh.log().filter((a) => a.includes('DELETE')).length, 0);
  const r = access.removeAccess(dir, 'dave');
  assert.equal(r.ok, true);
  assert.deepEqual(access.accessDiff(dir).extra, []);
  const st = gh.state(); st.repos['acme/reports'].denyWrite = true; gh.set(st);
  const r2 = access.invite(dir, ['bob']);
  assert.equal(r2[0].ok, false);
  assert.match(r2[0].error, /need admin access/);
  assert.doesNotMatch(r2[0].error, /HTTP|gh:/);
});

test('access: no project repo / not a team store -> a plain message, no gh write', () => {
  const { box, gh } = setup(baseState());
  const prev = process.env.REPORT_PROJECT_REPO;
  try {
    assert.match(access.accessDiff(localStore(box)).error, /not shared yet/);
    delete process.env.REPORT_PROJECT_REPO;
    process.env.REPORT_GH_BIN = gh.bin;
    const d = access.accessDiff(teamStore(box));
    if (d.error) assert.match(d.error, /project repo|Can't read/);
  } finally { process.env.REPORT_PROJECT_REPO = prev; }
  assert.equal(gh.log().filter((a) => a.includes('-X')).length, 0);
});

test('access: hub routes - GET shows the diff; POST invite/remove need the hub\'s own origin + JSON', async () => {
  const { box, gh } = setup(baseState());
  const dir = teamStore(box);
  const { createHubServer } = await import('../serve-report.mjs');
  const srv = createHubServer(dir, { live: false, sessions: async () => ({ list: [] }) });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port, base = `http://127.0.0.1:${port}`;
  const req = (p, { method = 'GET', headers = {}, body } = {}) => new Promise((ok, no) => {
    const r = http.request({ host: '127.0.0.1', port, path: p, method, headers }, (res) => { let s = ''; res.on('data', (c) => { s += c; }); res.on('end', () => ok({ status: res.statusCode, json: s ? JSON.parse(s) : null })); });
    r.on('error', no); if (body) r.write(body); r.end();
  });
  try {
    const d = await req('/team/access');
    assert.deepEqual(d.json.missing.map((p) => p.login), ['bob']);
    const token = d.json.confirm.invite;
    const body = JSON.stringify({ logins: ['bob'], token });
    const J = { 'content-type': 'application/json', origin: base };
    assert.equal((await req('/team/access/invite', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://evil.example' }, body })).status, 403);
    assert.equal((await req('/team/access/invite', { method: 'POST', headers: { 'content-type': 'text/plain' }, body })).status, 415);
    // server-side confirm: no token / a made-up token / a token for other names / a remove token -> 409, nothing written
    assert.equal((await req('/team/access/invite', { method: 'POST', headers: J, body: JSON.stringify({ logins: ['bob'] }) })).status, 409);
    assert.equal((await req('/team/access/invite', { method: 'POST', headers: J, body: JSON.stringify({ logins: ['bob'], token: 'f'.repeat(32) }) })).status, 409);
    const d2 = await req('/team/access');
    assert.equal((await req('/team/access/invite', { method: 'POST', headers: J, body: JSON.stringify({ logins: ['bob', 'eve'], token: d2.json.confirm.invite }) })).status, 409, 'names must match exactly');
    assert.equal((await req('/team/access/invite', { method: 'POST', headers: J, body: JSON.stringify({ logins: ['bob'], token: d2.json.confirm.remove.dave }) })).status, 409, 'a remove token cannot invite');
    assert.equal(gh.log().filter((a) => a.includes('-X')).length, 0, 'nothing invited by refused requests');
    const ok = await req('/team/access/invite', { method: 'POST', headers: J, body });
    assert.equal(ok.status, 200);
    assert.deepEqual(ok.json.results.map((r) => [r.login, r.ok]), [['bob', true]]);
    assert.equal((await req('/team/access/invite', { method: 'POST', headers: J, body })).status, 409, 'a token works once');
    const d3 = await req('/team/access');
    assert.equal((await req('/team/access/remove', { method: 'POST', headers: J, body: JSON.stringify({ login: 'dave' }) })).status, 409);
    assert.equal(gh.log().filter((a) => a.includes('DELETE')).length, 0);
    const rm = await req('/team/access/remove', { method: 'POST', headers: J, body: JSON.stringify({ login: 'dave', token: d3.json.confirm.remove.dave }) });
    assert.equal(rm.json.results[0].ok, true);
    assert.deepEqual(rm.json.extra, []);
  } finally { srv.close(); }
});
