import { test } from 'node:test';
import assert from 'node:assert/strict';
import './tmp-clean.mjs'; // removes this file's temp dirs on exit
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { load, applyToFile, highlightsPathFor, COLORS, migrateNotes } from '../highlights-store.mjs';
import { load as loadComments } from '../comments-store.mjs';
import { listLines } from '../highlights.mjs';
import { addReport } from '../hub.mjs';
import { createHubServer, createServer } from '../serve-report.mjs';
import { createLive } from '../live.mjs';
import { compactRef } from '../agent-link.mjs';
process.env.REPORT_TZ = 'UTC';

const here = path.dirname(new URL(import.meta.url).pathname);
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'hl-'));
const MD = '# Plan\n\nIntro line here.\n\n## Path of one change\n\nThe queue box holds work. Later the worker drains it.\n\n## Risks\n\nDisk may fill up.\n';
const a = (quote, headingId = '') => ({ quote, headingId, prefix: '', suffix: '' });

test('store: add, recolor, remove (soft), restore; one log line per op', () => {
  const f = path.join(tmp(), 'highlights.json');
  const r = applyToFile(f, { op: 'add', anchor: a('queue box', 'path-of-one-change'), color: 'yellow', context: 'Queue box in "Path of one change"' });
  assert.equal(r.highlights.length, 1);
  assert.equal(r.highlights[0].context, 'Queue box in "Path of one change"');
  applyToFile(f, { op: 'recolor', id: r.id, color: 'blue' });
  assert.equal(load(f).highlights[0].color, 'blue');
  applyToFile(f, { op: 'remove', id: r.id });
  assert.ok(load(f).highlights[0].deleted, 'soft delete keeps the entry');
  assert.throws(() => applyToFile(f, { op: 'recolor', id: r.id, color: 'pink' }), /removed/);
  applyToFile(f, { op: 'restore', id: r.id });
  assert.equal(load(f).highlights[0].deleted, undefined);
  const log = fs.readFileSync(f.replace(/highlights\.json$/, 'highlights.log.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(log.map((l) => l.op.op), ['add', 'recolor', 'remove', 'restore']);
  assert.ok(log.every((l) => l.id === r.id));
});

test('store: colour must be one of the 5; quote required; unknown op refused', () => {
  const f = path.join(tmp(), 'highlights.json');
  assert.deepEqual(COLORS, ['yellow', 'green', 'blue', 'pink', 'purple']);
  assert.throws(() => applyToFile(f, { op: 'add', anchor: a('x'), color: 'red' }), /color must be one of/);
  assert.throws(() => applyToFile(f, { op: 'add', anchor: a(''), color: 'green' }), /quote is required/);
  assert.throws(() => applyToFile(f, { op: 'wipe' }), /unknown op/);
  for (const c of COLORS) applyToFile(f, { op: 'add', anchor: a('x'), color: c });
  assert.equal(load(f).highlights.length, 5);
});

test('note turns a highlight into a comment thread with the same anchor, then replies to it', () => {
  const d = tmp(), f = path.join(d, 'highlights.json');
  const { id } = applyToFile(f, { op: 'add', anchor: a('queue box', 'path-of-one-change'), color: 'green' });
  const r = applyToFile(f, { op: 'note', id, text: 'Why a queue?' });
  assert.ok(r.threadId);
  const c = loadComments(path.join(d, 'comments.json'));
  assert.equal(c.threads.length, 1);
  assert.equal(c.threads[0].id, r.threadId);
  assert.deepEqual(c.threads[0].anchor, load(f).highlights[0].anchor);
  applyToFile(f, { op: 'note', id, text: 'and how big?' });
  const c2 = loadComments(path.join(d, 'comments.json'));
  assert.equal(c2.threads.length, 1);
  assert.equal(c2.threads[0].messages.length, 2);
  assert.throws(() => applyToFile(f, { op: 'note', id, text: '  ' }), /text is required/);
});

test('CLI list: report order by heading then quote position, grouped, --color filter; remove/restore', () => {
  const dir = tmp();
  const src = path.join(dir, 'r.md'); fs.writeFileSync(src, MD);
  const id = addReport(dir, src, {});
  const f = path.join(dir, 'reports', id, 'highlights.json');
  applyToFile(f, { op: 'add', anchor: a('Disk may fill', 'risks'), color: 'pink' });
  applyToFile(f, { op: 'add', anchor: a('worker drains', 'path-of-one-change'), color: 'yellow' });
  applyToFile(f, { op: 'add', anchor: a('queue box', 'path-of-one-change'), color: 'yellow' });
  applyToFile(f, { op: 'add', anchor: a('Intro line'), color: 'blue' });
  const lines = listLines(f);
  const quotes = lines.filter((l) => l.startsWith('  "')).map((l) => l.trim());
  assert.deepEqual(quotes, ['"Intro line"', '"queue box"', '"worker drains"', '"Disk may fill"']);
  assert.ok(lines.includes('## Path of one change  #path-of-one-change'), lines.join('\n'));
  assert.deepEqual(listLines(f, { color: 'yellow' }).filter((l) => l.startsWith('  "')).length, 2);
  assert.throws(() => listLines(f, { color: 'red' }), /color/);
  const cli = path.join(here, '..', 'highlights.mjs');
  const hid = load(f).highlights[0].id;
  execFileSync('node', [cli, 'remove', f, hid]);
  assert.doesNotMatch(execFileSync('node', [cli, 'list', f], { encoding: 'utf8' }), /Disk may fill/);
  execFileSync('node', [cli, 'restore', f, hid]);
  assert.match(execFileSync('node', [cli, 'list', f, '--color', 'pink'], { encoding: 'utf8' }), /Disk may fill/);
});

test('hub server: GET/POST /r/:id/highlights, one op only, whole files refused', async () => {
  const dir = tmp();
  const src = path.join(dir, 'r.md'); fs.writeFileSync(src, MD);
  const id = addReport(dir, src, {});
  const srv = createHubServer(dir, { live: false }).listen(0, '127.0.0.1');
  await new Promise((r) => srv.once('listening', r));
  const base = `http://127.0.0.1:${srv.address().port}/r/${id}/highlights`;
  const post = (b) => fetch(base, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
  try {
    assert.deepEqual(await (await fetch(base)).json(), { highlights: [] });
    const r = await (await post({ op: 'add', anchor: a('queue box', 'path-of-one-change'), color: 'purple' })).json();
    assert.equal(r.highlights[0].color, 'purple');
    const n = await (await post({ op: 'note', id: r.id, text: 'look' })).json();
    assert.ok(n.threadId);
    const cm = await (await fetch(base.replace(/highlights$/, 'comments'))).json();
    assert.equal(cm.threads[0].id, n.threadId);
    const bad = await post({ highlights: [] });
    assert.equal(bad.status, 400);
    const bad2 = await post({ op: 'add', highlights: [], anchor: a('x'), color: 'blue' });
    assert.equal(bad2.status, 400);
    assert.equal((await post({ op: 'add', anchor: a('x'), color: 'orange' })).status, 400);
    assert.equal((await fetch(base, { method: 'PUT' })).status, 405);
    assert.equal((await (await fetch(base)).json()).highlights.length, 1);
  } finally { srv.close(); }
});

test('single-report server: /highlights next to the report file', async () => {
  const d = tmp(), rep = path.join(d, 'plan.html'); fs.writeFileSync(rep, '<html></html>');
  const srv = createServer(rep).listen(0, '127.0.0.1');
  await new Promise((r) => srv.once('listening', r));
  const base = `http://127.0.0.1:${srv.address().port}/highlights`;
  try {
    const r = await (await fetch(base, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'add', anchor: a('q'), color: 'green' }) })).json();
    assert.equal(r.highlights.length, 1);
    assert.equal(load(highlightsPathFor(rep)).highlights.length, 1);
    assert.ok(fs.existsSync(path.join(d, 'plan.highlights.json')));
    await fetch(base, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'note', id: r.id, text: 'hi' }) });
    assert.equal(loadComments(path.join(d, 'plan.comments.json')).threads.length, 1);
    assert.equal((await fetch(base, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ highlights: [] }) })).status, 400);
  } finally { srv.close(); }
});

