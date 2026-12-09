// Nested folders: store ops (tree, order per level, cycles, depth, archive/delete), replay determinism,
// CLI paths, and a two-clone sync over a local bare repo (no network).
import test from 'node:test';
import assert from 'node:assert/strict';
import './tmp-clean.mjs'; // removes this file's temp dirs on exit
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-folders-'));
fs.writeFileSync(path.join(tmp, 'gitconfig'), '[init]\n\tdefaultBranch = main\n');
process.env.GIT_CONFIG_GLOBAL = path.join(tmp, 'gitconfig');
process.env.GIT_CONFIG_NOSYSTEM = '1';
process.env.REPORT_TEAM_SYNC = 'off';
process.env.REPORT_TEAM_GH = 'off';

const core = await import('../hub-core.mjs');
const { applyHub, childKeys, topKeys, pathName, parentOf, homeOf, MAX_DEPTH, purgeFolders } = core;
const { hubOp, loadHub, replayHub, paths } = await import('../hub-store.mjs');
const { replayText } = await import('../oplog-core.mjs');

const empty = () => ({ folders: [], reports: [], top: [], order: {} });
const fid = (h, p) => (h.folders.find((f) => !f.deleted && pathName(h, f.id) === p) || {}).id;
const kids = (h, p) => childKeys(h, p ? fid(h, p) : null);

test('nest 3 deep with a path; tabs and subfolders share one ordered list per level', () => {
  const h = empty();
  applyHub(h, { op: 'folder-add', name: 'A/B/C', _fid: ['a', 'b', 'c'] });
  assert.deepEqual(h.folders.map((f) => [f.id, f.parent || null]), [['a', null], ['b', 'a'], ['c', 'b']]);
  assert.equal(pathName(h, 'c'), 'A/B/C');
  applyHub(h, { op: 'add', id: 't1', title: 'T1', folder: 'A/B' });
  applyHub(h, { op: 'add', id: 't2', title: 'T2', folder: 'b' });
  assert.deepEqual(childKeys(h, 'b'), ['f:c', 'r:t1', 'r:t2']);
  applyHub(h, { op: 'move', id: 't2', folder: 'b', before: 'f:c' });                 // tab above a subfolder
  assert.deepEqual(childKeys(h, 'b'), ['r:t2', 'f:c', 'r:t1']);
  applyHub(h, { op: 'folder-move', id: 'c', before: 'r:t2' });                        // level taken from `before`
  assert.deepEqual(childKeys(h, 'b'), ['f:c', 'r:t2', 'r:t1']);
  // folder-add parent + existing path is a no-op; a same-named folder at another level is its own folder
  applyHub(h, { op: 'folder-add', name: 'C', parent: 'b' });
  assert.equal(h.folders.length, 3);
  applyHub(h, { op: 'folder-add', name: 'C', _fid: ['c2'] });
  assert.deepEqual(topKeys(h), ['f:a', 'f:c2']);
});

test('move tabs and folders between levels, to the top and back', () => {
  const h = empty();
  applyHub(h, { op: 'folder-add', name: 'A/B', _fid: ['a', 'b'] });
  applyHub(h, { op: 'folder-add', name: 'X', _fid: ['x'] });
  applyHub(h, { op: 'add', id: 't', title: 't', folder: 'b' });
  applyHub(h, { op: 'move', id: 't', folder: 'x' });
  assert.equal(homeOf(h, h.reports[0]), 'x');
  assert.deepEqual(childKeys(h, 'b'), []);
  applyHub(h, { op: 'move', id: 't', folder: '', before: 'f:a' });                   // loose at the top, above A
  assert.deepEqual(topKeys(h), ['r:t', 'f:a', 'f:x']);
  applyHub(h, { op: 'folder-move', id: 'x', parent: 'b' });                           // X into A/B
  assert.equal(pathName(h, 'x'), 'A/B/X');
  assert.deepEqual(topKeys(h), ['r:t', 'f:a']);
  applyHub(h, { op: 'folder-move', id: 'b', parent: null, before: 'f:a' });           // B (with X) to the top
  assert.deepEqual(topKeys(h), ['r:t', 'f:b', 'f:a']);
  assert.equal(pathName(h, 'x'), 'B/X');
  applyHub(h, { op: 'move', id: 't', folder: 'B/X' });                                // by path
  assert.equal(homeOf(h, h.reports[0]), 'x');
});

