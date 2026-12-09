import { test } from 'node:test';
import assert from 'node:assert/strict';
import './tmp-clean.mjs'; // removes this file's temp dirs on exit
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { statusOf, pushInbox, pending, ack, compactRef, tagged, writeSessionMap } from '../agent-link.mjs';
import { addReport } from '../hub.mjs';
import { applyHub, loadHub } from '../hub-store.mjs';
import { applyChecklist } from '../checklist-store.mjs';
import { createHubServer } from '../serve-report.mjs';
process.env.REPORT_TZ = 'UTC';

const here = path.dirname(new URL(import.meta.url).pathname);
const store = () => fs.mkdtempSync(path.join(os.tmpdir(), 'agl-'));
const md = (dir, name, body) => { const f = path.join(dir, name); fs.writeFileSync(f, body); return f; };

test('owner status maps claude agents states honestly', () => {
  // real `claude agents --json` row shapes (claude 2.1.332): status decides, state is the last-turn note
  const list = [{ pid: 1, name: 'parent - a', status: 'busy', state: 'working' }, { pid: 2, name: 'child b', status: 'waiting', state: 'blocked' }, { pid: 3, name: 'c', status: 'idle', state: 'done' }];
  assert.equal(statusOf(list, 'parent - a').status, 'working');
  assert.equal(statusOf(list, 'child b').status, 'waiting for you');
  assert.equal(statusOf(list, 'c').status, 'idle');
  assert.equal(statusOf(list, 'gone').status, 'stopped');
  assert.equal(statusOf(null, 'x').status, 'checking…'); // no list yet: neutral, never "unknown"
  assert.equal(statusOf(list, null).status, 'no owner');
});

test('owner op + add sets the author as owner', () => {
  const h = { folders: [], reports: [], top: [] };
  applyHub(h, { op: 'add', id: 'a', title: 'A', owner: 'parent - x' });
  assert.equal(h.reports[0].owner, 'parent - x');
  applyHub(h, { op: 'owner', id: 'a', owner: 'child y' });
  assert.equal(h.reports[0].owner, 'child y');
});

