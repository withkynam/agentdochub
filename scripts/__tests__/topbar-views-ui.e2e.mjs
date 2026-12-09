// Real-browser check: the top bar's "Decisions n" and "Highlights n" buttons and the comments column.
//   - the comments column has no Comments / Decisions / Highlights switch any more;
//   - the pair sits in the middle of the top bar (hub bar, and the report's own bar when opened alone);
//   - either button opens a list view (rows, click to jump, stepper); the button again or Esc goes back to the same place;
//   - a comment can be written from inside a list view;
//   - the Open / Unread / Resolved / All chips use the segmented-bar radius token;
//   - the hub button reads "Send comments to agent".
// 1440 light, 2400 dark, 390 touch. Scratch hub on a free port; the report's agent session is a fake name.
//   PLAYWRIGHT=<path to playwright> node scripts/__tests__/topbar-views-ui.e2e.mjs [shotDir]
import fs from 'node:fs';
import os from 'node:os';
import './tmp-clean.mjs'; // removes this run's temp dirs on exit
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
let chromium; try { ({ chromium } = require(process.env.PLAYWRIGHT || 'playwright')); } catch { console.error('Playwright not found: set PLAYWRIGHT=<path to the playwright package>'); process.exit(2); }
const here = path.dirname(fileURLToPath(import.meta.url)), S = path.join(here, '..');
const SHOTS = process.argv[2] || path.join(os.tmpdir(), 'topbar-views-shots');
fs.mkdirSync(SHOTS, { recursive: true });
const { startHub } = await import('./hub-proc.mjs');
const results = [];
const check = (name, ok, extra = '') => { results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' - ' + extra : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const FAKE = 'topbar-fake-agent'; // not a real session: nothing is ever delivered
const fill = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => `Filler paragraph ${a + i} keeps the page long enough to scroll.`).join('\n\n');
const MD = `# Topbar plan\n\n## Summary\n\nThe build takes ten minutes on every push. The cache can go stale after a deploy.\n\n${fill(1, 8)}\n\n## First choice\n\n\`\`\`decision\n{"question":"Ship the new cart on Monday?","options":["Yes, Monday","Wait"],"recommended":"Yes, Monday","why":"The canary is clean."}\n\`\`\`\n\n${fill(9, 18)}\n\n## Second choice\n\n\`\`\`decision\n{"question":"Keep the old checkout for a week?","options":["Keep it","Remove it"],"recommended":"Keep it","why":"A safe way back."}\n\`\`\`\n\n${fill(19, 26)}\n\nThe last line of the report sits at the bottom.\n`;

function store() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'topbar-'));
  const env = { ...process.env, REPORT_HUB_DIR: dir, REPORT_TZ: 'UTC', REPORT_NO_AUTOSTART: '1', REPORT_TEAM_SYNC: 'off', REPORT_TEAM_GH: 'off', REPORT_TEAM_AGENTS: 'off', REPORT_DELIVER_ALLOW: FAKE, REPORT_HUB_DELIVER_ONLY: 'none-tmp' };
  const md = path.join(dir, 'topbar.md'); fs.writeFileSync(md, MD);
  const id = execFileSync('node', [path.join(S, 'hub.mjs'), 'add', md, '--author', FAKE], { env, encoding: 'utf8' }).match(/^added (\S+)/m)[1];
  return { dir, env, id };
}
const near = (a, b, tol = 2) => Math.abs(a - b) <= tol;