test('cycles are refused without changing anything; depth limit is 5', () => {
  const h = empty();
  applyHub(h, { op: 'folder-add', name: 'A/B/C', _fid: ['a', 'b', 'c'] });
  const before = JSON.stringify(h);
  assert.throws(() => applyHub(h, { op: 'folder-move', id: 'a', parent: 'c' }), /into itself/);
  assert.throws(() => applyHub(h, { op: 'folder-move', id: 'a', parent: 'a' }), /into itself/);
  assert.equal(JSON.stringify(h), before);
  assert.equal(MAX_DEPTH, 5);
  applyHub(h, { op: 'folder-add', name: 'A/B/C/D/E', _fid: ['d', 'e'] });
  assert.throws(() => applyHub(h, { op: 'folder-add', name: 'F', parent: 'e' }), /at most 5/);
  assert.throws(() => applyHub(h, { op: 'folder-add', name: 'A/B/C/D/E/F/G' }), /at most 5/);
  assert.equal(h.folders.length, 5, 'a refused path creates no partial levels');
  applyHub(h, { op: 'folder-add', name: 'P/Q', _fid: ['p', 'q'] });                   // height 2
  assert.throws(() => applyHub(h, { op: 'folder-move', id: 'p', parent: 'd' }), /at most 5/); // 4 + 2 > 5
  applyHub(h, { op: 'folder-move', id: 'p', parent: 'b' });                           // 2 + 2 ok
  assert.equal(pathName(h, 'q'), 'A/B/P/Q');
  assert.throws(() => applyHub(h, { op: 'add', id: 'z', title: 'z', folder: 'A/B/C/D/E/F' }), /at most 5/);
});

test('archive/restore keeps the path; delete lifts children one level and restore brings them back; purge re-parents', () => {
  const h = empty();
  applyHub(h, { op: 'folder-add', name: 'A/B/C', _fid: ['a', 'b', 'c'] });
  applyHub(h, { op: 'add', id: 't', title: 't', folder: 'b' });
  applyHub(h, { op: 'folder-archive', id: 'b' });
  applyHub(h, { op: 'folder-restore', id: 'b' });
  assert.equal(pathName(h, 'c'), 'A/B/C');
  assert.deepEqual(childKeys(h, 'a'), ['f:b']);
  applyHub(h, { op: 'folder-delete', id: 'b' });
  assert.equal(parentOf(h, h.folders.find((f) => f.id === 'c')), 'a');
  assert.equal(homeOf(h, h.reports[0]), 'a');
  assert.deepEqual(childKeys(h, 'a'), ['f:c', 'r:t'], 'children take the deleted folder\'s place');
  assert.equal(pathName(h, 'c'), 'A/C');
  applyHub(h, { op: 'folder-restore', id: 'b' });
  assert.equal(pathName(h, 'c'), 'A/B/C');
  assert.equal(homeOf(h, h.reports[0]), 'b');
  applyHub(h, { op: 'folder-delete', id: 'b' });
  purgeFolders(h);
  assert.equal(h.folders.find((f) => f.id === 'c').parent, 'a');
  assert.equal(h.reports[0].folder, 'a');
  // old flat stores (no parent, no order) read as top-level folders, unchanged
  const flat = { folders: [{ id: 'f1', name: 'F1' }, { id: 'f2', name: 'F2' }], reports: [{ id: 'r', title: 'r', folder: 'f2' }], top: ['f:f2', 'f:f1'] };
  assert.deepEqual(topKeys(flat), ['f:f2', 'f:f1']);
  assert.deepEqual(childKeys(flat, 'f2'), ['r:r']);
});

test('deterministic replay: two clones whose union-merged logs interleave in different orders build the same tree', () => {
  const t0 = Date.parse('2026-12-08T00:00:00Z');
  const line = (i, who, op) => JSON.stringify({ at: new Date(t0 + i * 1000).toISOString(), oid: `${who}${i}`, by: { name: who }, op });
  const A = [
    line(1, 'a', { op: 'folder-add', name: 'Work/Plans', _fid: ['work', 'plans'] }),
    line(3, 'a', { op: 'add', id: 'r1', title: 'r1', folder: 'plans' }),
    line(5, 'a', { op: 'folder-move', id: 'ideas', parent: 'plans' }),         // A: Ideas into Plans
    line(7, 'a', { op: 'move', id: 'r2', folder: 'ideas' }),
  ];
  const B = [
    line(2, 'b', { op: 'folder-add', name: 'Ideas', _fid: ['ideas'] }),
    line(4, 'b', { op: 'add', id: 'r2', title: 'r2', folder: 'ideas' }),
    line(6, 'b', { op: 'folder-move', id: 'plans', parent: 'ideas' }),        // B: Plans into Ideas = cycle after A's move
    line(8, 'b', { op: 'folder-delete', id: 'work' }),
  ];
  const step = (h, e) => applyHub(h, e.op);
  const one = replayText([...A, ...B].join('\n'), empty, step);
  const two = replayText([...B, ...A.slice(2), ...A.slice(0, 2)].join('\n'), empty, step);
  const dup = replayText([...A, ...B, ...A].join('\n'), empty, step);         // union merge may duplicate lines
  assert.equal(JSON.stringify(one.doc), JSON.stringify(two.doc));
  assert.equal(JSON.stringify(one.doc), JSON.stringify(dup.doc));
  assert.equal(one.skipped, 1, 'the later move that would make a cycle is skipped on every clone');
  assert.equal(pathName(one.doc, 'ideas'), 'Plans/Ideas', 'Work deleted: Plans lifted to the top');
  assert.deepEqual(childKeys(one.doc, 'plans'), ['r:r1', 'f:ideas']);
});

