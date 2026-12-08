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
  assert.doesNotMatch(tpl, /Add note|op:'note'/); // a highlight is only a mark; comments are normal threads
  assert.match(tpl, /cb\.onclick=function\(\)\{var top=at\.getBoundingClientRect\(\)\.top;closePop\(\);openComposer\(h\.anchor,top\)\}/);
  assert.match(tpl, /op:'remove'/);
  assert.match(tpl, /mark\.hlt mark\.cm\{background:transparent\}/); // overlap: both stay visible
  // dark mode has its own highlight tints
  assert.match(tpl, /:root\[data-theme="dark"\]\{--hy:/);
});

test('highlights UI: list view toggle in the comments bar, grouped, colour filter, Jump; text model ignores it', () => {
  assert.match(tpl, /hb\.id='hlBtn'/);
  assert.match(tpl, /hb\.innerHTML='Highlights <b>0<\/b>'/);
  assert.match(tpl, /'Highlight'\);hlab\.type/);
  // Highlights view: only threads on a highlight in the right column
  assert.match(tpl, /inFilter\(t\)&&\(!hview\|\|onHl\(t\)\)/);
  assert.match(tpl, /No comments on highlights\./);
  // the filter counts follow the active view (Highlights view: only threads on highlighted text)
  assert.match(tpl, /function scoped\(\)\{return hview\?state\.threads\.filter\(onHl\):state\.threads\}/);
  assert.match(tpl, /var pool=scoped\(\),cnt=\{open:pool\.filter/);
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

test('highlights UI: list selection comments anchor in the report; quick Remove with Undo; Back to report (Esc)', () => {
  assert.match(tpl, /window\.__hlSel=function\(r\)/);
  assert.match(tpl, /return makeAnchor\(m\.text,st,en,headingFor\(m,st\)\)\};/);
  assert.match(tpl, /var ls=window\.__hlSel&&window\.__hlSel\(r\);if\(ls\)/);
  assert.match(tpl, /el\('button','btn hrm','Remove'\)/);
  assert.match(tpl, /@media \(hover:none\)\{#hlview \.hrm\{opacity:1\}\}/);
  assert.match(tpl, /hapi\(\{op:'restore',id:id\}\)/);
  assert.match(tpl, /utimer=setTimeout\(function\(\)\{if\(utoast\)\{utoast\.remove\(\);utoast=null\}\},5000\)/);
  assert.match(tpl, /'← Back to report'/);
  assert.match(tpl, /else if\(hview&&composer\.hidden\)setView\(false\)/);
});
