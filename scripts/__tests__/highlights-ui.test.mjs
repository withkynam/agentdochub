import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const tpl = fs.readFileSync(new URL('../../templates/report.html', import.meta.url), 'utf8');

test('highlights UI: selection offers Comment and Highlight with the 5 colours, saved as one op', () => {
  assert.match(tpl, /id='hlbar'|hbar\.id='hlbar'/);
  assert.match(tpl, /HCOL=\['yellow','green','blue','pink','purple'\]/);
  assert.match(tpl, /hapi\(\{op:'add',anchor:a\.anchor,color:c,context:a\.context\}\)/);
  assert.match(tpl, /fetch\('highlights'/);
  assert.doesNotMatch(tpl, /highlights:hstate/); // never posts the whole file
});

test('highlights UI: marks, diagram outline, popover (recolor, note, remove)', () => {
  assert.match(tpl, /mark\.hlt\{background:var\(--hbg\)/);
  assert.match(tpl, /\.viz-out \.hl-hit/);
  assert.match(tpl, /op:'recolor'/);
  assert.match(tpl, /op:'note'/);
  assert.match(tpl, /op:'remove'/);
  assert.match(tpl, /mark\.hlt mark\.cm\{background:transparent\}/); // overlap: both stay visible
  // dark mode has its own highlight tints
  assert.match(tpl, /:root\[data-theme="dark"\]\{--hy:/);
});

test('highlights UI: list view toggle in the comments bar, grouped, colour filter, Jump; text model ignores it', () => {
  assert.match(tpl, /hb\.id='hlBtn'/);
  assert.match(tpl, /\$\('#needBtn'\)\.after\(hb\)/);
  assert.match(tpl, /html\.hlv main\.doc>:not\(#hlview\)\{display:none!important\}/);
  assert.match(tpl, /function renderList\(\)/);
  assert.match(tpl, /function jump\(id\)/);
  assert.match(tpl, /\.viz-out,#hlview,#hlpop'\)\)/);
});

test('highlights UI: live refresh, toast only for others, h key in the help', () => {
  assert.match(tpl, /k==='highlights'&&window\.__hlRefresh/);
  assert.match(tpl, /hubToast\('New highlight'\)/);
  assert.match(tpl, /!hmine\[h\.id\]/);
  assert.match(tpl, /\['h','highlight selection \(yellow\)'\]/);
  assert.match(tpl, /window\.__hlViz\(\)/);
});
