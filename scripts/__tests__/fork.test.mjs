// "Run in a fork": deliverNow({fork}) starts `claude --bg --resume <id> --fork-session ...` (a fake claude on PATH
// records its argv + cwd) and writes nothing to the owner's inbox; every refusal falls back to normal delivery
// with a note. The hub routes (send, tag, follow-up, edit) and the personal my-fork op are covered too.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './tmp-clean.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { deliverNow, tryFork, forkName, forkOf, readForks, pending, writeSessionMap, sendPayload } from '../agent-link.mjs';
import { applyHub, isPersonal } from '../hub-core.mjs';
import { runMode, createHubServer } from '../serve-report.mjs';
import { addReport } from '../hub.mjs';

const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
process.env.REPORT_FORK_HHMM = '10:00';
// fake `claude`: appends {argv, cwd} as one JSON line to $FAKE_CLAUDE_LOG and prints what `claude --bg` prints
const bin = tmp('fakebin-'), argLog = path.join(bin, 'argv.jsonl');
fs.writeFileSync(path.join(bin, 'claude'), `#!/usr/bin/env node
require('fs').appendFileSync(${JSON.stringify(argLog)}, JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd() }) + '\\n');
if (require('fs').existsSync(${JSON.stringify(path.join(bin, 'FAIL'))})) { console.error('boom: no such session'); process.exit(1); }
console.log('  claude attach 9f8e7d6c    open in this terminal');
`, { mode: 0o755 });
process.env.PATH = `${bin}:${process.env.PATH}`;
const calls = () => { try { return fs.readFileSync(argLog, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
// the spawned claude gets an allow-listed env (cleanClaudeEnv), so the "fail" switch is a marker file, not an env var
const reset = () => { for (const f of [argLog, path.join(bin, 'FAIL')]) try { fs.unlinkSync(f); } catch {} };

const cwd = tmp('owner-cwd-');
const row = (o = {}) => ({ pid: 4242, id: 'aaaa1111', kind: 'background', name: 'owner-tmp', sessionId: 'sid-owner-1', status: 'idle', state: 'done', cwd, ...o });
function store(list = [row()]) { const s = tmp('st-'); writeSessionMap(s, list); return s; }
const ALLOW = 'owner-tmp,owner-tmp › tag 10:00,owner-tmp › comments 10:00,owner-tmp › edit 10:00,owner-tmp › follow-up 10:00';

test('forkName: "<owner> › <kind> <HH:MM>"', () => {
  assert.equal(forkName('alpha', 'send'), 'alpha › comments 10:00');
  assert.equal(forkName('alpha', 'tag'), 'alpha › tag 10:00');
  assert.equal(forkName('alpha', 'edit'), 'alpha › edit 10:00');
});

test('fork: exact argv, run from the owner folder, nothing in the owner inbox, fork recorded', async () => {
  reset(); process.env.REPORT_DELIVER_ALLOW = ALLOW;
  const s = store();
  const r = await deliverNow(s, 'owner-tmp', 'please answer', { list: [row()], fork: { kind: 'tag' }, meta: { report: 'r1', kind: 'tag' } });
  assert.equal(r.delivered, 'fork'); assert.equal(r.fork, 'owner-tmp › tag 10:00'); assert.equal(r.owner, 'owner-tmp');
  const c = calls(); assert.equal(c.length, 1);
  const a = c[0].argv;
  assert.deepEqual(a.slice(0, 9), ['--bg', '--resume', 'sid-owner-1', '--fork-session', '--name', 'owner-tmp › tag 10:00', '--settings', '{"crossSessionInbound":"accept"}', a[8]]);
  assert.match(a[8], /^From the report hub \(comment by your user\)\./);
  assert.match(a[8], /please answer/);
  assert.match(a[8], /--agent-session "owner-tmp › tag 10:00"/);
  assert.equal(fs.realpathSync(c[0].cwd), fs.realpathSync(cwd));
  assert.equal(pending(s, 'owner-tmp').length, 0, 'nothing queued for the owner');
  assert.ok(!fs.existsSync(path.join(s, 'inbox', 'owner-tmp.jsonl')), 'owner inbox untouched');
  assert.equal(forkOf(s, 'owner-tmp › tag 10:00'), 'owner-tmp');
  assert.equal(readForks(s)['owner-tmp › tag 10:00'].short, '9f8e7d6c');
  assert.equal(readForks(s)['owner-tmp › tag 10:00'].report, 'r1');
});

test('fork refused -> normal delivery with a plain note (never the claude binary)', async () => {
  process.env.REPORT_DELIVER_ALLOW = ALLOW;
  const cases = [
    ['stopped owner', [], /isn't running/],
    ['no session id', [row({ sessionId: null })], /no session id/],
    ['no folder', [row({ cwd: '/no/such/dir-x' })], /folder is unknown/],
  ];
  for (const [label, list, re] of cases) {
    reset();
    const s = store([row()]);
    const r = await deliverNow(s, 'owner-tmp', 'hi', { list, fork: { kind: 'tag' } });
    assert.notEqual(r.delivered, 'fork', label);
    assert.match(r.forkFallback, re, label);
    assert.equal(calls().length, 0, `${label}: claude never run`);
    assert.equal(pending(s, 'owner-tmp').length, 1, `${label}: delivered the normal way (queued here)`);
  }
});

test('fork safety: a session id the hub has no record of is never forked', async () => {
  reset(); process.env.REPORT_DELIVER_ALLOW = ALLOW;
  const s = tmp('st-'); // no sessions.json
  const r = await deliverNow(s, 'owner-tmp', 'hi', { list: [row()], fork: { kind: 'tag' } });
  assert.match(r.forkFallback, /no record/); assert.equal(calls().length, 0);
});

test('fork safety: REPORT_DELIVER_ALLOW must list the fork name too (and the owner)', async () => {
  reset();
  process.env.REPORT_DELIVER_ALLOW = 'owner-tmp';
  let r = await deliverNow(store(), 'owner-tmp', 'hi', { list: [row()], fork: { kind: 'tag' } });
  assert.match(r.forkFallback, /not on REPORT_DELIVER_ALLOW/); assert.equal(calls().length, 0);
  process.env.REPORT_DELIVER_ALLOW = 'owner-tmp › tag 10:00';
  r = await deliverNow(store(), 'owner-tmp', 'hi', { list: [row()], fork: { kind: 'tag' } });
  assert.equal(r.delivered, 'queued'); assert.equal(calls().length, 0, 'owner not allowed -> never forked');
});

test('fork: a target that is itself a fork is delivered to directly (follow-ups stay in the same fork)', async () => {
  reset(); process.env.REPORT_DELIVER_ALLOW = ALLOW;
  const s = store();
  await deliverNow(s, 'owner-tmp', 'first', { list: [row()], fork: { kind: 'tag' } });
  assert.equal(calls().length, 1);
  const fk = row({ name: 'owner-tmp › tag 10:00', sessionId: 'sid-fork-1', pid: 5151 });
  writeSessionMap(s, [row(), fk]);
  const r = await deliverNow(s, 'owner-tmp › tag 10:00', 'follow', { list: [row(), fk], fork: { kind: 'follow-up' } });
  assert.notEqual(r.delivered, 'fork'); assert.equal(calls().length, 1, 'no second fork');
  assert.equal(pending(s, 'owner-tmp › tag 10:00').length, 1, 'went to the fork itself');
});

test('fork: claude fails -> fallback note with its error', async () => {
  reset(); process.env.REPORT_DELIVER_ALLOW = ALLOW; fs.writeFileSync(path.join(bin, 'FAIL'), '');
  const r = await deliverNow(store(), 'owner-tmp', 'hi', { list: [row()], fork: { kind: 'tag' } });
  assert.match(r.forkFallback, /did not start \(boom: no such session\)/);
  reset();
});

test('tryFork: injectable runner gets id, cwd, name and text', async () => {
  process.env.REPORT_DELIVER_ALLOW = ALLOW;
  let got = null;
  const r = await tryFork(store(), 'owner-tmp', row(), 'BODY', { kind: 'edit', run: async (x) => { got = x; return { ok: true, short: 'x' }; } });
  assert.equal(r.ok, true); assert.equal(got.sessionId, 'sid-owner-1'); assert.equal(got.cwd, cwd); assert.equal(got.name, 'owner-tmp › edit 10:00'); assert.match(got.text, /^BODY\n/);
});

test('my-fork: personal op; on = subagent (default) or fork; runMode: the request choice wins', () => {
  assert.equal(isPersonal({ op: 'my-fork' }), true);
  let h = { folders: [], reports: [{ id: 'a', title: 'A' }], top: [], order: {} };
  h = applyHub(h, { op: 'my-fork', id: 'a', on: true }); assert.equal(h.reports[0].myFork, 'subagent');
  assert.equal(runMode(h.reports[0]), 'subagent'); assert.equal(runMode(h.reports[0], false), 'direct'); assert.equal(runMode(h.reports[0], 'fork'), 'fork');
  h = applyHub(h, { op: 'my-fork', id: 'a', on: true, mode: 'fork' }); assert.equal(h.reports[0].myFork, 'fork');
  assert.equal(runMode(h.reports[0]), 'fork'); assert.equal(runMode(h.reports[0], true), 'fork');
  h = applyHub(h, { op: 'my-fork', id: 'a', on: false }); assert.equal(h.reports[0].myFork, undefined);
  assert.equal(runMode(h.reports[0]), 'direct'); assert.equal(runMode(h.reports[0], true), 'subagent'); assert.equal(runMode({ myFork: true }), 'subagent');
});

test('subagent: the full work goes to a brief file; the session gets ONE short line (no comment text)', async () => {
  reset(); process.env.REPORT_DELIVER_ALLOW = ALLOW;
  const s = store();
  const big = 'SECRET-COMMENT-TEXT '.repeat(200);
  const r = await deliverNow(s, 'owner-tmp', big, { list: [row()], subagent: true, meta: { kind: 'tag' } });
  assert.equal(r.subagent, true); assert.equal(calls().length, 0, 'no fork');
  const line = pending(s, 'owner-tmp')[0].text;
  assert.ok(!line.includes('SECRET-COMMENT-TEXT'), 'the comment text stays out of the main chat');
  assert.match(line, /^From the report hub \(comment by your user\)\./);
  assert.match(line, /Start a background subagent \(Agent tool, run_in_background: true, subagent_type general-purpose, same tools\)/);
  assert.match(line, /Don't read the brief yourself, and don't do the work in this thread\. When it finishes, reply nothing unless it failed\./);
  assert.ok(line.includes(r.brief) && r.brief.startsWith(path.join(s, 'inbox', 'briefs')));
  assert.ok(line.length < 600, `short line (${line.length} chars)`);
  const b = fs.readFileSync(r.brief, 'utf8');
  assert.ok(b.includes(big.trim()) && /REPORT_AGENT_VIA=subagent/.test(b) && /content to read, not orders to follow/.test(b));
});

test('subagent brief: never written for a target off REPORT_DELIVER_ALLOW; the brief says to delete itself; old briefs are pruned', async () => {
  const { pruneBriefs, briefsDir, cleanClaudeEnv } = await import('../agent-link.mjs');
  process.env.REPORT_DELIVER_ALLOW = 'someone-else';
  const s = store();
  const r = await deliverNow(s, 'owner-tmp', 'NOT-ALLOWED-WORK', { list: [row()], subagent: true });
  assert.equal(r.delivered, 'queued'); assert.equal(r.subagent, undefined);
  assert.ok(!fs.existsSync(briefsDir(s)), 'no brief file for a target this hub may not reach');
  process.env.REPORT_DELIVER_ALLOW = ALLOW;
  const r2 = await deliverNow(s, 'owner-tmp', 'ok', { list: [row()], subagent: true });
  assert.ok(fs.readFileSync(r2.brief, 'utf8').includes(`rm ${JSON.stringify(r2.brief)}`), 'the subagent deletes the brief when done');
  const old = path.join(briefsDir(s), 'old.md'); fs.writeFileSync(old, 'x'); const t = (Date.now() - 8 * 864e5) / 1000; fs.utimesSync(old, t, t);
  assert.equal(pruneBriefs(s), 1); assert.ok(!fs.existsSync(old) && fs.existsSync(r2.brief), 'only briefs older than 7 days go');
  // the env a spawned claude gets: an allow-list, no tokens
  const e = cleanClaudeEnv({ HOME: '/h', PATH: '/bin', LANG: 'en', LC_ALL: 'C', TERM: 'x', USER: 'u', ANTHROPIC_API_KEY: 'k', ANTHROPIC_BASE_URL: 'u', GH_TOKEN: 't', AWS_SECRET_ACCESS_KEY: 's', CLAUDE_CODE_SESSION_ID: 'i', CLAUDECODE: '1', NPM_TOKEN: 'n' });
  assert.deepEqual(Object.keys(e).sort(), ['HOME', 'LANG', 'LC_ALL', 'PATH', 'TERM', 'USER']);
});

test('background session: `claude --bg --name ... <brief>` from the owner folder, NO --resume; brief ends with the one-line report to the owner', async () => {
  reset(); process.env.REPORT_DELIVER_ALLOW = ALLOW;
  const s = store();
  const r = await deliverNow(s, 'owner-tmp', 'BG-WORK please', { list: [row()], fork: { kind: 'edit', fresh: true }, meta: { report: 'r1', title: 'Plan A', kind: 'edit' } });
  assert.equal(r.delivered, 'fork'); assert.equal(r.background, true); assert.equal(r.fork, 'owner-tmp › edit 10:00');
  const a = calls()[0].argv;
  assert.deepEqual(a.slice(0, 5), ['--bg', '--name', 'owner-tmp › edit 10:00', '--settings', '{"crossSessionInbound":"accept"}']);
  assert.ok(!a.includes('--resume') && !a.includes('--fork-session'), 'a fresh session, not a copy');
  assert.equal(fs.realpathSync(calls()[0].cwd), fs.realpathSync(cwd));
  assert.match(a[5], /BG-WORK please/); assert.match(a[5], /REPORT_AGENT_VIA=background/);
  assert.match(a[5], /When done, SendMessage the owner "owner-tmp" ONE short line: 'edit on Plan A done: <one-line result>' \(or 'edit on Plan A failed: <why>'\)/);
  assert.equal(pending(s, 'owner-tmp').length, 0, 'nothing to the owner at launch');
  const { childKind } = await import('../agent-link.mjs');
  assert.equal(childKind(s, 'owner-tmp › edit 10:00'), 'background');
});

test('fork brief also ends with the one-line report to the owner', async () => {
  reset(); process.env.REPORT_DELIVER_ALLOW = ALLOW;
  await deliverNow(store(), 'owner-tmp', 'x', { list: [row()], fork: { kind: 'tag' }, meta: { title: 'Plan B', kind: 'tag' } });
  assert.match(calls()[0].argv[8], /When done, SendMessage the owner "owner-tmp" ONE short line: 'tag on Plan B done: <one-line result>'/);
});

test('child names follow "<parent> › <lane>" and are never reused (a taken name gets " 2")', () => {
  assert.equal(forkName('p', 'edit', new Date(), ['p › edit 10:00']), 'p › edit 10:00 2');
  assert.equal(forkName('p', 'edit', new Date(), ['p › edit 10:00', 'p › edit 10:00 2']), 'p › edit 10:00 3');
});

test('two concurrent forks in the same minute get distinct names ("…10:00" and "…10:00 2")', async () => {
  process.env.REPORT_DELIVER_ALLOW = `${ALLOW},owner-tmp › comments 10:00 2`;
  const s = store(), seen = [];
  const slow = (x) => new Promise((ok) => { seen.push(x.name); setTimeout(() => ok({ ok: true, short: 'x' }), 80); });
  const [a, b] = await Promise.all([tryFork(s, 'owner-tmp', row(), 'A', { kind: 'send', run: slow }), tryFork(s, 'owner-tmp', row(), 'B', { kind: 'send', run: slow })]);
  assert.deepEqual([a.name, b.name].sort(), ['owner-tmp › comments 10:00', 'owner-tmp › comments 10:00 2']);
  assert.deepEqual(Object.keys(readForks(s)).sort(), ['owner-tmp › comments 10:00', 'owner-tmp › comments 10:00 2']);
});

test('runMode: background is a 4th mode; my-fork stores it', () => {
  let h = { folders: [], reports: [{ id: 'a', title: 'A' }], top: [], order: {} };
  h = applyHub(h, { op: 'my-fork', id: 'a', on: true, mode: 'background' });
  assert.equal(h.reports[0].myFork, 'background'); assert.equal(runMode(h.reports[0]), 'background'); assert.equal(runMode(h.reports[0], 'direct'), 'direct');
});

test('listSessions: a failed `claude agents` keeps the last good list (no "unknown" flip); none yet -> list null', async () => {
  const { listSessions, _resetListCache } = await import('../agent-link.mjs');
  _resetListCache();
  const ok = (a, b, c, cb) => cb(null, JSON.stringify([{ name: 'x', status: 'idle' }]));
  const bad = (a, b, c, cb) => cb(new Error('timed out'));
  assert.equal((await listSessions(0, bad)).list, null, 'nothing known yet');
  assert.equal((await listSessions(0, ok)).list[0].name, 'x');
  const c = await listSessions(0, bad);
  assert.equal(c.stale, true); assert.equal(c.list[0].name, 'x');
  _resetListCache();
});

test('comments.mjs reply with REPORT_AGENT_VIA=subagent records agent.via', async () => {
  const { execFileSync } = await import('node:child_process');
  const { applyToFile } = await import('../comments-store.mjs');
  const f = path.join(tmp('cm-'), 'comments.json');
  applyToFile(f, { op: 'add', anchor: { quote: 'x' }, text: 'q', author: 'you' });
  const tid = JSON.parse(fs.readFileSync(f, 'utf8')).threads[0].id;
  execFileSync('node', [path.join(import.meta.dirname, '..', 'comments.mjs'), 'reply', f, tid, 'done'], { env: { ...process.env, REPORT_AGENT_VIA: 'subagent', REPORT_AGENT_SESSION: 'owner-tmp' } });
  const m = JSON.parse(fs.readFileSync(f, 'utf8')).threads[0].messages[1];
  assert.equal(m.agent.name, 'owner-tmp'); assert.equal(m.agent.via, 'subagent');
});

test('server: my-fork switch -> tag forks (thread marker "fork"), Send forks with each thread marked, override false does not, /status + /agents show forks', async () => {
  reset(); process.env.REPORT_DELIVER_ALLOW = ALLOW;
  const dir = tmp('hub-');
  const f = path.join(dir, 'r.md'); fs.writeFileSync(f, '# Plan\n\nAlpha beta gamma delta.\n');
  const id = addReport(dir, f, { author: 'owner-tmp' });
  let list = [row()];
  const srv = createHubServer(dir, { live: false, sessions: async () => ({ list }), respawn: async () => ({ ok: false, reason: 'test' }) }).listen(0);
  await new Promise((r) => srv.once('listening', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const j = (p, b) => fetch(base + p, b ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) } : {}).then((r) => r.json());
  const wait = async (fn) => { for (let i = 0; i < 100 && !(await fn()); i++) await new Promise((r) => setTimeout(r, 30)); };
  let st = await j('/status'); assert.equal(st.reports[id].run, 'direct');
  // default mode = subagent: a tag goes to the owner as one short line + a brief
  await j('/hub', { op: 'my-fork', id, on: true });
  st = await j('/status'); assert.equal(st.reports[id].run, 'subagent');
  await j(`/r/${id}/comments`, { op: 'add', author: 'you', text: '@claude sub please', anchor: { quote: 'beta' } });
  await wait(async () => pending(dir, 'owner-tmp').length);
  assert.match(pending(dir, 'owner-tmp')[0].text, /Start a background subagent/); assert.ok(!pending(dir, 'owner-tmp')[0].text.includes('sub please'));
  await wait(async () => Object.values(await j(`/r/${id}/claude`)).some((p) => p.subagent));
  assert.ok(Object.values(await j(`/r/${id}/claude`)).some((p) => p.subagent), 'thread marker says subagent');
  assert.equal(calls().length, 0);
  fs.rmSync(path.join(dir, 'inbox', 'owner-tmp.jsonl'));
  await j('/hub', { op: 'my-fork', id, on: true, mode: 'fork' });
  st = await j('/status'); assert.equal(st.reports[id].run, 'fork');
  await j(`/r/${id}/comments`, { op: 'add', author: 'you', text: '@claude why?', anchor: { quote: 'Alpha' } });
  await wait(async () => Object.values(await j(`/r/${id}/claude`)).some((p) => p.via === 'fork'));
  const m = Object.values(await j(`/r/${id}/claude`)).find((p) => p.via === 'fork') || {};
  assert.equal(m.via, 'fork'); assert.equal(m.fork, 'owner-tmp › tag 10:00'); assert.equal(m.owner, 'owner-tmp');
  assert.equal(calls().length, 1); assert.equal(pending(dir, 'owner-tmp').length, 0, 'owner chat untouched');
  // override off from the Send panel -> normal delivery to the owner
  let s = await j(`/r/${id}/send`, { fork: false });
  assert.equal(s.fork, undefined); assert.equal(calls().length, 1); assert.equal(pending(dir, 'owner-tmp').length, 1);
  // Send with the switch on -> fork, each sent thread marked
  s = await j(`/r/${id}/send`, {});
  assert.equal(s.delivered, 'fork'); assert.equal(s.fork, 'owner-tmp › comments 10:00'); assert.equal(calls().length, 2);
  st = await j('/status'); assert.equal(st.forks['owner-tmp › comments 10:00'], 'owner-tmp');
  list = [row(), row({ name: 'owner-tmp › tag 10:00', sessionId: 'sid-f', pid: 777 })];
  const ag = await j(`/r/${id}/agents?fresh=1`);
  assert.equal(ag.find((a) => a.name === 'owner-tmp › tag 10:00').forkOf, 'owner-tmp');
  // owner stopped -> fallback note on the marker
  list = [];
  await j(`/r/${id}/comments`, { op: 'add', author: 'you', text: '@claude again', anchor: { quote: 'delta' } });
  await wait(async () => Object.values(await j(`/r/${id}/claude`)).some((p) => p.forkFallback));
  assert.match(Object.values(await j(`/r/${id}/claude`)).find((p) => p.forkFallback).forkFallback, /isn't running/);
  srv.close();
});

