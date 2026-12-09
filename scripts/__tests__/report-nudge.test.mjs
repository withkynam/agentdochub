import './tmp-clean.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { addReport } from '../hub.mjs';
import { hubOp } from '../hub-store.mjs';
import { pushInbox, pending } from '../agent-link.mjs';
import { mine, mineReports, checkNudge, nudgeLine, markNudged, ageText, nudgeMin, gateCommand, armGate, nameFromSessionFiles } from '../report-nudge.mjs';

const here = path.dirname(new URL(import.meta.url).pathname);
const HUB = path.join(here, '..', 'hub.mjs'), HOOK = path.join(here, '..', 'inbox-hook.mjs');
const MIN = 60000;
const tmp = (p = 'nudge-') => fs.mkdtempSync(path.join(os.tmpdir(), p));
// a child env without the real session's names, so the lookup only sees what the test gives it
function cleanEnv(extra = {}) {
  const e = { ...process.env };
  for (const k of ['REPORT_AGENT_SESSION', 'CLAUDE_SESSION_NAME', 'CLAUDE_PID', 'CLAUDE_CODE_SESSION_ID', 'REPORT_NUDGE_MIN', 'REPORT_NUDGE_MAX_H', 'REPORT_NUDGE_KEY']) delete e[k];
  return { ...e, ...extra };
}
function report(dir, title, owner, agoMin) {
  const f = path.join(dir, `${title.replace(/\W+/g, '-')}.md`);
  fs.writeFileSync(f, `# ${title}\n\nBody of ${title}.\n`);
  const id = addReport(dir, f, { author: owner });
  if (agoMin) setAge(dir, id, agoMin);
  return id;
}
function setAge(dir, id, agoMin) {
  const t = new Date(Date.now() - agoMin * MIN - 20000); // 20 s inside the minute, so "47 min" stays 47 on a slow machine
  fs.utimesSync(path.join(dir, 'reports', id, 'report.md'), t, t);
}
function store(sessions = { 'sess-a': 'owner a' }) {
  const dir = tmp();
  fs.mkdirSync(path.join(dir, 'inbox'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'inbox', 'sessions.json'), JSON.stringify(sessions));
  return dir;
}
const runHook = (dir, ev, env = {}) => execFileSync('node', [HOOK], { input: JSON.stringify(ev), encoding: 'utf8', env: cleanEnv({ REPORT_HUB_DIR: dir, ...env }) });
const post = { session_id: 'sess-a', hook_event_name: 'PostToolUse', tool_name: 'Bash' };
const ctx = (out) => JSON.parse(out).hookSpecificOutput.additionalContext;

test('mine: only the reports whose Agent Session is this session, newest update first, with ages', () => {
  const dir = store();
  const old = report(dir, 'Old tracker', 'owner a', 200);
  const cur = report(dir, 'Current tracker', 'owner a', 47);
  report(dir, 'Someone else', 'owner b', 500);
  const gone = report(dir, 'Archived one', 'owner a', 10);
  hubOp({ op: 'archive', id: gone }, dir);
  const got = mineReports(dir, 'owner a');
  assert.deepEqual(got.map((r) => r.id), [cur, old]);
  assert.equal(Math.round(got[0].ageMs / MIN), 47);
  assert.deepEqual(mineReports(dir, '  OWNER   A ').map((r) => r.id), [cur, old], 'name match ignores case and spacing');
  assert.equal(mineReports(dir, 'owner a', { all: true }).length, 3, '--all also lists archived');
  assert.deepEqual(mineReports(dir, ''), []);
  assert.deepEqual(mineReports(dir, 'nobody'), []);
  // handing a report to another session moves it
  hubOp({ op: 'owner', id: old, owner: 'owner b' }, dir);
  assert.deepEqual(mineReports(dir, 'owner a').map((r) => r.id), [cur]);
});

test('mine: the session name is found the way reply-session.mjs finds it (flag, env, session file)', () => {
  const dir = store();
  const id = report(dir, 'Tracker', 'file session', 5);
  const sd = tmp('sess-');
  fs.writeFileSync(path.join(sd, '4242.json'), JSON.stringify({ name: 'file session', sessionId: 'sid-7' }));
  const noParent = () => 0;
  assert.deepEqual(mine(dir, { env: { CLAUDE_CODE_SESSION_ID: 'sid-7' }, sessionsDir: sd, pid: 0, parentOf: noParent }).reports.map((r) => r.id), [id]);
  assert.equal(mine(dir, { env: { CLAUDE_CODE_SESSION_ID: 'sid-7' }, sessionsDir: sd, pid: 0, parentOf: noParent }).source, 'session file (session id)');
  assert.equal(mine(dir, { env: { CLAUDE_PID: '4242' }, sessionsDir: sd, pid: 0, parentOf: noParent }).name, 'file session');
  assert.deepEqual(mine(dir, { flag: 'other', env: { CLAUDE_CODE_SESSION_ID: 'sid-7' }, sessionsDir: sd, pid: 0, parentOf: noParent }).reports, [], 'the flag wins');
  assert.equal(mine(dir, { env: {}, sessionsDir: tmp('sess-'), pid: 0, parentOf: noParent }).name, '');
  assert.equal(nameFromSessionFiles('sid-7', sd), 'file session');
  assert.equal(nameFromSessionFiles('', sd), '');
});

