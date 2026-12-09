import { test } from 'node:test';
import assert from 'node:assert/strict';
import './tmp-clean.mjs'; // removes this file's temp dirs on exit
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { applyHub, hubOp, loadHub, purgeHub, paths } from '../hub-store.mjs';
import { createHubServer } from '../serve-report.mjs';
import { reportTemplate } from '../report-lib.mjs';
process.env.REPORT_TZ = 'UTC';
process.env.REPORT_TZ_LABEL = 'UTC';

const dir0 = path.dirname(fileURLToPath(import.meta.url));
const HUB = path.join(dir0, '..', 'hub.mjs');
const STORE_VAR = 'REPORT_HUB_DIR';
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'hub-'));
const md = (d, name, title) => { const f = path.join(d, name); fs.writeFileSync(f, `# ${title}\n\n## One\n\nShort text.\n`); return f; };
const envFor = (store) => ({ ...process.env, [STORE_VAR]: store });
const cli = (store, ...a) => execFileSync('node', [HUB, ...a], { encoding: 'utf8', env: envFor(store) });

test('hub ops: add after, folders, move before, pin, soft archive/delete, purge via CLI only', () => {
  const h = { folders: [], reports: [] };
  applyHub(h, { op: 'add', id: 'a', title: 'A', folder: 'Work' });
  applyHub(h, { op: 'add', id: 'c', title: 'C' });
  applyHub(h, { op: 'add', id: 'b', title: 'B', after: 'a' });
  assert.deepEqual(h.reports.map((r) => r.id), ['a', 'b', 'c']);
  assert.equal(h.reports[1].folder, h.folders[0].id); // follow-up joins the source's folder
  assert.equal(h.reports[1].after, 'a');
  applyHub(h, { op: 'move', id: 'c', folder: 'Work', before: 'a' });
  assert.deepEqual(h.reports.map((r) => r.id), ['c', 'a', 'b']);
  applyHub(h, { op: 'move', id: 'c', folder: '' });
  assert.equal(h.reports.find((r) => r.id === 'c').folder, null);
  applyHub(h, { op: 'icon', id: 'a', icon: '📊' });
  assert.equal(h.reports.find((r) => r.id === 'a').icon, '📊');
  applyHub(h, { op: 'pin', id: 'a' });
  applyHub(h, { op: 'archive', id: 'b' });
  applyHub(h, { op: 'delete', id: 'c' });
  assert.equal(h.reports.length, 3); // soft
  applyHub(h, { op: 'folder-rename', id: 'Work', name: 'Work v2' });
  assert.equal(h.folders[0].name, 'Work v2');
  assert.throws(() => applyHub(h, { op: 'add', id: 'a', title: 'dup' }));
  assert.throws(() => applyHub(h, { op: 'purge' }));
  const store = tmp();
  hubOp({ op: 'add', id: 'x', title: 'X' }, store);
  hubOp({ op: 'delete', id: 'x' }, store);
  assert.equal(loadHub(store).reports.length, 1);
  assert.equal(purgeHub(store), 1);
  assert.equal(loadHub(store).reports.length, 0);
  const log = fs.readFileSync(paths(store).log, 'utf8').trim().split('\n').map(JSON.parse);
  assert.deepEqual(log.map((l) => l.op.op), ['add', 'delete', 'purge']);
});

test('concurrent adds from two processes lose nothing', async () => {
  const store = tmp(), src = tmp();
  const f = md(src, 'r.md', 'Race');
  const run = (tag) => new Promise((res, rej) => {
    const code = `import(${JSON.stringify(HUB)}).then((m) => { for (let i = 0; i < 12; i++) m.addReport(${JSON.stringify(store)}, ${JSON.stringify(f)}, { title: '${tag}' + i, id: '${tag}-' + i, folder: 'F' }); });`;
    const p = spawn('node', ['-e', code], { env: envFor(store), stdio: 'inherit' });
    p.on('exit', (c) => (c ? rej(new Error('exit ' + c)) : res()));
  });
  await Promise.all([run('a'), run('b')]);
  const h = loadHub(store);
  assert.equal(h.reports.length, 24);
  assert.equal(h.folders.filter((x) => x.name === 'F').length, 1);
  assert.equal(fs.readFileSync(paths(store).log, 'utf8').trim().split('\n').length, 24);
});

