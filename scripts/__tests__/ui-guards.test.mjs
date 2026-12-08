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
  assert.match(REP, /function olLeave\(\)\{clearTimeout\(olI\);clearTimeout\(olT\);olT=setTimeout\(function\(\)\{if\(olIn\|\|inOutline\(\)\)/);
  assert.match(HUB, /function sideClose\(\)/);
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
  // plain words: "Comments n" and "Decisions n" (no icon-only chip, no "need you")
  assert.match(REP, /id="cjump" title="Go to the first comment">Comments <b id="cjumpN">0<\/b>/);
  assert.match(REP, /id="needBtn"[^>]*>Decisions <b>0<\/b><\/button>/);
  assert.doesNotMatch(REP, /<b>0<\/b> need you/);
  // bar hotfix: one full-width segmented control, 3 equal segments, always shown (0 decisions too)
  assert.match(REP, /<span class="seg" id="cseg"[^>]*><button class="mj" id="cjump"[^>]*>Comments <b id="cjumpN">0<\/b><\/button><button class="mj need" id="needBtn" title=/);
  assert.match(REP, /\.mhead \.seg\{display:grid;grid-template-columns:repeat\(3,minmax\(0,1fr\)\);flex:1 0 100%/);
  assert.doesNotMatch(REP, /need\.hidden=!n/);
  // Highlights rows: Jump/Remove on hover or keyboard focus; always (smaller) on touch
  assert.match(REP, /#hlview \.hrow:hover \.hjp,#hlview \.hrow:focus-within \.hjp,#hlview \.hrow:focus-within \.hrm\{opacity:1\}/);
  assert.match(REP, /@media \(hover:none\)\{#hlview \.hrow \.hjp,#hlview \.hrow \.hrm\{opacity:1;min-height:28px/);
  assert.match(REP, /\$\('#cjump'\)\.onclick=function\(\)\{goFirst\(\)\}/);
  assert.match(REP, /function goFirst\(\)\{var o=ordered\(\);if\(!o\.length\)return;navKeep=sheet\(\);focus\(o\[0\],true\)/);
  assert.match(REP, /render\(true\);goFirst\(\)/);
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

test('hotfix: tall pinned outline scrolls with the page, print hides the outline in every mode, diagrams wait until the tab is shown, light preloads only', () => {
  assert.match(REP, /html\.in-hub\.ol-pin nav\.outline\.tall,html:not\(\.ol-hover\) nav\.outline\.tall\{position:static!important\}/);
  assert.match(REP, /@media print\{html nav\.outline,html\.in-hub\.ol-pin nav\.outline,html\.in-hub\.ol-hover nav\.outline/);
  assert.match(REP, /if\(!innerWidth\|\|!innerHeight\|\|document\.visibilityState==='hidden'\)/);
  assert.match(HUB, /\(r\.size\|\|0\)<250000/);
  assert.match(HUB, /requestIdleCallback/);
  assert.match(REP, /html\.in-hub\.ol-hover nav\.outline\.open\{transform:none\}/);
});
test('H2: outline carets back (default open, remembered, Alt = all); Arc reveal motion; resizable sidebar; owner pill in the comments column', () => {
  assert.match(REP, /nav\.outline \.car\{display:inline-block!important\}/);
  assert.match(REP, /if\(e\.altKey\)lis\.forEach/);
  assert.match(REP, /'ofold:'\+location\.pathname/);
  assert.match(REP, /cubic-bezier\(\.2,\.8,\.2,1\)/);
  assert.match(HUB, /cubic-bezier\(\.2,\.8,\.2,1\)/);
  assert.match(HUB, /id='sideResize'/);
  assert.match(HUB, /Math\.max\(200,Math\.min\(420/);
  assert.match(REP, /id="ownerbar"/);
  assert.doesNotMatch(HUB, /id="owner"/);
});