test('hub.mjs mine (CLI): lists my reports with ages, marks stale ones, prints the update command', () => {
  const dir = store();
  const fresh = report(dir, 'Fresh tracker', 'cli session', 3);
  const stale = report(dir, 'Stale tracker', 'cli session', 95);
  report(dir, 'Not mine', 'someone', 95);
  const out = execFileSync('node', [HUB, 'mine'], { encoding: 'utf8', env: cleanEnv({ REPORT_HUB_DIR: dir, REPORT_AGENT_SESSION: 'cli session' }) });
  assert.match(out, /Reports owned by "cli session" \(env REPORT_AGENT_SESSION\):/);
  assert.match(out, new RegExp(`${fresh}  Fresh tracker  updated 3 min ago\\n`));
  assert.match(out, new RegExp(`${stale}  Stale tracker  updated 1 h 35 min ago  \\(stale\\)`));
  assert.doesNotMatch(out, /Not mine/);
  assert.match(out, /Update one: node .*hub\.mjs update <id> <file\.md>/);
  const viaFlag = JSON.parse(execFileSync('node', [HUB, 'mine', '--agent-session', 'someone', '--json'], { encoding: 'utf8', env: cleanEnv({ REPORT_HUB_DIR: dir, REPORT_AGENT_SESSION: 'cli session' }) }));
  assert.equal(viaFlag.name, 'someone');
  assert.deepEqual(viaFlag.reports.map((r) => r.title), ['Not mine']);
  const none = execFileSync('node', [HUB, 'mine', '--agent-session', 'ghost'], { encoding: 'utf8', env: cleanEnv({ REPORT_HUB_DIR: dir }) });
  assert.match(none, /no reports owned by "ghost"/);
});

test('ageText and REPORT_NUDGE_MIN parsing', () => {
  assert.equal(ageText(47 * MIN + 59000), '47 min');
  assert.equal(ageText(185 * MIN), '3 h 05 min');
  assert.equal(ageText(4 * 1440 * MIN), '4 days');
  assert.equal(nudgeMin({}), 30);
  assert.equal(nudgeMin({ REPORT_NUDGE_MIN: '10' }), 10);
  assert.equal(nudgeMin({ REPORT_NUDGE_MIN: 'off' }), 0);
  assert.equal(nudgeMin({ REPORT_NUDGE_MIN: '0' }), 0);
  assert.equal(nudgeMin({ REPORT_NUDGE_MIN: 'junk' }), 30);
});

test('checkNudge: stale -> due; fresh -> quiet; only the newest report counts; very old ones stay quiet', () => {
  const dir = store();
  const now = Date.now();
  const id = report(dir, 'My tracker', 'owner a', 47);
  let c = checkNudge(dir, 'owner a', { now, env: {} });
  assert.equal(c.due, true);
  assert.equal(c.target.id, id);
  assert.match(nudgeLine(c.target, { cli: '/kit/current/scripts/hub.mjs' }), new RegExp(`^Your report 'My tracker' was last updated 47 min ago\\. Update it: node /kit/current/scripts/hub\\.mjs update ${id} <file\\.md>$`));
  assert.equal(checkNudge(dir, 'owner a', { now, env: { REPORT_NUDGE_MIN: '60' } }).due, false, 'a longer limit');
  assert.equal(checkNudge(dir, 'owner a', { now, env: { REPORT_NUDGE_MIN: 'off' } }).due, false, 'switched off');
  assert.equal(checkNudge(dir, 'owner b', { now, env: {} }).due, false, 'not the owner');
  // a newer, fresh report: the session is keeping its current tracker up, the old one stays quiet
  report(dir, 'Newer tracker', 'owner a', 2);
  c = checkNudge(dir, 'owner a', { now: Date.now(), env: {} });
  assert.equal(c.due, false);
  assert.ok(c.dueAt > Date.now() + 27 * MIN && c.dueAt < Date.now() + 29 * MIN, 'next check when the fresh one turns 30 min old');
  // a report nobody touched for days is finished work
  const d2 = store();
  report(d2, 'Ancient', 'owner a', 3 * 1440);
  assert.equal(checkNudge(d2, 'owner a', { env: {} }).due, false);
  assert.equal(checkNudge(d2, 'owner a', { env: { REPORT_NUDGE_MAX_H: '100' } }).due, true);
});

