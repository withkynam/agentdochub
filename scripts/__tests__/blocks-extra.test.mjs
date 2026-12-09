import { test } from 'node:test';
import assert from 'node:assert/strict';
import './tmp-clean.mjs'; // removes this file's temp dirs on exit
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { renderBody, renderChart, renderKpi } from '../report-lib.mjs';
import { applyChecklist, checkToFile, loadChecklist } from '../checklist-store.mjs';
import { addReport } from '../hub.mjs';
import { createHubServer, search } from '../serve-report.mjs';
import { plist } from '../hub-autostart.mjs';
import { renderChecklist } from '../blocks-extra.mjs';
import { chartToVegaLite, flowToMermaid, graphToMermaid, timelineToMermaid } from '../viz.mjs';
process.env.REPORT_TZ = 'UTC';
process.env.REPORT_TZ_LABEL = 'UTC';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'blk-'));

test('line chart: one polyline per series, legend, wide + phone versions; sparkline in a KPI tile', () => {
  const h = renderChart({ type: 'line', title: 'Per day', labels: ['12-02', '12-03', '12-04'], series: [{ name: 'queue', values: [1, 5, 9] }, { name: 'direct', values: [9, 4, 2], status: 'watch' }] });
  const wide = h.split('v-narrow')[0];
  assert.equal((wide.match(/<polyline class="ln/g) || []).length, 2);
  assert.match(h, /legend[\s\S]*queue[\s\S]*direct/);
  assert.match(h, /v-narrow/);
  assert.match(renderKpi([{ label: 'x', value: 3, trend: [1, 2, 3], status: 'ok' }]), /<svg class="spark"[\s\S]*s-ok/);
  assert.doesNotMatch(renderKpi([{ label: 'x', value: 3 }]), /spark/);
});

test('progress, compare, graph blocks render from fenced JSON', () => {
  const r = renderBody([
    '```progress', '{"items":[{"label":"Specs","done":3,"total":4},{"label":"Done","done":2,"total":2}]}', '```', '',
    '```compare', '{"rows":[{"label":"Load ms","before":900,"after":600,"better":"down"},{"label":"Tests","before":10,"after":8}]}', '```', '',
    '```graph', '{"nodes":[{"id":"a","label":"Branch"},{"id":"b","label":"Queue"},{"id":"c","label":"Main","status":"ok"}],"edges":[["a","b"],["b","c"],["c","a"]]}', '```', '',
  ].join('\n')).html;
  assert.match(r, /3 \/ 4 <span class="mut">75%<\/span>/);
  assert.match(r, /class="pg-f s-done" style="width:100%"/);
  assert.match(r, /dl good">▼ -300 \(-33%\)/); // lower is better here
  assert.match(r, /dl worse">▼ -2 \(-20%\)/);
  assert.equal((r.match(/class="fbox/g) || []).length, 3);
  assert.equal((r.match(/marker-end="url\(#gh\)"/g) || []).length, 3); // cycle edge still drawn
  assert.doesNotMatch(r, /block-err/);
});

test('checklist: stable ids, saved op-based with a log, bad ops refused', () => {
  const r = renderBody('```checklist\n{"title":"Todo","items":[{"text":"one"},{"id":"two","text":"two","done":true}]}\n```\n\n```checklist\n{"items":["x"]}\n```\n').html;
  assert.match(r, /data-cl="list1" data-item="t[0-9a-z]+" data-old="i1"/);
  assert.match(r, /data-item="two" checked/);
  assert.match(r, /data-cl="list2"/);
  assert.match(r, /1 \/ 2/);
  const d = tmp(), f = path.join(d, 'checklist.json');
  checkToFile(f, { op: 'check', list: 'list1', item: 'i1', done: true });
  checkToFile(f, { op: 'check', list: 'list1', item: 'two', done: false });
  assert.equal(loadChecklist(f).lists.list1.i1.done, true);
  assert.equal(loadChecklist(f).lists.list1.two.done, false);
  assert.equal(fs.readFileSync(path.join(d, 'checklist.log.jsonl'), 'utf8').trim().split('\n').length, 2);
  assert.throws(() => applyChecklist({ lists: {} }, { op: 'wipe' }));
});

test('hub: images copied into the report, served; checklist route; search across titles and text', async () => {
  const store = tmp(), src = tmp();
  fs.writeFileSync(path.join(src, 'shot.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  fs.writeFileSync(path.join(src, 'r.md'), '# Rooms status\n\nThe zebra test passed.\n\n![phone](shot.png)\n\n```checklist\n{"items":["fix it"]}\n```\n');
  fs.writeFileSync(path.join(src, 'o.md'), '# Other\n\nNothing here.\n');
  const id = addReport(store, path.join(src, 'r.md'), {});
  addReport(store, path.join(src, 'o.md'), {});
  assert.match(fs.readFileSync(path.join(store, 'reports', id, 'report.md'), 'utf8'), /!\[phone\]\(assets\/shot\.png\)/);
  assert.deepEqual(search(store, 'zebra').map((x) => x.id), [id]);
  assert.deepEqual(search(store, 'rooms').map((x) => x.id), [id]);
  // search lane: ANY typed word matches now; each result says how many of the words it holds
  assert.deepEqual(search(store, 'zebra nothing').map((x) => [x.n, x.words]), [[1, 2], [1, 2]]);
  assert.equal(search(store, 'zebra qqqqzz').length, 1);
  assert.equal(search(store, 'qqqqzz').length, 0);
  const srv = createHubServer(store).listen(0, '127.0.0.1');
  await new Promise((r) => srv.once('listening', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    const img = await fetch(`${base}/r/${id}/assets/shot.png`);
    assert.equal(img.headers.get('content-type'), 'image/png');
    assert.equal((await fetch(`${base}/r/${id}/assets/../report.md`)).status, 404);
    const post = await fetch(`${base}/r/${id}/checklist`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'check', list: 'list1', item: 'i1', done: true }) });
    assert.equal((await post.json()).lists.list1.i1.done, true);
    assert.equal((await (await fetch(`${base}/search?q=zebra`)).json())[0].id, id);
  } finally {
    srv.close();
  }
});

test('autostart plist: hub command, plain log path, keep alive', () => {
  const x = plist({ repo: '/r/app', port: 4790, node: '/usr/local/bin/node' });
  assert.match(x, /<string>[^<]*\/scripts\/serve-report\.mjs<\/string>\s*<string>--hub<\/string>\s*<string>--port<\/string>\s*<string>4790<\/string>/);
  assert.match(x, /Library\/Logs\/[\w.-]+\.log/);
  assert.match(x, /<key>KeepAlive<\/key><true\/>/);
  assert.match(x, /<key>RunAtLoad<\/key><true\/>/);
});

test('checklist: plain string items keep their text', () => {
  const html = renderChecklist({ items: ['Fix the tests', { text: 'Ship', done: true }] });
  assert.match(html, /<span>Fix the tests<\/span>/);
  assert.match(html, /<span>Ship<\/span>/);
});

test('viz: charts become Vega-Lite specs, diagrams become Mermaid; SVG fallback kept', () => {
  for (const type of ['bar', 'hbar', 'donut']) assert.equal(chartToVegaLite({ type, data: [{ label: 'A', value: 1 }] }).$schema.includes('vega-lite'), true);
  assert.ok(chartToVegaLite({ type: 'line', labels: ['a'], series: [{ name: 's', values: [1] }] }).mark);
  assert.match(flowToMermaid([{ label: 'A "x" <b>', status: 'ok' }, { label: 'B' }]), /n0\["A #quot;x#quot; #lt;b#gt;"\][\s\S]*n0 --> n1[\s\S]*class n0 ok/);
  assert.match(graphToMermaid([{ id: 'a' }, { id: 'b' }], [{ from: 'a', to: 'b', label: 'uses' }]), /g0 -->\|"uses"\| g1/);
  assert.match(timelineToMermaid([{ date: '10:00', label: 'a', status: 'ok' }, { date: '11:00', label: 'b' }]), /t0\["<b>10:00<\/b>  a"\][\s\S]*t0 --- t1[\s\S]*class t0 ok/);
  const { html } = renderBody('```flow\n{"steps":["A","B"]}\n```\n\n```chart\n{"type":"bar","data":[{"label":"</script>","value":1}]}\n```\n');
  assert.match(html, /<script type="application\/json" class="viz" data-kind="mm">/);
  assert.match(html, /class="v-wide"/);
  assert.doesNotMatch(html, /"<\/script>"/);
});