test('store + CLI: folder add "Parent/Child", add --folder "A/B", move <id> "A/B", folder move, list shows paths; replay matches', () => {
  const dir = fs.mkdtempSync(path.join(tmp, 'store-'));
  const HUB = new URL('../hub.mjs', import.meta.url).pathname;
  const cli = (...a) => execFileSync(process.execPath, [HUB, ...a], { encoding: 'utf8', env: { ...process.env, REPORT_HUB_DIR: dir, REPORT_NO_AUTOSTART: '1' } });
  const md = path.join(dir, 'one.md');
  fs.writeFileSync(md, '# One\n\nHello.\n');
  cli('folder', 'add', 'Parent/Child');
  const out = cli('add', md, '--folder', 'Work/Q4', '--title', 'One');
  const id = out.match(/added (\S+)/)[1];
  assert.match(cli('list'), new RegExp(`${id}  \\[Work/Q4\\]`));
  cli('move', id, 'Parent/Child');
  assert.match(cli('list'), /\[Parent\/Child\]/);
  cli('folder', 'move', 'Q4', 'Parent/Child');
  const h = loadHub(dir);
  assert.equal(pathName(h, fid(h, 'Parent/Child/Q4')), 'Parent/Child/Q4');
  cli('folder', 'move', 'Q4', '');
  assert.ok(fid(loadHub(dir), 'Q4'));
  assert.throws(() => cli('folder', 'add', 'L1/L2/L3/L4/L5/L6'), /at most 5/);
  hubOp({ op: 'folder-add', name: 'Inner', parent: fid(loadHub(dir), 'Parent/Child') }, dir);
  assert.equal(JSON.stringify(replayHub(dir)), JSON.stringify(loadHub(dir)), 'hub.json = replay of the logs');
});

test('two clones (local bare repo): folder ops from both sides converge to the same tree', async () => {
  const { init, join, sync } = await import('../team.mjs');
  const { addReport } = await import('../hub.mjs');
  const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const root = path.join(tmp, 'sync');
  const bare = path.join(root, 'remote.git');
  fs.mkdirSync(bare, { recursive: true });
  git(bare, 'init', '-q', '--bare', '-b', 'main');
  const A = path.join(root, 'A');
  fs.mkdirSync(A);
  git(A, 'init', '-q', '-b', 'main');
  git(A, 'config', 'user.name', 'Alice Ng'); git(A, 'config', 'user.email', 'alice@example.com');
  const md = path.join(root, 'r.md');
  fs.writeFileSync(md, '# Plan\n\nIntro.\n');
  const id = addReport(A, md, { title: 'Plan', folder: 'Team/Plans' });
  assert.equal(init(A, bare).error, null);
  const B = path.join(root, 'B');
  await join(bare, { dir: B, configure: false });
  git(B, 'config', 'user.name', 'Bob Tran'); git(B, 'config', 'user.email', 'bob@example.com');
  assert.equal(pathName(loadHub(B), homeOf(loadHub(B), loadHub(B).reports[0])), 'Team/Plans');

  // concurrent edits: A nests a new folder and moves the tab; B creates its own subtree and moves Plans under it
  hubOp({ op: 'folder-add', name: 'Team/Plans/Q1' }, A);
  hubOp({ op: 'move', id, folder: 'Team/Plans/Q1' }, A);
  await new Promise((r) => setTimeout(r, 5));
  hubOp({ op: 'folder-add', name: 'Archive/2026' }, B);
  hubOp({ op: 'folder-move', id: fid(loadHub(B), 'Team/Plans'), parent: fid(loadHub(B), 'Archive/2026') }, B);
  await sync(A); await sync(B); await sync(A);
  const a = loadHub(A), b = loadHub(B);
  const shape = (h) => JSON.stringify({ paths: h.folders.filter((f) => !f.deleted).map((f) => pathName(h, f.id)).sort(), tab: pathName(h, homeOf(h, h.reports[0])), top: topKeys(h), order: Object.fromEntries(h.folders.map((f) => [f.id, childKeys(h, f.id)])) });
  assert.equal(shape(a), shape(b));
  assert.equal(JSON.parse(shape(a)).tab, 'Archive/2026/Plans/Q1');
});