test('checkNudge: at most one reminder per 30 min per report; an update resets the clock', () => {
  const dir = store();
  const id = report(dir, 'My tracker', 'owner a', 47);
  const t0 = Date.now();
  assert.equal(checkNudge(dir, 'owner a', { now: t0, env: {} }).due, true);
  markNudged(dir, id, t0);
  assert.equal(checkNudge(dir, 'owner a', { now: t0 + 1000, env: {} }).due, false);
  assert.equal(checkNudge(dir, 'owner a', { now: t0 + 29 * MIN, env: {} }).due, false);
  assert.equal(checkNudge(dir, 'owner a', { now: t0 + 29 * MIN, env: {} }).dueAt, t0 + 30 * MIN);
  assert.equal(checkNudge(dir, 'owner a', { now: t0 + 31 * MIN, env: {} }).due, true, 'still stale half an hour later: remind again');
  // the session updates the report (hub.mjs update <id> <file>): quiet until it is 30 min old again
  const f = path.join(dir, 'new.md');
  fs.writeFileSync(f, '# My tracker\n\nUpdated body.\n');
  execFileSync('node', [HUB, 'update', id, f], { encoding: 'utf8', env: cleanEnv({ REPORT_HUB_DIR: dir }) });
  assert.equal(checkNudge(dir, 'owner a', { now: Date.now() + 5 * MIN, env: {} }).due, false);
  assert.equal(checkNudge(dir, 'owner a', { now: Date.now() + 31 * MIN, env: {} }).due, true);
});

test('hook: fires once when stale, with the exact line; quiet when fresh; quiet again inside the 30 min gap', () => {
  const dir = store();
  const id = report(dir, 'My tracker', 'owner a', 47);
  const line = ctx(runHook(dir, post));
  assert.match(line, new RegExp(`^Your report 'My tracker' was last updated 47 min ago\\. Update it: node .*/scripts/hub\\.mjs update ${id} <file\\.md>$`));
  assert.equal(line.split('\n').length, 1, 'ONE line');
  assert.equal(runHook(dir, post), '', 'rate limit: not again');
  assert.equal(runHook(dir, { ...post, hook_event_name: 'UserPromptSubmit' }), '');
  // fresh report: nothing at all
  const d2 = store();
  report(d2, 'Fresh', 'owner a', 5);
  assert.equal(runHook(d2, post), '');
  // not this session's report: nothing
  assert.equal(runHook(dir, { ...post, session_id: 'sess-unknown' }), '');
  // configurable limit
  assert.match(ctx(runHook(d2, post, { REPORT_NUDGE_MIN: '3' })), /Your report 'Fresh' was last updated 5 min ago/);
  const d3 = store();
  report(d3, 'Stale but off', 'owner a', 300);
  assert.equal(runHook(d3, post, { REPORT_NUDGE_MIN: 'off' }), '');
});

test('hook: never fires in a subagent payload (agent_id / agent_type / SubagentStop) and leaves the reminder for the owner', () => {
  const dir = store();
  report(dir, 'My tracker', 'owner a', 47);
  const sub = { ...post, agent_id: 'af5feb990436fc66d', agent_type: 'general-purpose' };
  assert.equal(runHook(dir, sub), '');
  assert.equal(runHook(dir, { ...post, agent_type: 'Explore' }), '');
  assert.equal(runHook(dir, { ...post, hook_event_name: 'SubagentStop', agent_id: 'a' }), '');
  assert.ok(!fs.existsSync(path.join(dir, 'inbox', '.nudged.json')), 'the subagent did not use up the reminder');
  assert.match(ctx(runHook(dir, post)), /Your report 'My tracker'/, 'the owner session itself still gets it');
});