test('live: a highlights change is pushed as {type:"highlights", id}', () => {
  const dir = tmp();
  const src = path.join(dir, 'r.md'); fs.writeFileSync(src, MD);
  const id = addReport(dir, src, {});
  const lv = createLive(dir);
  const got = [];
  lv.route({ on() {} }, { writeHead() {}, write(l) { if (l.startsWith('data:')) got.push(JSON.parse(l.slice(5))); } });
  lv.tick();
  const f = path.join(dir, 'reports', id, 'highlights.json');
  applyToFile(f, { op: 'add', anchor: a('x'), color: 'yellow' });
  const t = new Date(Date.now() + 5000); fs.utimesSync(f, t, t);
  lv.tick();
  assert.deepEqual(got.filter((e) => e.type === 'highlights'), [{ type: 'highlights', id }]);
  lv.stop();
});

test('compactRef: short Highlights section after the comments, report order, max 10 lines', () => {
  const dir = tmp();
  const src = path.join(dir, 'r.md'); fs.writeFileSync(src, MD);
  const id = addReport(dir, src, {});
  assert.doesNotMatch(compactRef(dir, id), /Highlights/);
  const f = path.join(dir, 'reports', id, 'highlights.json');
  applyToFile(f, { op: 'add', anchor: a('Disk may fill up and then nothing works at all anymore', 'risks'), color: 'pink' });
  applyToFile(f, { op: 'add', anchor: a('queue box', 'path-of-one-change'), color: 'yellow' });
  let ref = compactRef(dir, id);
  const lines = ref.split('\n');
  const at = lines.indexOf('Highlights (2):');
  assert.ok(at > lines.findIndex((l) => l.startsWith('Full context')), ref);
  assert.match(lines[at + 1], /^#\w+ \[yellow\] "queue box"$/);
  assert.match(lines[at + 2], /^#\w+ \[pink\] "Disk may fill up and then nothing works…"$/);
  for (let i = 0; i < 12; i++) applyToFile(f, { op: 'add', anchor: a(`q${i}`, 'risks'), color: 'green' });
  ref = compactRef(dir, id);
  const hl = ref.split('\n').slice(ref.split('\n').indexOf('Highlights (14):'));
  assert.equal(hl.length, 12); // header + 10 + "more" pointer
  assert.match(hl[11], /4 more: node .*highlights\.mjs list/);
});

test('migration: a legacy note becomes a normal comment thread once; linked threads are kept; GET runs it', async () => {
  const dir = tmp();
  const src = path.join(dir, 'r.md'); fs.writeFileSync(src, MD);
  const id = addReport(dir, src, {});
  const f = path.join(dir, 'reports', id, 'highlights.json'), cf = path.join(dir, 'reports', id, 'comments.json');
  const a1 = applyToFile(f, { op: 'add', anchor: a('queue box', 'path-of-one-change'), color: 'yellow' }).id;
  const a2 = applyToFile(f, { op: 'add', anchor: a('Disk may fill', 'risks'), color: 'pink' }).id;
  const t = applyToFile(f, { op: 'note', id: a2, text: 'already a thread' }).threadId; // old op still replays
  const doc = load(f);
  doc.highlights.find((h) => h.id === a1).note = 'legacy note text';
  doc.highlights.find((h) => h.id === a2).note = 'already a thread';
  fs.writeFileSync(f, JSON.stringify(doc));
  const srv = createHubServer(dir, { live: false }).listen(0, '127.0.0.1');
  await new Promise((r) => srv.once('listening', r));
  try {
    const got = await (await fetch(`http://127.0.0.1:${srv.address().port}/r/${id}/highlights`)).json();
    assert.ok(got.highlights.every((h) => !('note' in h)));
  } finally { srv.close(); }
  const threads = loadComments(cf).threads;
  assert.equal(threads.length, 2);
  const legacy = threads.find((x) => x.messages[0].text === 'legacy note text');
  assert.deepEqual(legacy.anchor, load(f).highlights.find((h) => h.id === a1).anchor);
  assert.equal(load(f).highlights.find((h) => h.id === a1).threadId, legacy.id);
  assert.equal(load(f).highlights.find((h) => h.id === a2).threadId, t);
  assert.equal(migrateNotes(f), 0); // idempotent
  assert.equal(loadComments(cf).threads.length, 2);
  assert.match(fs.readFileSync(f.replace(/highlights\.json$/, 'highlights.log.jsonl'), 'utf8'), /migrate-note/);
});