test('inbox: push, pending, ack once; compact reference is short and has the fetch command', () => {
  const dir = store();
  const id = addReport(dir, md(dir, 'r.md', '# Plan\n\nSome text to quote here.\n'), { author: 'parent - x' });
  assert.equal(loadHub(dir).reports[0].owner, 'parent - x');
  const cf = path.join(dir, 'reports', id, 'comments.json');
  fs.writeFileSync(cf, JSON.stringify({ threads: [{ id: 't1', status: 'open', anchor: { quote: 'Some text to quote here.' }, messages: [{ id: 'm', author: 'you', text: 'Why this?', at: new Date().toISOString() }] }] }));
  const ref = compactRef(dir, id);
  assert.match(ref, /1 open comment/);
  assert.match(ref, /^#t1 "Some text to quote here\." — Why this\?$/m);
  assert.match(ref, /comments\.mjs show .*comments\.json <id>/);
  assert.ok(ref.split('\n').length <= 4);
  const m = pushInbox(dir, 'parent - x', ref);
  assert.deepEqual(pending(dir, 'parent - x').map((x) => x.id), [m.id]);
  ack(dir, 'parent - x', [m.id]);
  assert.equal(pending(dir, 'parent - x').length, 0);
  assert.ok(tagged('hey @claude look') && tagged('@Claude?') && !tagged('mail@claude.ai') && !tagged('claude'));
});

test('inbox hook delivers once: PostToolUse context, Stop block, silent for other sessions', () => {
  const dir = store();
  writeSessionMap(dir, [{ sessionId: 's-1', name: 'parent - x' }]);
  pushInbox(dir, 'parent - x', 'please answer comment t1');
  const run = (ev) => execFileSync('node', [path.join(here, '..', 'inbox-hook.mjs')], { input: JSON.stringify(ev), encoding: 'utf8', env: { ...process['env'], REPORT_HUB_DIR: dir } });
  assert.equal(run({ session_id: 's-2', hook_event_name: 'PostToolUse' }), '');
  const out = JSON.parse(run({ session_id: 's-1', hook_event_name: 'PostToolUse' }));
  assert.match(out.hookSpecificOutput.additionalContext, /please answer comment t1/);
  assert.equal(run({ session_id: 's-1', hook_event_name: 'PostToolUse' }), '');
  pushInbox(dir, 'parent - x', 'second');
  assert.equal(run({ session_id: 's-1', hook_event_name: 'Stop', stop_hook_active: true }), '');
  const st = JSON.parse(run({ session_id: 's-1', hook_event_name: 'Stop' }));
  assert.equal(st.decision, 'block');
  assert.match(st.reason, /second/);
});

test('server: Send comments to agent and @claude tags queue compact references for the owner', async () => {
  const dir = store();
  const id = addReport(dir, md(dir, 'r.md', '# Plan\n\nAlpha beta gamma.\n'), { author: 'owner-s' });
  // owner not running -> the tag is queued for the inbox hook, and the thread shows the "not running" marker
  const srv = createHubServer(dir, { live: false, sessions: async () => ({ list: [] }) }).listen(0);
  await new Promise((r) => srv.once('listening', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const post = (p, b) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }).then((r) => r.json());
  const doc = await post(`/r/${id}/comments`, { op: 'add', author: 'you', text: 'what about this @claude', anchor: { quote: 'Alpha beta gamma.' } });
  for (let i = 0; i < 50 && !pending(dir, 'owner-s').length; i++) await new Promise((r) => setTimeout(r, 20));
  const marks = await fetch(`${base}/r/${id}/claude`).then((r) => r.json());
  assert.equal(marks[doc.threads[0].id].via, 'queued');
  assert.equal(marks[doc.threads[0].id].status, 'stopped');
  const p1 = pending(dir, 'owner-s');
  assert.equal(p1.length, 1);
  assert.match(p1[0].text, /@claude was tagged/);
  await post(`/r/${id}/comments`, { op: 'add', author: 'you', text: 'no tag', anchor: { quote: 'Alpha' } });
  assert.equal(pending(dir, 'owner-s').length, 1);
  const s = await post(`/r/${id}/send`, {});
  assert.equal(s.ok, true);
  assert.equal(s.owner, 'owner-s');
  assert.equal(s.delivered, 'queued');
  assert.match(pending(dir, 'owner-s')[1].text, /2 open comments/);
  srv.close();
});

test('decision cards: approve, pick, edit, ignore', () => {
  let d = applyChecklist({}, { op: 'decide', id: 'd1', choice: 'o1', action: 'approve' });
  assert.equal(d.decisions.d1.action, 'approve');
  d = applyChecklist(d, { op: 'decide', id: 'd1', choice: 'o2' });
  assert.equal(d.decisions.d1.action, 'pick');
  d = applyChecklist(d, { op: 'decide', id: 'd1', action: 'edit', text: 'Do it next week instead' });
  assert.equal(d.decisions.d1.text, 'Do it next week instead');
  d = applyChecklist(d, { op: 'decide', id: 'd1', action: 'ignore' });
  assert.equal(d.decisions.d1.action, 'ignore');
  d = applyChecklist(d, { op: 'decide', id: 'd1', choice: null });
  assert.ok(!d.decisions.d1.action);
});

test('rename is a hub op; the report page title follows it; report.md is untouched', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ren-'));
  const f = path.join(dir, 'r.md'); fs.writeFileSync(f, '# Old title\n\ntext\n');
  const id = addReport(dir, f, {});
  const srv = createHubServer(dir, { live: false }).listen(0);
  await new Promise((r) => srv.once('listening', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  await fetch(base + '/hub', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'rename', id, title: 'New name' }) }).then((r) => r.json());
  await fetch(base + '/hub', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'icon', id, icon: '🚀' }) }).then((r) => r.json());
  const html = await fetch(`${base}/r/${id}/`).then((r) => r.text());
  assert.match(html, /<title>New name<\/title>/);
  assert.match(html, /<h1>New name<\/h1>/);
  assert.match(fs.readFileSync(path.join(dir, 'reports', id, 'report.md'), 'utf8'), /^# Old title/);
  assert.match(await fetch(`${base}/r/${id}/ref`).then((r) => r.text()), /New name/);
  assert.equal(loadHub(dir).reports[0].icon, '🚀');
  srv.close();
});

