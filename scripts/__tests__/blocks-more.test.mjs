import { test } from 'node:test';
import assert from 'node:assert/strict';
import './tmp-clean.mjs'; // removes this file's temp dirs on exit
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { renderBody, renderReport } from '../report-lib.mjs';
import { sinceDiff } from '../blocks-more.mjs';
import { addReport } from '../hub.mjs';
import { createHubServer } from '../serve-report.mjs';
import { listDecisions } from '../decisions.mjs';
process.env.REPORT_TZ = 'UTC';
process.env.REPORT_TZ_LABEL = 'UTC';

const dir0 = path.dirname(fileURLToPath(import.meta.url));
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'more-'));
const DEC = '```decision\n{"question":"Enforce the e2e gate?","options":["Yes",{"id":"later","label":"Not yet","note":"watch one more day"}],"recommended":"Yes","why":"Stops untested UI."}\n```\n';

test('decision card: options, recommended tag, why; ids stable', () => {
  const h = renderBody(DEC).html;
  assert.match(h, /figure class="decision" data-dec="d1"/);
  assert.match(h, /data-opt="o1"><b>Yes<\/b><span class="rtag">Recommended<\/span>/);
  assert.match(h, /data-opt="later"><b>Not yet<\/b><span class="dnote">watch one more day/);
  assert.match(h, /Recommended: Yes\.<\/b> Stops untested UI\./);
});

test('callouts become coloured boxes', () => {
  const h = renderBody('> [!needs-you] Give the env ids.\n\n> [!done] Queue is live.\n\n> plain quote\n').html;
  assert.match(h, /<div class="callout co-needs-you"><div class="co-h">Needs you<\/div><p>Give the env ids\./);
  assert.match(h, /co-done/);
  assert.match(h, /<blockquote>\s*<p>plain quote/);
});

