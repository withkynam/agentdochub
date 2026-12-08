import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { renderBody, renderReport, BlockError } from '../report-lib.mjs';
import { VIZ_KINDS, VIZ_EX, validateViz, sankeyToMermaid, quadrantToMermaid, ganttToMermaid, sequenceToMermaid, mindmapToMermaid, pieToMermaid, journeyToMermaid, waterfallRows, radarToVegaLite, bulletToVegaLite } from '../blocks-viz.mjs';
process.env.REPORT_TZ = 'UTC';

const fence = (k, j) => '```' + k + '\n' + j + '\n```\n';
const MM = ['sankey', 'quadrant', 'gantt', 'sequence', 'mindmap', 'pie', 'journey'];
const gallery = fs.readFileSync(new URL('../../examples/blocks-gallery.md', import.meta.url), 'utf8');

test('every new block: EX example renders in figure.chart with caption slot, fallback and viz tag', () => {
  for (const k of VIZ_KINDS) {
    const { html, errors } = renderBody(fence(k, VIZ_EX[k].replace('{', '{"title":"T is up",')), { repoRoot: null });
    assert.deepEqual(errors, [], k);
    assert.match(html, new RegExp(`<figure class="chart chart-${k}"><figcaption>T is up</figcaption>`), k);
    assert.match(html, k === 'mindmap' ? /<div class="v-fb"><div class="mm-fb"><b>/ : /<table>/, `${k} has an HTML fallback`);
    if (k === 'scorecard') assert.doesNotMatch(html, /class="viz"/);
    else assert.match(html, new RegExp(`class="viz" data-kind="${MM.includes(k) ? 'mm' : 'vl'}"`), k);
  }
});

