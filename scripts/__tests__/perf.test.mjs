import { test } from 'node:test';
import assert from 'node:assert/strict';
import './tmp-clean.mjs'; // removes this file's temp dirs on exit
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addReport } from '../hub.mjs';
import { createHubServer, hubView, search } from '../serve-report.mjs';
import { applyToFile } from '../comments-store.mjs';

// Server-side speed budget (the browser side is __tests__/speed-ui.e2e.mjs). Median of 15 runs, ms.
const BUDGET = { hubJson: 30, reportPage: 30, commentSave: 25, search: 40 };
// A time only means something on a quiet machine. Above this 1-minute load (several lanes share this laptop) the
// test SKIPS with the load in the message; it never fails on a busy machine. REPORT_PERF_LOAD_MAX changes the 8.
const LOAD_MAX = Number(process.env.REPORT_PERF_LOAD_MAX || 8);
const load1 = () => os.loadavg()[0];
const median = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];

function store(n = 30) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'perf-'));
  const demo = fs.readFileSync(new URL('../../examples/demo-report.md', import.meta.url), 'utf8');
  const ids = [];
  for (let i = 0; i < n; i++) { const f = path.join(dir, `r${i}.md`); fs.writeFileSync(f, demo.replace(/^# .*/m, `# Report ${i}`)); ids.push(addReport(dir, f, { folder: `F${i % 4}` })); }
  return { dir, ids };
}

test('speed budget: hub.json, report page, comment save, search stay fast with 30 reports', async (t) => {
  const before = load1();
  if (before >= LOAD_MAX) return t.skip(`machine busy: 1-minute load ${before.toFixed(1)} is over ${LOAD_MAX}, so times would not count. Run again when it is quiet.`);
  const { dir, ids } = store();
  const id = ids[ids.length - 1];
  const srv = createHubServer(dir, { live: false }).listen(0);
  await new Promise((r) => srv.once('listening', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const time = async (fn) => { const out = []; for (let i = 0; i < 15; i++) { const s = performance.now(); await fn(); out.push(performance.now() - s); } return median(out); };
  const runs = {
    hubJson: () => fetch(base + '/hub.json').then((r) => r.json()),
    reportPage: () => fetch(`${base}/r/${id}/`).then((r) => r.text()),
    commentSave: () => fetch(`${base}/r/${id}/comments`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'add', author: 'you', text: 'x', anchor: { quote: 'canary' } }) }).then((r) => r.json()),
    search: () => fetch(base + '/search?q=checkout').then((r) => r.json()),
  };
  // up to 3 short bursts; the best median per answer counts (one slow burst is a busy moment, not slow code)
  const got = {};
  for (let burst = 0; burst < 3; burst++) {
    for (const [k, fn] of Object.entries(runs)) { const m = await time(fn); got[k] = Math.min(got[k] ?? Infinity, m); }
    if (Object.entries(got).every(([k, v]) => v < BUDGET[k])) break;
  }
  srv.close();
  const over = Object.entries(got).filter(([k, v]) => v >= BUDGET[k]).map(([k, v]) => `${k}: ${v.toFixed(1)} ms > budget ${BUDGET[k]} ms`);
  const after = load1();
  if (over.length && after >= LOAD_MAX) return t.skip(`machine got busy during the run: 1-minute load ${after.toFixed(1)} is over ${LOAD_MAX} (${over.join('; ')}). Not counted. Run again when it is quiet.`);
  assert.equal(over.length, 0, `${over.join('; ')} [1-minute load ${before.toFixed(1)} -> ${after.toFixed(1)}, under ${LOAD_MAX}: this counts]`);
  t.diagnostic(`load ${before.toFixed(1)} -> ${after.toFixed(1)}; ` + Object.entries(got).map(([k, v]) => `${k} ${v.toFixed(1)} ms`).join(', '));
});

// The kept values (open counts, search text) must never be older than their file. These run at any load.
test('speed caches stay fresh: a comment, a resolve and a write by another process show in hub.json at once', () => {
  const { dir, ids } = store(3);
  const cf = (id) => path.join(dir, 'reports', id, 'comments.json');
  const open = (id) => hubView(dir).reports.find((r) => r.id === id).open;
  assert.equal(open(ids[0]), 0);
  const d = applyToFile(cf(ids[0]), { op: 'add', author: 'you', text: 'a', anchor: { quote: 'canary' } });
  assert.equal(open(ids[0]), 1);
  assert.equal(open(ids[0]), 1, 'the second read (kept value) agrees');
  applyToFile(cf(ids[0]), { op: 'add', author: 'you', text: 'b', anchor: { quote: 'canary' } });
  assert.equal(open(ids[0]), 2);
  applyToFile(cf(ids[0]), { op: 'resolve', threadId: d.threads[0].id });
  assert.equal(open(ids[0]), 1);
  assert.equal(open(ids[1]), 0, 'another report is not touched');
  // a file put in place by something else (team sync, a restore): same length, other content
  const doc = JSON.parse(fs.readFileSync(cf(ids[0]), 'utf8'));
  for (const th of doc.threads) th.status = th.status === 'open' ? 'resolved' : 'open';
  const tmp = cf(ids[0]) + '.x'; fs.writeFileSync(tmp, JSON.stringify(doc, null, 2) + '\n'); fs.renameSync(tmp, cf(ids[0]));
  assert.equal(open(ids[0]), 1, 'one open, one resolved, swapped');
  fs.rmSync(cf(ids[0]));
  assert.equal(open(ids[0]), 0, 'a removed comments file counts as none');
  const hv = hubView(dir);
  assert.ok(hv.shell > 50000, 'hub.json carries the size of the page code every report has');
  assert.ok(hv.reports.every((r) => r.v > 0 && r.size > hv.shell), 'version and size of every report');
});

test('speed caches stay fresh: search follows a rewritten report.md, a new title and a deleted report', () => {
  const { dir, ids } = store(3);
  const md = path.join(dir, 'reports', ids[0], 'report.md');
  assert.equal(search(dir, 'wombatzz').length, 0);
  assert.equal(search(dir, 'checkout').length, 3);
  fs.writeFileSync(md, fs.readFileSync(md, 'utf8') + '\nA line about wombatzz.\n');
  assert.deepEqual(search(dir, 'wombatzz').map((r) => r.id), [ids[0]]);
  assert.match(search(dir, 'wombatzz')[0].snippet, /wombatzz/);
  // same length, other words (an in-place edit)
  // (search lane: the new word is far from the old one in spelling, because the search now forgives typos)
  fs.writeFileSync(md, fs.readFileSync(md, 'utf8').replace('wombatzz', 'quokkaxx'));
  assert.equal(search(dir, 'wombatzz').length, 0);
  assert.equal(search(dir, 'quokkaxx').length, 1);
  const both = search(dir, 'QUOKKAXX canary'); // case does not matter; ANY word matches, the report with every word comes first
  assert.equal(both.length, 3);
  assert.deepEqual([both[0].id, both[0].n, both[0].words, both[1].n], [ids[0], 2, 2, 1]);
  fs.rmSync(md);
  assert.equal(search(dir, 'quokkaxx').length, 0, 'a removed report.md is not found by its old text');
  const byTitle = search(dir, 'report').find((r) => r.id === ids[0]);
  assert.ok(byTitle && byTitle.snippet === '', 'it is still found by its title, with no text snippet');
});