test('hook: never blocks. Stop alone stays silent and keeps the reminder; with mail it rides along on the same message', () => {
  const dir = store();
  report(dir, 'My tracker', 'owner a', 47);
  const stopEv = { session_id: 'sess-a', hook_event_name: 'Stop' };
  assert.equal(runHook(dir, stopEv), '', 'no decision:block for a reminder');
  assert.equal(runHook(dir, { ...stopEv, stop_hook_active: true }), '');
  assert.match(ctx(runHook(dir, post)), /Your report 'My tracker'/, 'delivered on the next tool call instead');
  // mail + stale report in one go
  const d2 = store();
  report(d2, 'Other tracker', 'owner a', 90);
  pushInbox(d2, 'owner a', 'hello owner');
  const out = JSON.parse(runHook(d2, stopEv));
  assert.equal(out.decision, 'block');
  assert.match(out.reason, /hello owner[\s\S]*\n\nYour report 'Other tracker' was last updated 1 h 30 min ago\./);
  assert.equal(pending(d2, 'owner a').length, 0);
  assert.equal(runHook(d2, post), '', 'and only once');
});

test('hook: mail delivery is unchanged when the report is fresh', () => {
  const dir = store();
  report(dir, 'Fresh', 'owner a', 1);
  pushInbox(dir, 'owner a', 'hello owner');
  const text = ctx(runHook(dir, post));
  assert.match(text, /^Report hub messages for you \(owner a\):\n\nhello owner\n\nAnswer each comment/);
  assert.doesNotMatch(text, /Your report/);
  assert.ok(!fs.existsSync(path.join(dir, 'inbox', '.pending')));
});

// ---------- the shell gate (what the settings entries run on every tool call) ----------
const sh = (cmd, env = {}) => spawnSync('/bin/sh', ['-c', cmd], { encoding: 'utf8', env: cleanEnv(env) });

test('gate: node is not started while nothing is due; it starts for mail, for a due check and on the first call', () => {
  const dir = store();
  const ib = path.join(dir, 'inbox'), ran = path.join(dir, 'ran.log');
  // stand-in for `node inbox-hook.mjs`: record the call and arm the gate like the hook does
  const arm = path.join(dir, 'arm.mjs');
  fs.writeFileSync(arm, `import fs from 'node:fs';import { armGate, gateKey } from ${JSON.stringify(path.join(here, '..', 'report-nudge.mjs'))};fs.appendFileSync(${JSON.stringify(ran)}, 'x');armGate(${JSON.stringify(dir)}, gateKey(), Date.now() + Number(process.env.ARM_MS || 600000));`);
  // session.sh stands for one session process: each line is one hook call (a new shell whose $PPID is session.sh)
  const gate = gateCommand(ib, 'unused', `node "${arm}"`);
  const runs = () => { try { return fs.readFileSync(ran, 'utf8').length; } catch { return 0; } };
  const one = `/bin/sh -c '${gate.replace(/'/g, `'\\''`)}'`;
  const loop = (n) => `i=0; while [ $i -lt ${n} ]; do ${one}; i=$((i+1)); done`;
  const s2 = path.join(dir, 'session.sh');
  fs.writeFileSync(s2, `${one}\n${loop(40)}\n`);
  assert.equal(sh(`/bin/sh "${s2}"`).status, 0);
  assert.equal(runs(), 1, '41 calls in one session: node started once (the first, no .due file yet), 40 stopped by the gate');
  assert.equal(fs.readdirSync(ib).filter((n) => /^\.due\.\d+$/.test(n)).length, 1);
  // mail pending: node starts on every call until it is delivered
  fs.writeFileSync(path.join(ib, '.pending'), 'x');
  fs.rmSync(ran, { force: true });
  fs.writeFileSync(s2, `${one}\n${one}\n${one}\n`);
  sh(`/bin/sh "${s2}"`);
  assert.equal(runs(), 3);
  fs.rmSync(path.join(ib, '.pending'));
  // the due time passes: node starts again (armed 1 s ahead, checked after 2.2 s)
  fs.rmSync(ran, { force: true });
  for (const n of fs.readdirSync(ib)) if (/^\.due\./.test(n)) fs.rmSync(path.join(ib, n));
  fs.writeFileSync(s2, `${one}\n${one}\nsleep 2.2\n${one}\n${one}\n`);
  sh(`/bin/sh "${s2}"`, { ARM_MS: '1000' });
  assert.equal(runs(), 2, 'call 1 runs (new session) and arms 1 s ahead; call 2 is quiet; after the wait call 3 runs and re-arms; call 4 is quiet');
});

test('gate cost: the not-due path uses shell builtins only and stays far under 1 ms a call', () => {
  const dir = store();
  const ib = path.join(dir, 'inbox');
  // one shell = one "session": arm its own .due file far ahead, then run the gate body 2000 times
  const body = gateCommand(ib, 'unused', `echo started >>"${path.join(dir, 'ran.log')}"`);
  const script = path.join(dir, 'cost.sh');
  // inside the loop $PPID is this script's parent, so the due file is made for that same id
  fs.writeFileSync(script, `touch -t 203801010000 "${path.join(ib, '.due.')}$PPID"\ni=0\nwhile [ $i -lt 2000 ]; do\n${body}\ni=$((i+1))\ndone\n`);
  const t = process.hrtime.bigint();
  const r = sh(`/bin/sh "${script}"`);
  const perCallMs = Number(process.hrtime.bigint() - t) / 1e6 / 2000;
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!fs.existsSync(path.join(dir, 'ran.log')), 'node would never have started');
  assert.ok(fs.existsSync(path.join(ib, '.now')));
  console.log(`gate: ${(perCallMs * 1000).toFixed(0)} µs per call (2000 calls, not due)`);
  assert.ok(perCallMs < 2, `gate costs ${perCallMs.toFixed(3)} ms a call (budget 2 ms; a single fork costs more)`);
  // structure: before `node`, only shell builtins (no command substitution, no pipe, no external program)
  const before = gateCommand('/s/inbox', '/k/inbox-hook.mjs').split(' && node ')[0];
  assert.doesNotMatch(before.replace(/\|\|/g, ' or '), /\$\(|`|\|/);
  const words = before.replace(/"[^"]*"/g, '""').match(/[A-Za-z_]+/g);
  assert.deepEqual([...new Set(words)].sort(), ['PPID', 'REPORT_NUDGE_KEY', 'dev', 'e', 'echo', 'export', 'nt', 'null', 'test'].sort());
});

