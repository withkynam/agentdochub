import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { reportTemplate } from '../report-lib.mjs';
const tpl = reportTemplate();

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

test('highlights UI: list view toggle in the top bar, grouped, colour filter, Jump; text model ignores it', () => {
  // topbar: the Highlights button is static markup in the top bar, next to Decisions (not in the comments column)
  assert.match(tpl, /<header class="top">[\s\S]*id="needBtn"[\s\S]*id="hlBtn"[^>]*>[\s\S]*?<span class="lbl">Highlights<\/span><b>0<\/b><\/button><\/span>[\s\S]*<\/header>/);
  assert.match(tpl, /<button class="sbtn" id="searchBtn"[^>]*title="Search \(\/\)"[^>]*>[\s\S]*?<\/button>\s*<span class="vseg" id="vseg"/); // search: required, its own icon button just left of the switch
  assert.match(tpl, /hb\.onclick=function\(\)\{setView\(vkind==='highlights'\?null:'highlights'\)\}/);
  assert.match(tpl, /'Highlight'\);hlab\.type/);
  // a list view: only threads on its items (a highlight, or a decision card) in the right column
  assert.match(tpl, /inFilter\(t\)&&\(!hview\|\|inView\(t\)\)/);
  assert.match(tpl, /function inView\(t\)\{return vkind==='decisions'\?!!decOf\(t\):onHl\(t\)\}/);
  assert.match(tpl, /No comments on highlights\./);
  assert.match(tpl, /No comments on decisions\./);
  // the filter counts follow the active view
  assert.match(tpl, /function scoped\(\)\{return hview\?state\.threads\.filter\(inView\):state\.threads\}/);
  assert.match(tpl, /var cnt=AuthorFilter\.counts\(scoped\(\),aeff,isMine,isUnread\)/); // authorfilter: still the active view, now also the selected authors
  assert.match(tpl, /html\.hlv main\.doc>:not\(#hlview\)\{display:none!important\}/);
  assert.match(tpl, /function renderList\(\)/);
  assert.match(tpl, /function jump\(id\)/);
  // the text model leaves the list view and the pop-up out (the skip list is now a constant used by the walk)
  assert.match(tpl, /var TN_SKIP='[^']*\.viz-out,#hlview,#hlpop,#srbar,#srres';/); // search: its inline box and results are left out the same way
  assert.match(tpl, /n\.matches\(TN_SKIP\)\?NodeFilter\.FILTER_REJECT/);
});

test('highlights UI: live refresh, toast only for others, h key in the help', () => {
  assert.match(tpl, /k==='highlights'&&window\.__hlRefresh/);
  assert.match(tpl, /hubToast\('New highlight'\)/);
  assert.match(tpl, /!hmine\[h\.id\]/);
  // the h key still highlights; the shortcut-help panel that listed it is gone (user, 09-12-26)
  assert.match(tpl, /e\.key==='h'&&\(selInDoc\(\)\|\|window\.__nodeSel\)\)\{e\.preventDefault\(\);addFromSel\('yellow'\)\}/);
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