async function run(label, viewport, scheme) {
  const L = label, phone = viewport.width < 900;
  const st = store();
  const { applyToFile: addComment } = await import(path.join(S, 'comments-store.mjs'));
  const { applyToFile: addHl } = await import(path.join(S, 'highlights-store.mjs'));
  const rdir = path.join(st.dir, 'reports', st.id);
  addComment(path.join(rdir, 'comments.json'), { op: 'add', anchor: { quote: 'ten minutes' }, text: 'On a highlight', author: 'you' });
  addComment(path.join(rdir, 'comments.json'), { op: 'add', anchor: { quote: 'Ship the new cart on Monday?' }, text: 'In a decision', author: 'you' });
  addComment(path.join(rdir, 'comments.json'), { op: 'add', anchor: { quote: 'Filler paragraph 3 keeps' }, text: 'Somewhere else', author: 'you' });
  addHl(path.join(rdir, 'highlights.json'), { op: 'add', anchor: { quote: 'ten minutes' }, color: 'yellow' });
  addHl(path.join(rdir, 'highlights.json'), { op: 'add', anchor: { quote: 'Filler paragraph 20 keeps' }, color: 'green' });
  const h = await startHub(S, st.env);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport, colorScheme: scheme, hasTouch: phone }); page.setDefaultTimeout(8000);
    const errs = []; page.on('pageerror', (e) => errs.push(e.message));
    page.on('dialog', (d) => { errs.push(`browser dialog: ${d.message()}`); d.dismiss().catch(() => {}); });
    const press = (target, sel) => (phone ? target.tap(sel) : target.click(sel)); // a tap on the phone, a click on desktop
    const shot = (n) => page.screenshot({ path: path.join(SHOTS, `${L}-${n}.png`) });

    // =================== inside the hub ===================
    await page.goto(`${h.base}#${st.id}`);
    await page.waitForSelector('#hubViews:not([hidden])');
    const fr = page.frame({ url: new RegExp(`/r/${st.id}/`) });
    await fr.waitForSelector('#threads .th'); await fr.waitForSelector('mark.hlt');
    const sy = () => fr.evaluate(() => Math.round(scrollY));
    const inView = (sel) => fr.evaluate((s) => { const e = document.querySelector(s); if (!e) return false; const r = e.getBoundingClientRect(); return r.height > 0 && r.top >= 0 && r.bottom <= innerHeight + 1; }, sel);
    const hubBtn = (sel) => page.evaluate((s) => { const b = document.querySelector(s); return { n: b.querySelector('b').textContent, on: b.classList.contains('on'), pressed: b.getAttribute('aria-pressed'), label: getComputedStyle(b.querySelector('.lbl')).display !== 'none', icon: getComputedStyle(b.querySelector('svg')).display !== 'none', text: b.textContent }; }, sel);
    const view = () => fr.evaluate(() => ({ on: document.documentElement.classList.contains('hlv'), title: (document.querySelector('#hlview h2') || {}).textContent || '', rows: document.querySelectorAll('#hlview .hrow').length, count: (document.querySelector('#hlview .st-count') || {}).textContent || '', cur: [...document.querySelectorAll('#hlview .hrow')].findIndex((r) => r.classList.contains('cur')), docShown: getComputedStyle(document.querySelector('main.doc h2')).display !== 'none' }));

    // ---- 1. the comments column shows comments only ----
    const col = await fr.evaluate(() => ({ seg: !!document.querySelector('#cseg,#cjump,.mhead .seg,.mhead #needBtn,.mhead #hlBtn'), text: document.querySelector('.mhead').textContent, chips: [...document.querySelectorAll('#cfilter .chip:not([hidden])')].map((c) => c.textContent.replace(/\s+/g, ' ').trim()) }));
    check(`${L}: comments column has no Comments / Decisions / Highlights switch`, !col.seg && !/Decisions|Highlights/.test(col.text), col.text.slice(0, 80));
    check(`${L}: comments column keeps the filter chips (Open 3 · Unread 0 · Resolved 0 · All 3)`, col.chips.join('|') === 'Open 3|Unread 0|Resolved 0|All 3', col.chips.join('|'));

    // ---- 2. the pair in the middle of the hub bar, right counts ----
    const dec0 = await hubBtn('#hubDec'), hl0 = await hubBtn('#hubHl');
    check(`${L}: hub bar shows Decisions 2 and Highlights 2`, dec0.n === '2' && hl0.n === '2' && !dec0.on && !hl0.on, `${dec0.text} / ${hl0.text}`);
    check(`${L}: ${phone ? 'phone: icon + count (label hidden)' : 'words "Decisions" and "Highlights" shown'}`, phone ? (!dec0.label && dec0.icon && !hl0.label && hl0.icon) : (dec0.label && hl0.label && /Decisions/.test(dec0.text) && /Highlights/.test(hl0.text)));
    const geo = await page.evaluate(() => { const g = (s) => { const e = document.querySelector(s); return e && !e.hidden ? e.getBoundingClientRect() : null; }; const bar = g('#bar'), v = g('#hubViews'), t = g('#title'), send = g('#sendBtn'), copy = g('#copyRef'); return { bar: [bar.left, bar.right], v: [v.left, v.right], tRight: t.right, rightLeft: Math.min(send ? send.left : 1e9, copy ? copy.left : 1e9), over: document.documentElement.scrollWidth > innerWidth + 1, barOver: document.querySelector('#bar').scrollWidth > document.querySelector('#bar').clientWidth + 1 }; });
    const mid = (geo.v[0] + geo.v[1]) / 2, third = (geo.bar[1] - geo.bar[0]) / 3;
    check(`${L}: the pair sits between the title and the right buttons, nothing overlaps or overflows`, geo.v[0] >= geo.tRight - 1 && geo.v[1] <= geo.rightLeft + 1 && !geo.over && !geo.barOver, JSON.stringify(geo));
    if (!phone) check(`${L}: the pair is in the middle third of the bar`, mid > geo.bar[0] + third && mid < geo.bar[1] - third, `mid ${Math.round(mid)} of ${Math.round(geo.bar[0])}..${Math.round(geo.bar[1])}`);

    // ---- 3. one radius token: chips = the segmented pair ----
    const rad = await fr.evaluate(() => { const cs = (s) => getComputedStyle(document.querySelector(s)).borderTopLeftRadius; return { chips: cs('#cfilter'), chip: cs('#cfilter .chip'), token: getComputedStyle(document.documentElement).getPropertyValue('--seg-r').trim() }; });
    const hubRad = await page.evaluate(() => ({ seg: getComputedStyle(document.querySelector('#hubViews')).borderTopLeftRadius, vb: getComputedStyle(document.querySelector('#hubDec')).borderTopLeftRadius }));
    check(`${L}: filter chips use the segmented-bar radius (10px outside, 8px inside), same as the top-bar pair`, rad.chips === '10px' && rad.chip === '8px' && rad.token === '10px' && hubRad.seg === rad.chips && hubRad.vb === rad.chip, JSON.stringify({ rad, hubRad }));

    // ---- 4. "Send comments to agent" ----
    await page.waitForSelector('#sendBtn:not([hidden])');
    const send = await page.evaluate(() => { const b = document.querySelector('#sendBtn'), l = b.querySelector('.lbl'); return { text: l.textContent, shown: getComputedStyle(l).display !== 'none', title: b.title }; });
    check(`${L}: the hub button reads "Send comments to agent"${phone ? ' (phone: icon only, same name in the tooltip)' : ''}`, send.text === 'Send comments to agent' && send.shown === !phone && /Choose comments/.test(send.title), JSON.stringify(send));
    await shot('hub-report');
    await press(page, '#sendAll'); // ➤ "Send all now" (the labelled button opens the review panel)
    const sent = await page.waitForFunction(() => { const t = document.querySelector('#iui-toast.on,#toast.on'); return t && /Queued|Couldn.t reach|Sent 3 open comments/.test(t.textContent) ? t.textContent : false; }, null, { timeout: 8000 }).then((x) => x.jsonValue()).catch(() => '');
    check(`${L}: ➤ "Send all now" sends (fake session: queued, 3 open comments)`, /3 open comments|Queued/.test(sent) && new RegExp(FAKE).test(sent), sent);

    // ---- 5. Highlights view: list, stepper, comments on highlights only ----
    await page.mouse.move(viewport.width / 2, viewport.height / 2); await page.mouse.wheel(0, 700); await sleep(350);
    const y0 = await sy();
    check(`${L}: setup: the report is scrolled down`, y0 > 300, String(y0));
    await press(page, '#hubHl'); await fr.waitForSelector('html.hlv #hlview .hrow');
    const v1 = await view(), b1 = await hubBtn('#hubHl');
    check(`${L}: Highlights opens the list instead of the report (2 rows, button pressed)`, v1.on && v1.title === 'Highlights' && v1.rows === 2 && !v1.docShown && b1.on && b1.pressed === 'true', JSON.stringify(v1));
    check(`${L}: the list has a stepper at 0 / 2`, v1.count === '0 / 2' && v1.cur === -1, v1.count);
    await press(fr, '#hlview .vstep .st-btn >> nth=1'); const s1 = await view();
    await press(fr, '#hlview .vstep .st-btn >> nth=1'); const s2 = await view();
    const nextOff = await fr.evaluate(() => document.querySelectorAll('#hlview .vstep .st-btn')[1].disabled);
    await press(fr, '#hlview .vstep .st-btn >> nth=0'); const s3 = await view();
    check(`${L}: stepper walks the rows: 1 / 2, 2 / 2 (Next stays on at the end: it wraps), back to 1 / 2`, s1.count === '1 / 2' && s1.cur === 0 && s2.count === '2 / 2' && s2.cur === 1 && !nextOff && s3.count === '1 / 2' && s3.cur === 0, [s1.count, s2.count, s3.count].join(', '));
    const hc = await fr.evaluate(() => ({ cards: [...document.querySelectorAll('#threads .th .msg .tx')].map((x) => x.textContent), all: document.querySelector('#cfilter .chip[data-f="all"] b').textContent }));
    check(`${L}: in the Highlights view the comments column shows the 1 comment on a highlight`, hc.cards.join('|') === 'On a highlight' && hc.all === '1', JSON.stringify(hc));
    if (phone) { await fr.tap('#cfab').catch(() => {}); await sleep(350); await shot('hub-highlights-comments-sheet'); await fr.tap('#closeSheet').catch(() => {}); await sleep(300); }
    await shot('hub-highlights-view');

    // ---- 6. the same button again: back to the same place ----
    await press(page, '#hubHl'); await sleep(250);
    const v2 = await view(), y1 = await sy();
    check(`${L}: Highlights again returns to the report at the same place`, !v2.on && v2.docShown && near(y1, y0) && !(await hubBtn('#hubHl')).on, `${y0} -> ${y1}`);

    // ---- 7. a click on a highlight row's text does NOT jump (the text is for selecting); the Jump button does ----
    await press(page, '#hubHl'); await fr.waitForSelector('html.hlv #hlview .hrow');
    await press(fr, '#hlview .hrow >> nth=1 >> .hctx'); await sleep(400);
    const v3a = await view();
    check(`${L}: a click on a highlight row's text stays in the list`, v3a.on, JSON.stringify(v3a));
    await press(fr, '#hlview .hrow >> nth=1 >> .hjp'); await sleep(400);
    const v3 = await view();
    check(`${L}: the Jump button of a highlight row jumps to it in the report`, !v3.on && await inView('mark.hlt.hc-green'), JSON.stringify(v3));

    // ---- 8. Decisions view; Esc returns; switching views keeps the place ----
    await fr.evaluate(() => scrollTo(0, 0)); await sleep(100);
    await page.mouse.move(viewport.width / 2, viewport.height / 2); await page.mouse.wheel(0, 500); await sleep(350);
    const y2 = await sy();
    await press(page, '#hubDec'); await fr.waitForSelector('html.hlv #hlview .drow');
    const d1 = await view(), dchips = await fr.evaluate(() => [...document.querySelectorAll('#hlview .hlf .chip')].map((c) => c.textContent.replace(/\s+/g, ' ').trim()));
    const drows = await fr.evaluate(() => [...document.querySelectorAll('#hlview .drow')].map((r) => r.querySelector('.dqq').textContent + ' :: ' + r.querySelector('.hctx').textContent));
    check(`${L}: Decisions opens the same kind of list (2 rows, stepper 0 / 2, All / Needs you / Answered)`, d1.on && d1.title === 'Decisions' && d1.rows === 2 && d1.count === '0 / 2' && dchips.join('|') === 'All 2|Needs you 2|Answered 0' && (await hubBtn('#hubDec')).on, JSON.stringify({ d1, dchips }));
    check(`${L}: each row shows the question and its state; a commented decision is marked`, /^Ship the new cart on Monday\? :: Not decided yet\. · 💬 comment$/.test(drows[0]) && /^Keep the old checkout for a week\? :: Not decided yet\.$/.test(drows[1]), drows.join(' || '));
    const dc = await fr.evaluate(() => [...document.querySelectorAll('#threads .th .msg .tx')].map((x) => x.textContent));
    check(`${L}: in the Decisions view the comments column shows the 1 comment on a decision`, dc.join('|') === 'In a decision', dc.join('|'));
    await shot('hub-decisions-view');
    await press(page, '#hubHl'); await sleep(250); // straight from one view to the other
    const sw = await view();
    check(`${L}: switching Decisions -> Highlights swaps the list`, sw.on && sw.title === 'Highlights' && (await hubBtn('#hubHl')).on && !(await hubBtn('#hubDec')).on);
    await page.keyboard.press('Escape'); await sleep(250); // focus is on the hub bar after the click
    const v4 = await view(), y3 = await sy();
    check(`${L}: Esc returns to the report at the same place (after a switch too)`, !v4.on && near(y3, y2), `${y2} -> ${y3}`);

    // ---- 9. keyboard in the list (desktop): arrows step, Enter jumps ----
    if (!phone) {
      await press(page, '#hubDec'); await fr.waitForSelector('html.hlv #hlview .drow');
      await fr.click('#hlview h2'); // focus inside the report
      await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown'); const k1 = await view();
      await page.keyboard.press('Enter'); await sleep(400);
      const k2 = await view();
      check(`${L}: ↓ ↓ marks row 2, Enter jumps to that decision`, k1.count === '2 / 2' && k1.cur === 1 && !k2.on && await inView('figure.decision[data-dec]:nth-of-type(2), figure.decision.flash'), JSON.stringify({ k1, k2 }));
      await press(page, '#hubDec'); await fr.waitForSelector('html.hlv'); await fr.click('#hlview h2'); await page.keyboard.press('Escape'); await sleep(200);
      check(`${L}: Esc inside the report also leaves the view`, !(await view()).on);
    }

    // ---- 10. answer a decision by a real click: counts follow; filter chips; row click jumps ----
    await fr.evaluate(() => document.querySelectorAll('figure.decision')[1].scrollIntoView({ block: 'center' })); await sleep(200);
    await press(fr, 'figure.decision >> nth=1 >> .dapp');
    await page.waitForFunction(() => document.querySelector('#hubDec b').textContent === '1', null, { timeout: 6000 }).catch(() => {});
    const dec1 = await hubBtn('#hubDec');
    check(`${L}: after approving one decision the bar shows Decisions 1`, dec1.n === '1', dec1.text);
    await press(page, '#hubDec'); await fr.waitForSelector('html.hlv #hlview .drow');
    const dchips2 = await fr.evaluate(() => [...document.querySelectorAll('#hlview .hlf .chip')].map((c) => c.textContent.replace(/\s+/g, ' ').trim()));
    await press(fr, '#hlview .hlf .chip[data-c="open"]'); await sleep(150);
    const need = await fr.evaluate(() => [...document.querySelectorAll('#hlview .drow .dqq')].map((x) => x.textContent));
    await press(fr, '#hlview .hlf .chip[data-c="done"]'); await sleep(150);
    const done = await fr.evaluate(() => [...document.querySelectorAll('#hlview .drow')].map((r) => r.querySelector('.dqq').textContent + ' :: ' + r.querySelector('.hctx').textContent));
    check(`${L}: list filters: All 2 · Needs you 1 · Answered 1, each shows the right rows`, dchips2.join('|') === 'All 2|Needs you 1|Answered 1' && need.join('|') === 'Ship the new cart on Monday?' && /^Keep the old checkout for a week\? :: You approved: Keep it/.test(done[0] || ''), JSON.stringify({ dchips2, need, done }));
    await press(fr, '#hlview .hlf .chip[data-c="all"]'); await sleep(150);

    // ---- 11. comment from inside a list view (select words of a listed decision) ----
    const box = await fr.evaluate(() => { const n = document.querySelector('#hlview .drow .dqq').firstChild, i = n.nodeValue.indexOf('new cart'), g = document.createRange(); g.setStart(n, i); g.setEnd(n, i + 8); const b = g.getBoundingClientRect(); return { x1: b.left + 1, x2: b.right - 1, y: b.top + b.height / 2 }; });
    const off = await (await fr.frameElement()).boundingBox();
    await page.mouse.move(off.x + box.x1, off.y + box.y); await page.mouse.down(); await page.mouse.move(off.x + box.x2, off.y + box.y, { steps: 6 }); await page.mouse.up(); await sleep(300);
    const stillView = (await view()).on;
    await fr.click('#selbar #cbtn'); await fr.waitForSelector('#composer textarea');
    await fr.type('#composer textarea', 'Written from the Decisions list'); await fr.click('#composer .btn.pri');
    await fr.waitForFunction(() => [...document.querySelectorAll('#threads .th .msg .tx')].some((x) => x.textContent === 'Written from the Decisions list'), null, { timeout: 6000 }).catch(() => {});
    const saved = JSON.parse(fs.readFileSync(path.join(rdir, 'comments.json'), 'utf8')), mine = (saved.threads || []).find((t) => t.messages.some((m) => m.text === 'Written from the Decisions list'));
    const after = await fr.evaluate(() => ({ cards: [...document.querySelectorAll('#threads .th .msg .tx')].map((x) => x.textContent), on: document.documentElement.classList.contains('hlv') }));
    check(`${L}: selecting words in a listed decision does not jump; Comment saves a thread on those words`, stillView && !!mine && mine.anchor.quote === 'new cart', mine ? JSON.stringify(mine.anchor).slice(0, 120) : 'no thread');
    check(`${L}: the new comment shows in the column while the Decisions view stays open`, after.on && after.cards.includes('Written from the Decisions list') && after.cards.includes('In a decision') && !after.cards.includes('Somewhere else'), after.cards.join('|'));
    if (phone) { await fr.tap('#closeSheet').catch(() => {}); await sleep(300); }
    await press(fr, '#hlview .drow >> nth=1 >> .hjp'); await sleep(400);
    const j = await view(), mk = await fr.evaluate(() => { const f = document.querySelectorAll('figure.decision')[1].getBoundingClientRect(); return f.top >= 0 && f.top < innerHeight; });
    check(`${L}: Jump on a decision row goes to that decision card`, !j.on && mk);
    const mark = await fr.evaluate(() => [...document.querySelectorAll('figure.decision mark.cm')].map((m) => m.textContent).join('|'));
    check(`${L}: back in the report the new comment is marked on the decision's words`, /new cart/.test(mark), mark);

    check(`${L}: hub: no sideways scroll`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1) && await fr.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));

    // =================== the report page alone ===================
    const p2 = await browser.newPage({ viewport, colorScheme: scheme, hasTouch: phone }); p2.setDefaultTimeout(8000);
    p2.on('pageerror', (e) => errs.push('alone: ' + e.message));
    // the report's own bar is sticky: press it where it is on screen, as a reader does (a scripted click would first
    // try to scroll the sticky button "into view" and move the page)
    const hit = async (sel) => { const b = await p2.locator(sel).boundingBox(); const x = b.x + b.width / 2, y = b.y + b.height / 2; if (phone) await p2.touchscreen.tap(x, y); else await p2.mouse.click(x, y); };
    await p2.goto(`${h.base}r/${st.id}/`); await p2.waitForSelector('#vseg:not([hidden])'); await p2.waitForSelector('mark.hlt');
    await p2.waitForFunction(() => document.querySelector('#needBtn b').textContent === '1' && document.querySelector('#hlBtn b').textContent === '2', null, { timeout: 6000 }).catch(() => {});
    const top = await p2.evaluate(() => { const g = (s) => document.querySelector(s).getBoundingClientRect(), hd = g('header.top'), v = g('#vseg'), t = g('header.top .t'), c = g('#cmtBtn'); const l = (s) => getComputedStyle(document.querySelector(s + ' .lbl')).display !== 'none'; return { hd: [hd.left, hd.right], v: [v.left, v.right], tRight: t.right, cLeft: c.left, dec: document.querySelector('#needBtn').textContent, hl: document.querySelector('#hlBtn').textContent, labels: l('#needBtn') && l('#hlBtn'), seg: getComputedStyle(document.querySelector('#vseg')).borderTopLeftRadius, vb: getComputedStyle(document.querySelector('#hlBtn')).borderTopLeftRadius, chips: getComputedStyle(document.querySelector('#cfilter')).borderTopLeftRadius, inCol: !!document.querySelector('.mhead #needBtn,.mhead #hlBtn,#cseg'), over: document.documentElement.scrollWidth > innerWidth + 1 }; });
    check(`${L}: alone: the report's own top bar has Decisions 1 and Highlights 2, not the comments column`, /1$/.test(top.dec) && /2$/.test(top.hl) && !top.inCol && top.labels === !phone, `${top.dec} / ${top.hl}`);
    const tmid = (top.v[0] + top.v[1]) / 2, hmid = (top.hd[0] + top.hd[1]) / 2;
    check(`${L}: alone: the pair is ${phone ? 'between the title and Comments' : 'centred in the bar'}, no overflow`, top.v[0] >= top.tRight - 1 && top.v[1] <= top.cLeft + 1 && !top.over && (phone || near(tmid, hmid, 40)), `mid ${Math.round(tmid)} vs ${Math.round(hmid)}`);
    check(`${L}: alone: pair and chips share the radius token`, top.seg === '10px' && top.vb === '8px' && top.chips === '10px', JSON.stringify([top.seg, top.vb, top.chips]));
    await p2.mouse.move(viewport.width / 2, viewport.height / 2); await p2.mouse.wheel(0, 600); await sleep(350);
    const ay = await p2.evaluate(() => Math.round(scrollY));
    await hit('#needBtn'); await p2.waitForSelector('html.hlv #hlview .drow');
    const a1 = await p2.evaluate(() => ({ title: document.querySelector('#hlview h2').textContent, rows: document.querySelectorAll('#hlview .hrow').length, on: document.querySelector('#needBtn').classList.contains('on') }));
    await p2.screenshot({ path: path.join(SHOTS, `${L}-alone-decisions-view.png`) });
    await hit('#hlBtn'); await p2.waitForSelector('#hlview .hrow[data-h]');
    const a2 = await p2.evaluate(() => ({ title: document.querySelector('#hlview h2').textContent, rows: document.querySelectorAll('#hlview .hrow').length, on: document.querySelector('#hlBtn').classList.contains('on'), decOn: document.querySelector('#needBtn').classList.contains('on') }));
    await p2.screenshot({ path: path.join(SHOTS, `${L}-alone-highlights-view.png`) });
    await p2.keyboard.press('Escape'); await sleep(250);
    const a3 = await p2.evaluate(() => ({ on: document.documentElement.classList.contains('hlv'), y: Math.round(scrollY) }));
    check(`${L}: alone: Decisions list, then Highlights list, then Esc back to the same place`, a1.title === 'Decisions' && a1.rows === 2 && a1.on && a2.title === 'Highlights' && a2.rows === 2 && a2.on && !a2.decOn && !a3.on && near(a3.y, ay), JSON.stringify({ a1, a2, a3, ay }));
    await hit('#hlBtn'); await p2.waitForSelector('html.hlv'); await hit('#hlview .hlback'); await sleep(250);
    check(`${L}: alone: "Back to report" also returns to the same place`, await p2.evaluate((y) => !document.documentElement.classList.contains('hlv') && Math.abs(scrollY - y) <= 2, ay));
    await p2.evaluate(() => scrollTo(0, 0)); await sleep(150);
    await p2.screenshot({ path: path.join(SHOTS, `${L}-alone-top.png`) });
    if (phone) { await p2.tap('#cmtBtn'); await sleep(400); await p2.screenshot({ path: path.join(SHOTS, `${L}-alone-comments-sheet.png`) }); }
    else await p2.locator('aside.margin').screenshot({ path: path.join(SHOTS, `${L}-alone-comments-column.png`) });
    check(`${L}: alone: no sideways scroll`, await p2.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    check(`${L}: no browser dialog ever opened, no page errors`, !errs.length, errs.join(' | '));
  } catch (e) {
    for (const [i, pg] of (browser.contexts().flatMap((c) => c.pages())).entries()) await pg.screenshot({ path: path.join(SHOTS, `${label}-FAIL-${i}.png`) }).catch(() => {});
    throw e;
  } finally { await browser.close(); h.stop(); }
}

for (const [label, vp, scheme] of [['1440-light', { width: 1440, height: 900 }, 'light'], ['2400-dark', { width: 2400, height: 1300 }, 'dark'], ['390-touch', { width: 390, height: 844 }, 'light']]) {
  try { await run(label, vp, scheme); } catch (e) { check(`${label}: run finished`, false, String(e.message).split('\n')[0]); }
}
console.log(results.join('\n'));
console.log(`shots: ${SHOTS}`);
process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