test('reminder check cost: local files only, a few ms with 40 reports in the store', () => {
  const dir = store();
  for (let i = 0; i < 40; i++) report(dir, `Report ${i}`, i % 4 === 0 ? 'owner a' : `other ${i}`, 40 + i);
  checkNudge(dir, 'owner a', { env: {} });
  const runs = [];
  for (let i = 0; i < 25; i++) { const t = performance.now(); checkNudge(dir, 'owner a', { env: {} }); runs.push(performance.now() - t); }
  const med = runs.sort((a, b) => a - b)[12];
  console.log(`checkNudge: ${med.toFixed(2)} ms median (40 reports)`);
  assert.ok(med < 15, `checkNudge median ${med.toFixed(1)} ms (budget 15 ms)`);
  const src = fs.readFileSync(path.join(here, '..', 'report-nudge.mjs'), 'utf8');
  assert.doesNotMatch(src, /child_process|fetch\(|node:https?|node:net/, 'the reminder never spawns or calls the network');
});

test('armGate: sets the due time ahead, never in the past, and drops files of sessions long gone', () => {
  const dir = store();
  const ib = path.join(dir, 'inbox'), now = Date.now();
  const dead = path.join(ib, '.due.111');
  fs.writeFileSync(dead, '');
  const old = new Date(now - 3 * 1440 * MIN);
  fs.utimesSync(dead, old, old);
  armGate(dir, '222', now + 10 * MIN, now);
  assert.ok(Math.abs(fs.statSync(path.join(ib, '.due.222')).mtimeMs - (now + 10 * MIN)) < 1500);
  assert.ok(!fs.existsSync(dead));
  armGate(dir, '222', now - 5 * MIN, now);
  assert.ok(fs.statSync(path.join(ib, '.due.222')).mtimeMs >= now, 'a past time becomes "in a second"');
  armGate(dir, '', now, now); // no key (an older settings entry): nothing to arm, no error
  assert.deepEqual(fs.readdirSync(ib).filter((n) => /^\.due\./.test(n)), ['.due.222']);
});

test('install prints the gate with mail and due checks, on the stable current/ path', () => {
  const dir = store();
  const fake = path.join(os.homedir(), '.report-hub-kit', 'abc123', 'k', 'scripts', 'inbox-hook.mjs');
  const out = execFileSync('node', ['-e', `process.argv[1]=${JSON.stringify(fake)};process.argv[2]='install';import(${JSON.stringify(HOOK)})`], { encoding: 'utf8', env: cleanEnv({ REPORT_HUB_DIR: dir }) });
  const cmd = JSON.parse(out.slice(0, out.lastIndexOf('}') + 1)).hooks.PostToolUse[0].hooks[0].command;
  assert.equal(cmd, gateCommand(path.join(dir, 'inbox'), fake.replace('/abc123/', '/current/')));
  assert.match(cmd, /^export REPORT_NUDGE_KEY=\$PPID; \{ echo >".*inbox\/\.now"; test ! -e ".*\.due\.\$PPID" \|\| test ".*\.now" -nt ".*\.due\.\$PPID"; \} 2>\/dev\/null \|\| test -e ".*inbox\/\.pending" && node ".*\/current\/k\/scripts\/inbox-hook\.mjs" \|\| true$/);
});