test('inbox marker: created on push, removed once everything is delivered; install prints gated, stable-path commands', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mark-'));
  writeSessionMap(dir, [{ sessionId: 's-9', name: 'owner m' }]);
  pushInbox(dir, 'owner m', 'msg');
  const marker = path.join(dir, 'inbox', '.pending');
  assert.ok(fs.existsSync(marker));
  execFileSync('node', [path.join(here, '..', 'inbox-hook.mjs')], { input: JSON.stringify({ session_id: 's-9', hook_event_name: 'UserPromptSubmit' }), encoding: 'utf8', env: { ...process['env'], REPORT_HUB_DIR: dir } });
  assert.ok(!fs.existsSync(marker));
  const fake = path.join(os.homedir(), '.report-hub-kit', 'abc123', 'k', 'scripts', 'inbox-hook.mjs');
  const out = execFileSync('node', ['-e', `process.argv[1]=${JSON.stringify(fake)};process.argv[2]='install';import(${JSON.stringify(path.join(here, '..', 'inbox-hook.mjs'))})`], { encoding: 'utf8', env: { ...process['env'], REPORT_HUB_DIR: dir } });
  assert.match(out, /test -e \\".*inbox\/\.pending\\" && node \\".*\.report-hub-kit\/current\/k\/scripts\/inbox-hook\.mjs\\" \|\| true/);
  assert.match(out, /"PostToolUse"[\s\S]*"UserPromptSubmit"[\s\S]*"Stop"/);
});

test('CLI scripts run when started through a symlinked kit folder (~/.report-hub-kit/current)', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sym-'));
  fs.symlinkSync(path.join(here, '..', '..'), path.join(tmp, 'kit'));
  const out = execFileSync('node', [path.join(tmp, 'kit', 'scripts', 'hub.mjs'), 'list'], { encoding: 'utf8', env: { ...process['env'], REPORT_HUB_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'symstore-')) } });
  assert.equal(typeof out, 'string');
  let usage = '';
  try { execFileSync('node', [path.join(tmp, 'kit', 'scripts', 'hub.mjs')], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { usage = String(e.stderr); }
  assert.match(usage, /usage: hub\.mjs/);
});

// Real `claude agents --json` row shapes (captured 08-12-26): `status` says whether it runs, `state` only the last turn.
test('rowState/statusOf: a running session with state "working" is busy, never stopped', async () => {
  const { rowState, allAgents } = await import('../agent-link.mjs');
  const live = { name: 'p', pid: 1, sessionId: 's1', status: 'busy', state: 'working', kind: 'background' };
  assert.equal(rowState(live), 'busy');
  assert.equal(rowState({ status: 'idle', state: 'blocked' }), 'idle');
  assert.equal(rowState({ status: 'idle', state: 'done' }), 'idle');
  assert.equal(rowState({ status: 'waiting', state: 'blocked' }), 'waiting');
  assert.equal(rowState({ status: null, state: 'blocked' }), 'stopped');
  // real capture: a row with no status AND no pid is a stopped session whose state is a stale note
  assert.equal(rowState({ id: 'o3', kind: 'background', sessionId: 'o-3', name: 'old', state: 'blocked' }), 'stopped');
  assert.equal(rowState({ pid: 7, state: 'blocked' }), 'waiting'); // old CLI without `status` but with a pid
  assert.equal(statusOf([live], 'p').status, 'working');
  assert.equal(statusOf([{ name: 'q', status: null, state: 'blocked' }], 'q').status, 'stopped');
  const rows = allAgents([live], { sessionsDir: '/nonexistent', sockDir: '/nonexistent' });
  assert.equal(rows.find((r) => r.name === 'p').status, 'busy');
});