test('gallery renders all 17 blocks with no errors; strict page inlines blocks.css once', () => {
  const r = renderBody(gallery, { repoRoot: null });
  assert.deepEqual(r.errors, []);
  for (const k of VIZ_KINDS) assert.match(r.html, new RegExp(`chart chart-${k}"`), k);
  const page = renderReport(gallery, { strict: true, template: '<html><head></head><body>{{BODY}}</body></html>', repoRoot: null });
  assert.equal((page.match(/<style id="blocks-css">/g) || []).length, 1);
  assert.match(page, /\.viz-on>\.v-fb\{display:none/);
  const plain = renderReport('# x\n\nhi\n', { template: '<html><head></head><body>{{BODY}}</body></html>', repoRoot: null });
  assert.doesNotMatch(plain, /blocks-css/);
});

test('fence kind must be the whole word (```pie-chart is a normal code block)', () => {
  const h = renderBody('```pie-chart\nnot json\n```\n', { repoRoot: null });
  assert.deepEqual(h.errors, []);
  assert.match(h.html, /<pre><code/);
});

test('strict mode: helpful errors with a "fix it like" example', () => {
  const cases = [
    ['sankey', '{"links":[{"from":"A","to":"B","value":2},{"from":"B","to":"A","value":1}]}', /loop back \(A -> B -> A\)/],
    ['sankey', '{"links":[{"from":"A","to":"B","value":"2"}]}', /link 1 needs a positive number "value"/],
    ['quadrant', '{"points":[{"label":"X","x":1.5,"y":0.2}]}', /point 1 \("X"\): "x" must be a number from 0 to 1/],
    ['quadrant', '{"quadrants":{"top":"A"},"points":[{"label":"X","x":0.5,"y":0.2}]}', /"quadrants" keys must be topRight/],
    ['gantt', '{"tasks":[{"label":"Build","start":"12/01"}]}', /"start" must be a date like "2026-12-01"/],
    ['gantt', '{"tasks":[{"label":"Build","start":"2026-12-05","end":"2026-12-01"}]}', /"end" must be a date on or after "start"/],
    ['sequence', '{"steps":[{"from":"A","text":"hi"}]}', /step 1 needs "from", "to" and "text"/],
    ['mindmap', '{"children":["a"]}', /needs "root"/],
    ['pie', '{"data":[{"label":"A","value":-1}]}', /number "value" \(0 or more\)/],
    ['journey', '{"sections":[{"label":"Join","steps":[{"label":"Open","score":9}]}]}', /"score" must be 1 \(bad\) to 5 \(great\)/],
    ['radar', '{"axes":["A","B"],"series":[{"values":[1,2]}]}', /at least 3 "axes"/],
    ['radar', '{"axes":["A","B","C"],"series":[{"name":"P","values":[1,2]}]}', /series 1 \("P"\) needs 3 numbers/],
    ['waterfall', '{"data":[{"label":"Fix","value":-3}]}', /start with the starting level/],
    ['heatmap', '{"x":["a","b"],"y":["r"],"values":[[1]]}', /values row 1 \("r"\) needs 2 numbers/],
    ['bullet', '{"rows":[{"label":"LCP","value":2}]}', /number "target"/],
    ['slope', '{"rows":[{"label":"x","before":1}]}', /number "after"/],
    ['dumbbell', '{"better":"less","rows":[{"label":"x","before":1,"after":2}]}', /"better" must be "up" or "down"/],
    ['scatter', '{"points":[{"label":"a","x":1}]}', /number "y"/],
    ['multiples', '{"labels":["a","b"],"panels":[{"name":"P","values":[1]}]}', /panel 1 \("P"\) needs 2 numbers/],
    ['combo', '{"labels":["a"],"bars":{"name":"B","values":[1]}}', /"line" needs \{"name","values"/],
    ['scorecard', '{"rows":[{"label":"Uptime","status":"green"}]}', /row 1 \("Uptime"\): "status" must be one of ok, watch, bad/],
  ];
  for (const [k, j, re] of cases) {
    assert.throws(() => validateViz(k, JSON.parse(j)), re, k);
    assert.throws(() => renderReport(fence(k, j), { strict: true, template: '{{BODY}}', repoRoot: null }), (e) => e instanceof BlockError && re.test(e.message) && e.message.includes(`fix it like: \`\`\`${k}`), k);
  }
  assert.equal(validateViz('kpi', []), false);
});

test('mermaid text: theme vars as var(--x), unsafe characters stripped', () => {
  const s = sankeyToMermaid([{ from: 'a,b', to: 'c', value: 3 }]);
  assert.match(s, /^%%\{init: .*"linkColor":"var\(--c1\)".*\}%%\nsankey-beta\n\n"a,b",c,3$/);
  const q = quadrantToMermaid({ x: ['Low: e', 'High'], quadrants: { topLeft: 'Do now' }, points: [{ label: 'A [x]', x: 0.2, y: 0.9, status: 'bad' }] });
  assert.match(q, /x-axis Low e --> High/);
  assert.match(q, /quadrant-2 Do now/);
  assert.match(q, /A x: \[0\.200, 0\.900\] color: var\(--sbad\), radius: 7/);
  const g = ganttToMermaid({ tasks: [{ label: 'Build: it', start: '2026-12-01', end: '2026-12-03', status: 'done' }, { label: 'QA', start: '2026-12-03', days: 2, status: 'bad', section: 'Prove' }] });
  assert.match(g, /section Plan\n {2}Build it :done, t0, 2026-12-01, 2026-12-03/);
  assert.match(g, /section Prove\n {2}QA :crit, t1, 2026-12-03, 2d/);
  const sq = sequenceToMermaid({ steps: [{ from: 'Phone', to: 'Worker', text: 'vote; now' }, { from: 'Worker', to: 'Phone', text: 'ok', reply: true }] });
  assert.match(sq, /participant p0 as Phone\n {2}participant p1 as Worker\n {2}p0->>p1: vote now\n {2}p1-->>p0: ok/);
  assert.match(mindmapToMermaid({ root: 'R', children: [{ label: 'A', children: ['b'] }] }), /mindmap\n {2}root\(\("R"\)\)\n {4}m1\["A"\]\n {6}m2\["b"\]/);
  assert.match(pieToMermaid({ data: [{ label: 'A "x"', value: 2, status: 'ok' }] }), /"pie1":"var\(--sok\)".*\npie showData\n {2}"A x" : 2/);
  assert.match(journeyToMermaid({ sections: [{ label: 'Join', steps: [{ label: 'Open', score: 4, who: ['Guest', 'Host'] }] }] }), /section Join\n {4}Open: 4: Guest, Host/);
});

test('vega-lite specs: waterfall running totals, radar closed polygons, bullet as % of target', () => {
  const rows = waterfallRows({ data: [{ label: 'B', value: 100, total: true }, { label: 'f', value: -30 }, { label: 'n', value: 10 }, { label: 'N', total: true }] });
  assert.deepEqual(rows.map((r) => [r.y0, r.y1]), [[0, 100], [100, 70], [70, 80], [0, 80]]);
  const rad = radarToVegaLite({ axes: ['a', 'b', 'c'], max: 4, series: [{ name: 'S', values: [4, 2, 0] }] });
  const pts = rad.layer.at(-1).data.values;
  assert.equal(pts.length, 4);
  assert.deepEqual([pts[0].x, pts[0].y], [0, 1]);
  assert.deepEqual([pts[3].x, pts[3].y], [pts[0].x, pts[0].y]);
  assert.equal(rad.width, rad.height, 'radar is square so circles stay round');
  const b = bulletToVegaLite({ rows: [{ label: 'LCP', value: 2, target: 2.5, better: 'down' }, { label: 'Up', value: 90, target: 100 }] }).data.values;
  assert.deepEqual(b.map((x) => [x.pv, x.c]), [[80, '--sok'], [90, '--swatch']]);
});

test('scorecard: dots reuse status classes, empty columns hidden', () => {
  const h = renderBody(fence('scorecard', '{"rows":[{"label":"Uptime","status":"OK","value":"99%"},{"label":"Load","status":"bad"}]}'), { repoRoot: null }).html;
  assert.match(h, /<th>Item<\/th><th>Status<\/th><th class="num">Now<\/th><\/tr>/);
  assert.match(h, /<i class="sc-dot s-ok"><\/i>ok/);
  assert.match(h, /<i class="sc-dot s-bad"><\/i>bad/);
  assert.doesNotMatch(h, /Owner|Note/);
});