test('CLI add renders, links follow-ups, prints a reference; server: live hub, per-report comments, ref', async () => {
  const store = tmp(), src = tmp();
  const out = cli(store, 'add', md(src, 'one.md', 'First report'), '--folder', 'Work');
  const id1 = out.match(/^added (\S+)/)[1];
  assert.match(out, /Full context: node .*comments\.mjs show .*comments\.json <id>/);
  assert.match(out, new RegExp(`hub\\.mjs add --after ${id1} --folder "Work"`));
  assert.ok(fs.existsSync(path.join(store, 'reports', id1, 'report.html')));
  const srv = createHubServer(store).listen(0, '127.0.0.1');
  await new Promise((r) => srv.once('listening', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    assert.match(await (await fetch(base + '/')).text(), /Report Hub/);
    assert.equal((await (await fetch(base + '/hub.json')).json()).reports.length, 1);
    // live refresh: an agent adds a tab, the next poll sees it
    const id2 = cli(store, 'add', md(src, 'two.md', 'Follow up'), '--after', id1).match(/^added (\S+)/)[1];
    const h = await (await fetch(base + '/hub.json')).json();
    assert.deepEqual(h.reports.map((r) => r.id), [id1, id2]);
    assert.match(await (await fetch(`${base}/r/${id2}/`)).text(), /Follow up/);
    // comments stay per report
    const post = (id, b) => fetch(`${base}/r/${id}/comments`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }).then((r) => r.json());
    await post(id1, { op: 'add', anchor: { quote: 'Short' }, text: 'on one' });
    assert.equal((await (await fetch(`${base}/r/${id2}/comments`)).json()).threads.length, 0);
    assert.equal((await (await fetch(base + '/hub.json')).json()).reports[0].open, 1);
    assert.ok(fs.existsSync(path.join(store, 'reports', id1, 'comments.log.jsonl')));
    // hub ops from the page; purge refused
    const bad = await fetch(base + '/hub', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'purge' }) });
    assert.equal(bad.status, 400);
    await fetch(base + '/hub', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'archive', id: id2 }) });
    assert.equal(loadHub(store).reports[1].archived, true);
    assert.match(await (await fetch(`${base}/r/${id1}/ref`)).text(), new RegExp(`Report: First report \\(id ${id1}\\)`));
  } finally {
    srv.close();
  }
});

test('sidebar order: tabs above/below folders, folder reorder, pinned reorder, archive restore', async () => {
  const { topKeys } = await import('../hub-store.mjs');
  const h = { folders: [], reports: [], top: [] };
  for (const [id, folder] of [['a', 'F1'], ['b', 'F1'], ['c', null], ['d', 'F2'], ['e', null]]) applyHub(h, { op: 'add', id, title: id, folder });
  const f1 = h.folders[0].id, f2 = h.folders[1].id;
  assert.deepEqual(topKeys(h), [`f:${f1}`, `f:${f2}`, 'r:c', 'r:e']);
  applyHub(h, { op: 'move', id: 'e', folder: '', before: `f:${f1}` });            // loose tab above the first folder
  assert.deepEqual(h.top, ['r:e', `f:${f1}`, `f:${f2}`, 'r:c']);
  applyHub(h, { op: 'move', id: 'a', folder: '', before: 'r:c' });                // out of a folder, between folder and tab
  assert.deepEqual(h.top, ['r:e', `f:${f1}`, `f:${f2}`, 'r:a', 'r:c']);
  assert.equal(h.reports.find((r) => r.id === 'a').folder, null);
  applyHub(h, { op: 'move', id: 'c', folder: f2, before: 'd' });                 // into a folder at a position
  assert.deepEqual(h.reports.filter((r) => r.folder === f2).map((r) => r.id), ['c', 'd']);
  assert.ok(!h.top.includes('r:c'));
  applyHub(h, { op: 'folder-move', id: f2, before: 'r:e' });                     // folder reorder
  assert.deepEqual(h.top, [`f:${f2}`, 'r:e', `f:${f1}`, 'r:a']);
  assert.equal(h.folders[0].id, f2);
  applyHub(h, { op: 'pin', id: 'b' }); applyHub(h, { op: 'move', id: 'd', pinned: true, before: 'b' });
  assert.deepEqual(h.reports.filter((r) => r.pinned).map((r) => r.id), ['d', 'b']);
  applyHub(h, { op: 'move', id: 'd', folder: '', before: null });                // dragged out of Pinned = unpinned
  assert.ok(!h.reports.find((r) => r.id === 'd').pinned);
  applyHub(h, { op: 'folder-archive', id: f1 }); applyHub(h, { op: 'folder-delete', id: f1 });
  applyHub(h, { op: 'folder-restore', id: f1 });
  assert.ok(!h.folders.find((f) => f.id === f1).archived && !h.folders.find((f) => f.id === f1).deleted);
});

test('hub page: pointer + touch drag, insertion line, Pinned on top, one header row', () => {
  const html = fs.readFileSync(new URL('../../templates/hub.html', import.meta.url), 'utf8');
  assert.match(html, /function draggable\(row,kind,id\)/);
  assert.match(html, /addEventListener\('touchstart'/);
  assert.match(html, /\.dropline\{/);
  assert.doesNotMatch(html, /ondragstart/);
  assert.ok(html.indexOf("el('div','pins')") < html.indexOf("renderKeys(list,hub.top"), 'Pinned is drawn before folders');
  assert.match(html, /Copy comment reference/);
  assert.match(html, /id="focusBtn"/);
  assert.match(html, /id="exportBtn"/);            // export lane: PDF became Export ▾ (one button, no split)
  assert.doesNotMatch(html, /id="(pdfBtn|pdfMore)"/);
  assert.doesNotMatch(html, /id="(hubCmt|hubNeed|moreBtn|newTab)"/);
  const rep = reportTemplate();
  assert.match(rep, /html\.in-hub \.top\{display:none\}/);
});
