// Guards for page behaviour that the browser checklist (perf-check + flow scripts) covers in depth.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { reportTemplate } from '../report-lib.mjs';
const REP = reportTemplate();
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

// search lane: Search moved into the middle switch (Report · Decisions · Highlights · Search), so it no longer folds
test('phone bar (< 600px): Focus, PDF and Phone fold into ⋯; ⋯ shows whenever one of them exists; Sync and Search stay visible', () => {
  assert.match(HUB, /@media \(max-width:600px\)\{#bar #focusBtn,#bar #pdfWrap,#bar #phoneBtn\{display:none!important\}/);
  assert.match(HUB, /#bar:has\(> #focusBtn:not\(\[hidden\]\),> #phoneBtn:not\(\[hidden\]\)\) #barMore\{display:inline-flex/);
  assert.doesNotMatch(HUB, /t:'Search in this report'/);
  assert.doesNotMatch(HUB, /#bar #syncBtn\{display:none/);            // Sync is a status: never folded
  assert.doesNotMatch(HUB, /t:'Sync with your team'/);                 // so it is not in the ⋯ menu either
  assert.match(HUB, /it\.push\(\{t:'Sign in on phone',f:function\(\)\{\$\('#phoneBtn'\)\.click\(\)\}\}\)/);
});
test('topbar: Decisions n + Highlights n sit in the top bar (report and hub); the comments column has comments only', () => {
  const head = REP.match(/<header class="top">[\s\S]*?<\/header>/)[0], mhead = REP.match(/<div class="mhead">[\s\S]*?<div id="composer"/)[0];
  // the pair is between the title and the right group
  assert.match(head, /<div class="t">[\s\S]*<span class="vseg" id="vseg"[^>]*><button class="vb on" id="repBtn"[^>]*>[\s\S]*?<span class="lbl">Report<\/span><\/button><button class="vb" id="needBtn"[\s\S]*<span class="lbl">Decisions<\/span><b>0<\/b><\/button><button class="vb" id="hlBtn"[\s\S]*<span class="lbl">Highlights<\/span><b>0<\/b><\/button><\/span>\s*<span class="tr">/);
  // search: Search is REQUIRED as its own icon-only button just left of the switch (never a segment inside it)
  assert.match(head, /<button class="sbtn" id="searchBtn"[^>]*title="Search \(\/\)"[^>]*><svg[\s\S]*?<\/svg><\/button>\s*<span class="vseg" id="vseg"/);
  assert.doesNotMatch(head, /<span class="vseg" id="vseg"[^\n]*id="searchBtn"/); // search: Search is the last button of the same switch
  assert.match(REP, /\.top \.t\{[^}]*flex:1 1 0[^}]*\}[\s\S]*\.top \.tr\{flex:1 1 0;/);
  // the Comments / Decisions / Highlights switch is gone from the comments column
  assert.doesNotMatch(mhead, /cseg|cjump|needBtn|hlBtn|Decisions|Highlights/);
  assert.doesNotMatch(REP, /id="cseg"|id="cjump"|cjumpN|\.mhead \.seg/);
  assert.match(mhead, /id="cfilter"[\s\S]*id="cstep"/);
  // both buttons open a list view; again or Esc goes back to the same place; the stepper walks the rows
  assert.match(REP, /nb\.onclick=function\(\)\{setView\(vkind==='decisions'\?null:'decisions'\)\}/);
  assert.match(REP, /if\(hview\)\{if\(!was\)hsy=scrollY;renderList\(\);/);
  assert.match(REP, /else\{document\.documentElement\.classList\.remove\('hlv'\);if\(!keep\)scrollTo\(0,hsy\)\}/);
  assert.match(REP, /else if\(hview&&composer\.hidden\)setView\(false\)/);
  assert.match(REP, /function vstepper\(\)\{var s=el\('span','stepper vstep'\)/);
  assert.match(REP, /function decList\(hv\)/);
  assert.match(REP, /\[\['all','All'\],\['open','Needs you'\],\['done','Answered'\]\]/);
  assert.doesNotMatch(REP, /need\.onclick=firstNeed/);
  // the hub bar draws the same pair, in the middle (a spacer on each side), and drives the open report
  assert.match(HUB, /<span class="sp" aria-hidden="true"><\/span>\s*<!--[^>]*-->\s*<button class="sbtn" id="searchBtn"[^>]*>[\s\S]*?<\/button>\s*<span class="vseg" id="hubViews"[^>]*><button class="vb on" id="hubRep"[\s\S]*?<button class="vb" id="hubDec"[\s\S]*?<button class="vb" id="hubHl"[\s\S]*?<\/span>\s*<span class="sp" aria-hidden="true"><\/span>/);
  assert.match(HUB, /<button class="sbtn" id="searchBtn"[^>]*title="Search \(\/\)"[^>]*><svg[\s\S]*?<\/svg><\/button>\s*<span class="vseg" id="hubViews"/); // search: required, icon-only, just left of the switch
  assert.match(HUB, /function midPlace\(\)/); // the pair is centred over the report column // search: Search is required, last in the switch
  assert.match(HUB, /window\.__hubViews=paintViews/);
  assert.match(HUB, /w\.__viewToggle\('decisions'\)/);
  // Report is the first segment: on by default, a click leaves any list view (like Esc)
  assert.match(REP, /\$\('#repBtn'\)\.onclick=function\(\)\{setView\(null\)\}/);
  assert.match(HUB, /\$\('#hubRep'\)\.onclick=function\(\)\{var w=fw\(\);if\(w&&w\.__viewClose\)w\.__viewClose\(true\)\}/);
  assert.match(HUB, /w\.__viewClose&&w\.__viewClose\(\)/);
});
test('topbar: one radius token for the segmented pair and the filter chips; "Send comments to agent"', () => {
  // filter chips are no longer pills: they take the segmented-bar radius from the one token
  assert.match(REP, /:root\{--seg-r:10px;--seg-r-in:calc\(var\(--seg-r\) - 2px\)\}/);
  assert.match(REP, /\.chips\{[^}]*border-radius:var\(--seg-r\)[^}]*\}/);
  assert.match(REP, /\.chip\{[^}]*border-radius:var\(--seg-r-in\)[^}]*\}/);
  assert.match(REP, /\.vseg\{[^}]*border-radius:var\(--seg-r\)[^}]*\}/);
  assert.match(REP, /\.vb\{[^}]*border-radius:var\(--seg-r-in\)[^}]*\}/);
  assert.doesNotMatch(REP, /\.chips?\{[^}]*border-radius:1[24]px/);
  // the hub copy of the pair uses the same token with the same value
  assert.match(HUB, /:root\{--seg-r:10px;--seg-r-in:calc\(var\(--seg-r\) - 2px\)\}/);
  assert.match(HUB, /\.vseg\{[^}]*border-radius:var\(--seg-r\)[^}]*\}/);
  // the hub button says what it sends
  assert.match(HUB, /id="sendBtn"[^>]*><svg class="sico"[\s\S]*?<\/svg><span class="lbl">Send comments to agent<\/span><\/button>/);
  assert.doesNotMatch(HUB, /Send to agent/);
});
test('Send split [Send comments to agent | ⧉ | ➤]: the button opens the review panel, ➤ sends all now', () => {
  // the main button is the panel opener (a dialog popover), never a direct send
  assert.match(HUB, /<span class="split" id="sendWrap" hidden><button class="btn" id="sendBtn" type="button" hidden aria-haspopup="dialog" aria-expanded="false"/);
  assert.match(HUB, /\$\('#sendBtn'\)\.onclick=function\(e\)\{e\.stopPropagation\(\);var more=this;if\(menuEl&&menuEl\.dataset\.of==='send'\)\{closeMenu\(\);return\}/);
  assert.match(HUB, /\$\('#sendBtn'\)\.hidden=\$\('#sendAll'\)\.hidden=!\(s&&s\.owner\);\$\('#sendWrap'\)\.hidden=!current/);
  // an icon-only copy button (named by its tooltip + aria-label) in the middle, then the paper plane "Send all now"
  assert.match(HUB, /<span class="lbl">Send comments to agent<\/span><\/button><button class="btn caret" id="copyRef" type="button" hidden title="Copy comment reference" aria-label="Copy comment reference"><svg[\s\S]*?<\/svg><\/button><button class="btn caret" id="sendAll" type="button" hidden title="Send all now" aria-label="Send all now"><svg[\s\S]*?<\/svg><\/button><\/span>/);
  assert.match(HUB, /\$\('#sendAll'\)\.onclick=function\(e\)\{e\.stopPropagation\(\);if\(!current\|\|this\.dataset\.busy\)return;/); // a double press sends once
  assert.match(HUB, /Math\.max\(0,1200-\(Date\.now\(\)-t0\)\)/);                       // busy at least 1.2 s, however fast the hub answers
  assert.doesNotMatch(HUB, /sendMore/);                                              // the old ▾ caret is gone, not hidden
  assert.doesNotMatch(HUB, /id="sendBtn"[^>]*>➤/);                                    // one paper plane only: on "Send all now"
  assert.match(HUB, /@media \(max-width:900px\)\{#sendBtn \.sico\{display:block\}/); // phone: the label folds to an icon
  assert.doesNotMatch(HUB, /<span class="lbl">Copy comment reference<\/span>/);
  assert.match(HUB, /el\('label','spl2','Extra instructions for the agent'\)/);
  assert.match(HUB, /function sendDraft\(id,v\)\{var all=ls\.get\('sendDraft',\{\}\)/); // a draft per report, in this browser
  assert.match(HUB, /c\.type='checkbox';c\.checked=true;c\.value=t\.id/);            // every open comment, ticked by default
  assert.match(HUB, /sendNow\(id,\{threads:boxes\.filter\(function\(b\)\{return b\.checked\}\)\.map\(function\(b\)\{return b\.value\}\),instructions:ta\.value,run:runOf\(\)\}\)/);
  assert.match(HUB, /\[\['direct','Main chat'\],\['subagent','Subagent'\],\['fork','Fork'\],\['background','Background session'\]\]/); // "Work runs in:" — one choice, 4 options
  assert.match(HUB, /m0=\['direct','subagent','fork','background'\]\.indexOf\(s\.run\)>=0\?s\.run:'direct'/); // starts from my per-report pick
  assert.match(HUB, /if\(ev\.key==='Enter'&&\(ev\.metaKey\|\|ev\.ctrlKey\)\)\{ev\.preventDefault\(\);go\(\)\}/);
  assert.match(HUB, /e\.target\.closest\('#exportBtn,#sendBtn,\.ic\.picking'\)/);    // the hub's one popover rule (outside press, Esc) covers it
  // the split lines up with the comments column below (left + right edge), following its width
  assert.match(HUB, /function alignSend\(\)\{var w=\$\('#sendWrap'\)/);
  assert.match(HUB, /\.split\.col\{flex:none;box-sizing:border-box\}\.split\.col #sendBtn\{flex:1 1 auto/);
  assert.match(HUB, /\.sendp\{width:min\(380px,calc\(100vw - 16px\)\)/);              // fits a phone
  assert.match(HUB, /@media \(max-width:900px\)\{\.sendp textarea\{font-size:16px\}/); // no zoom on iOS
  assert.match(HUB, /sendNow\(current,null\)/);                                       // the plain button: everything, no text
});
test('comments bar: ? key help, thread panel, collapse, stepper', () => {
  assert.doesNotMatch(REP, /<b>0<\/b> need you/);
  // Expand thread panel (inline, replaces the column; width 320..60%, remembered, dbl-click resets; Esc/Back) + See more
  assert.match(REP, /xb\.title='Expand';xb\.setAttribute\('aria-label','Expand'\)/);
  assert.match(REP, /function expandThread\(id\)/);
  // lane column: ONE grip on the whole comments column (300 px .. 55% of the window), the panel fills the column
  assert.match(REP, /var CMW_KEY='cmw',TPW_KEY='tpw',TPW_DEF=480,CMW_MIN=300,CMW_DOC_MIN=360;/);
  assert.match(REP, /function colMax\(\)\{var lay=\$\('\.layout'\),cap=innerWidth\*0\.55;/);
  assert.match(REP, /cgrip\.ondblclick=function\(e\)\{e\.preventDefault\(\);colReset\(\)\}/);
  assert.match(REP, /html\.tx aside\.margin>#cgrip\{display:block!important\}/);
  assert.doesNotMatch(REP, /tpanel\.style\.width|tp-grip|style\.gridTemplateColumns/); // the panel never sets its own width again
  for (const rule of [/\.layout\{display:grid;grid-template-columns:260px minmax\(0,760px\) var\(--cmw,320px\)/, /\.layout\{grid-template-columns:minmax\(0,760px\) var\(--cmw,300px\);gap:32px\}/,
    /html\.in-hub\.ol-pin \.layout\{grid-template-columns:220px minmax\(0,760px\) var\(--cmw,300px\)!important/, /html\.in-hub\.ol-hover \.layout\{grid-template-columns:minmax\(0,760px\) var\(--cmw,300px\)!important\}/]) assert.match(REP, rule);
  assert.match(REP, /html\.tx aside\.margin>:not\(#tpanel\)\{display:none!important\}/);
  assert.match(REP, /cubic-bezier\(\.2,\.8,\.2,1\)/);
  assert.match(REP, /\.th \.msg \.tx\.clamp\{display:-webkit-box;-webkit-line-clamp:6/);
  assert.match(REP, /el\('button','seemore',seeMore\[key\]\?'See less':'See more'\)/);
  // Collapse threads: icon button "Collapse", compact row, remembered per report, one Collapse all / Expand all toggle
  assert.match(REP, /cb\.title='Collapse';cb\.setAttribute\('aria-label','Collapse'\)/);
  assert.match(REP, /function card\(t,full\)\{if\(!full&&isCollapsed\(t\.id\)\)return collapsedCard\(t\);/);
  assert.match(REP, /var CKEY='ccol:'\+location\.pathname/);
  assert.match(REP, /el\('button','btn link cab','Collapse all'\);callEa=el\('button','btn link cab','Expand all'\)/);
  // stepper (user reference): two square chevron buttons, then the count; shared CSS component
  assert.match(REP, /<span class="nav stepper" id="cstep"[^>]*><button class="st-btn" id="cprev"[^>]*><svg[^>]*><path d="M4 10l4-4 4 4"\/><\/svg><\/button><button class="st-btn" id="cnext"[^>]*><svg[^>]*><path d="M4 6l4 4 4-4"\/><\/svg><\/button><span class="st-count" id="cpos"/);
  assert.match(REP, /\.stepper \.st-btn\{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px/);
  // stepper-wrap (user, 09-12-26): never greyed at the ends, wraps around; every driver (comments, list views, hub Inbox)
  assert.match(REP, /if\(p\)p\.disabled=!o\.length;if\(n\)n\.disabled=!o\.length\}/);
  assert.match(REP, /j=i<0\?\(d>0\?0:o\.length-1\):\(i\+d\+o\.length\)%o\.length/);
  assert.match(REP, /vcur=vcur<0\?\(d>0\?0:n-1\):\(vcur\+d\+n\)%n/);
  assert.doesNotMatch(REP, /\.disabled=[^;]*(i===0|vcur===0|length-1)/);
  assert.match(HUB, /sp\.disabled=sn\.disabled=!n\}/); assert.match(HUB, /nyStep\(nyCur<=0\?n-1:nyCur-1\)/); assert.match(HUB, /nyStep\(nyCur<0\|\|nyCur>=n-1\?0:nyCur\+1\)/);
  assert.doesNotMatch(REP, /need\.hidden=!n/);
  // Highlights rows: Jump/Remove on hover or keyboard focus; always (smaller) on touch
  assert.match(REP, /#hlview \.hrow:hover \.hjp,#hlview \.hrow:focus-within \.hjp,#hlview \.hrow:focus-within \.hrm\{opacity:1\}/);
  assert.match(REP, /@media \(hover:none\)\{#hlview \.hrow \.hjp,#hlview \.hrow \.hrm\{opacity:1;min-height:28px/);
  assert.match(REP, /function goFirst\(\)\{var o=ordered\(\);if\(!o\.length\)return;navKeep=sheet\(\);focus\(o\[0\],true\)/);
  assert.match(REP, /render\(true\);goFirst\(\)/);
  // no keyboard-shortcut help button or panel (user, 09-12-26)
  assert.doesNotMatch(REP, /id="keysBtn"|keyHelp|toggleKeys/);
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
  // "light" = the report's own content, without the page code every report carries (a fixed total stopped matching)
  assert.match(HUB, /\(r\.size\|\|0\)-hub\.shell<150000/);
  assert.match(HUB, /filter\(function\(id,i,a\)\{return a\.indexOf\(id\)===i&&!frames\[id\]&&light\(id\)\}\)/);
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

// The site export (site-core reportPage) and --inline-libs insert at the page's closing body tag. A page script that
// spells that tag as one literal (the HTML export did) moved the sign-in bar into the middle of a script.
test('closing body tag: the built template has exactly one, and the published page gets its bar right before it', async () => {
  const closes = [...REP.matchAll(/<\/body>/gi)].map((m) => m.index);
  assert.equal(closes.length, 1, `</body> appears ${closes.length} times in the report template (a script holds it as a literal)`);
  const { reportPage } = await import('../site-core.mjs');
  // even when a page script does hold the literal, the bar goes before the LAST one
  const page = `<html><head></head><body><script>var s='x</body>';</script><main>hi</main></body></html>`;
  for (const frame of [false, true]) {
    const out = reportPage(page, { id: 'r1', repo: 'acme/reports', branch: 'main', frame });
    assert.match(out, /<main>hi<\/main><div id="hub-gh-bar">[\s\S]*<\/script><\/body><\/html>$/);
    assert.match(out, /<script>var s='x<\/body>';<\/script>/);
    assert.equal(out.split('id="hub-gh-bar"').length, 2);
  }
  const real = reportPage(REP, { id: 'r1', repo: 'acme/reports', branch: 'main', frame: true });
  assert.ok(real.indexOf('<div id="hub-gh-bar">') > real.lastIndexOf('<main'), 'the bar must sit after the report, at the end of the page');
  assert.match(real, /<div id="hub-gh-bar">[\s\S]{0,900}<\/body>\s*<\/html>\s*$/);
});
