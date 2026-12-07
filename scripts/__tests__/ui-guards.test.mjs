// Guards for page behaviour that the browser checklist (perf-check + flow scripts) covers in depth.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const REP = fs.readFileSync(new URL('../../templates/report.html', import.meta.url), 'utf8');
const HUB = fs.readFileSync(new URL('../../templates/hub.html', import.meta.url), 'utf8');

test('focus mode: one centred column at reading width, beating the outline layouts', () => {
  assert.match(REP, /html\.in-hub\.focus\.ol-pin \.layout,html\.in-hub\.focus\.ol-hover \.layout\{display:block!important;max-width:760px!important;margin:0 auto!important/);
});
test('outline: hover reveal when the sidebar is pinned, pinned column when it auto-hides; hover panel keeps open with a grace delay', () => {
  assert.match(HUB, /var m=ls\.get\('autohide',false\)\?'pin':'hover'/);
  assert.match(REP, /pointerenter/);
  assert.match(REP, /olT=setTimeout\(function\(\)\{if\(!olIn\)outline\.classList\.remove\('show'\)\},300\)/);
  assert.match(REP, /html\.in-hub\.ol-hover nav\.outline\{[^}]*overflow-y:auto!important/);
});
test('comments: filter chips replace the checkbox; outline shows words + comment count; quiet divider', () => {
  assert.match(REP, /data-f="open"[\s\S]*data-f="unread"[\s\S]*data-f="resolved"[\s\S]*data-f="all"/);
  assert.doesNotMatch(REP, /id="showRes"/);
  assert.match(REP, /' words'/);
  assert.match(REP, /c\.textContent=' · 💬 '\+n/);
  assert.match(REP, /\.sech\{[^}]*font-size:11px;font-weight:500/);
});
test('detail comments: text inside diagrams and charts anchors to block + element + quote, highlighted again after a re-render', () => {
  assert.match(REP, /function vizSel\(r\)/);
  assert.match(REP, /block:vz\.b\.id,item:vz\.item,inner:1/);
  assert.match(REP, /window\.__vizRendered=function/);
  assert.match(REP, /\.dopt b,\.dopt \.dnote\{-webkit-user-select:text;user-select:text\}/);
});
test('hub: icon picker attached to the icon, current icon highlighted; rename inline; no redraw while renaming; phone header fits', () => {
  assert.match(HUB, /function pickIcon\(kind,obj,anchor\)/);
  assert.match(HUB, /'pe'\+\(x\.e===cur\?' sel':''\)/);
  assert.match(HUB, /function inlineRename\(kind,obj,labelEl\)/);
  assert.match(HUB, /list\.querySelector\('input\.rn'\)\)return;/);
  assert.match(HUB, /#copyRef \.lbl,#focusBtn \.lbl,#sendBtn \.lbl\{display:none!important\}/);
  assert.doesNotMatch(HUB + REP, /dense/);
  assert.doesNotMatch(HUB, /prompt\('Rename/);
});
test('sidebar never shows ✕: tabs archive with a tray icon', () => {
  assert.doesNotMatch(HUB, /✕/);
  assert.match(HUB, /x\.title='Archive'/);
});

test('comments bar: Comments count jumps to the first card; need-you lives there; ? key help', () => {
  assert.match(REP, /id="cjump"[\s\S]*id="needBtn"[\s\S]*id="cfilter"/);
  assert.match(REP, /\$\('#cjump'\)\.onclick=function\(\)\{var o=ordered\(\);if\(!o\.length\)return;navKeep=sheet\(\);focus\(o\[0\],true\)/);
  assert.match(REP, /id="keysBtn"/);
});
test('generated commands use the stable current path', async () => {
  const { stablePath } = await import('../agent-link.mjs');
  assert.equal(stablePath('/u/.report-hub-kit/abc12/k/scripts/comments.mjs'), '/u/.report-hub-kit/current/k/scripts/comments.mjs');
});
test('the report knows it is inside the hub by a stable marker, not by a header button', () => {
  assert.match(HUB, /<html[^>]*data-report-hub/);
  assert.match(REP, /hasAttribute\("data-report-hub"\)/);
});