test('unknown callout types ([!note], [!info], [!open-question]) render as a neutral note box, never raw', () => {
  const h = renderBody('> [!note] Read this first.\n\n> [!INFO] Builds take 4 min.\n\n> [!open-question] Who owns it?\n\n> [!tip] Known type.\n').html;
  assert.doesNotMatch(h, /\[!/);
  assert.match(h, /<div class="callout co-note"><div class="co-h">Note<\/div><p>Read this first\./);
  assert.match(h, /<div class="callout co-note"><div class="co-h">Info<\/div><p>Builds take 4 min\./);
  assert.match(h, /<div class="callout co-note"><div class="co-h">Open question<\/div><p>Who owns it\?/);
  assert.match(h, /<div class="callout co-tip"><div class="co-h">Tip<\/div>/);
});

test('glossary: box, later terms get a tooltip, not in code/headings/before the box', () => {
  const md = 'The queue before.\n\n```glossary\n{"queue":"the gate before main"}\n```\n\n## The queue\n\nThe queue landed. `queue` stays code. Queues no.\n';
  const h = renderBody(md).html;
  assert.match(h, /<dt>queue<\/dt><dd>the gate before main<\/dd>/);
  assert.equal((h.match(/<abbr class="gl"/g) || []).length, 1);
  assert.match(h, /The <abbr class="gl" tabindex="0" data-def="the gate before main"[^>]*>queue<\/abbr> landed/);
  assert.match(h, /The queue before\./);
  assert.match(h, /<code>queue<\/code>/);
});

test('repo paths in backticks link to vscode; missing paths stay plain; :line kept', () => {
  const root = tmp();
  fs.mkdirSync(path.join(root, 'src'));
  fs.writeFileSync(path.join(root, 'src', 'a.ts'), '');
  const h = renderBody('See `src/a.ts:12`, `src/none.ts` and `npm test`.', { repoRoot: root }).html;
  assert.match(h, new RegExp(`<a class="path" href="vscode://file${root}/src/a\\.ts:12"`));
  assert.match(h, /<code>src\/none\.ts<\/code>/);
  assert.doesNotMatch(h, /npm test<\/code><\/a>/);
});

test('strict validation: malformed blocks fail with a clear fix message', () => {
  assert.throws(() => renderReport('# T\n\n```kpi\n[{"label":"x"}]\n```\n', { strict: true, template: '{{BODY}}' }), /block "kpi" near line 3: tile 1 needs "label" and "value"[\s\S]*fix it like/);
  assert.throws(() => renderReport('```decision\n{"question":"q","options":["a"]}\n```\n', { strict: true, template: '' }), /at least 2 "options"/);
  assert.throws(() => renderReport('```glossary\n{"x":"one two three four five six seven"}\n```\n', { strict: true, template: '' }), /1-6 words/);
  assert.throws(() => renderReport('```graph\n{"nodes":["a"],"edges":[["a","b"]]}\n```\n', { strict: true, template: '' }), /node that does not exist/);
  assert.throws(() => renderReport('```chart\n{"type":"bar","data":[1,2\n```\n', { strict: true, template: '' }), /not valid JSON/);
  assert.doesNotThrow(() => renderReport('```kpi\n[{"label":"x"}]\n```\n', { template: '' })); // non-strict still renders an error box
});

test('since last report: new sections, done todos, decisions, KPI changes', () => {
  const prev = { md: '## A\n\n```kpi\n[{"label":"Open bugs","value":5}]\n```\n\n```checklist\n{"items":["fix x","fix y"]}\n```\n\n' + DEC, checklist: { lists: { list1: { i1: { done: false } } } }, decisions: { decisions: { d1: { choice: 'o1' } } } };
  const next = { md: '## A\n\n## B\n\n```kpi\n[{"label":"Open bugs","value":2}]\n```\n\n```checklist\n{"items":[{"text":"fix x","done":true},"fix y","fix z"]}\n```\n' };
  const d = sinceDiff(prev, next);
  assert.deepEqual(d.added, ['B']);
  assert.deepEqual(d.done, ['fix x']);
  assert.deepEqual(d.todo, ['fix z']);
  assert.deepEqual(d.decided, ['Enforce the e2e gate? → Yes']);
  assert.deepEqual(d.kpi, ['Open bugs: 5 → 2']);
});

test('hub: stamp line, follows link, since box, decisions saved + CLI; bad block blocks the add', async () => {
  const store = tmp(), src = tmp();
  fs.writeFileSync(path.join(src, 'a.md'), '# First\n\n## A\n\n' + DEC);
  fs.writeFileSync(path.join(src, 'b.md'), '# Second\n\n## A\n\n## B\n');
  fs.writeFileSync(path.join(src, 'bad.md'), '# Bad\n\n```progress\n{"items":[{"label":"x"}]}\n```\n');
  const a = addReport(store, path.join(src, 'a.md'), { author: 'agent-a' });
  const srv = createHubServer(store).listen(0, '127.0.0.1');
  await new Promise((r) => srv.once('listening', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    const r = await (await fetch(`${base}/r/${a}/decisions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'decide', id: 'd1', choice: 'later' }) })).json();
    assert.equal(r.decisions.d1.choice, 'later');
  } finally {
    srv.close();
  }
  assert.equal(listDecisions(a === '' ? '' : path.join(store, 'reports', a))[0].chosen, 'Not yet');
  const out = execFileSync('node', [path.join(dir0, '..', 'decisions.mjs'), 'list', path.join(store, 'reports', a)], { encoding: 'utf8' });
  assert.match(out, /Enforce the e2e gate\?[\s\S]*recommended: Yes[\s\S]*chosen: Not yet/);
  const b = addReport(store, path.join(src, 'b.md'), { after: a, author: 'agent-b' });
  const html = fs.readFileSync(path.join(store, 'reports', b, 'report.html'), 'utf8');
  assert.match(html, /<span class="who">agent-b<\/span> · \d\d-\d\d-\d\d \d\d:\d\d UTC · follows: <a href="\/#[^"]+" target="_top">First<\/a>/);
  assert.match(html, /Since last report \(First\)[\s\S]*New sections[\s\S]*<li>B<\/li>[\s\S]*You decided[\s\S]*Not yet/);
  const before = fs.readdirSync(path.join(store, 'reports')).length;
  assert.throws(() => addReport(store, path.join(src, 'bad.md'), {}), /block "progress" near line 3/);
  assert.equal(fs.readdirSync(path.join(store, 'reports')).length, before); // nothing written
});

test('cheat sheet lists every block kind', () => {
  const sheet = fs.readFileSync(path.join(dir0, '..', '..', 'references', 'report-blocks.md'), 'utf8');
  for (const k of ['tldr', 'kpi', 'chart', 'flow', 'timeline', 'progress', 'compare', 'checklist', 'graph', 'decision', 'glossary', '[!needs-you]', '![']) assert.ok(sheet.includes(k), k);
});
