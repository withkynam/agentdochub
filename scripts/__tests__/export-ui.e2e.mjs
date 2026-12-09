// Real-browser check of Export ▾ (was the PDF button), in the hub bar and on the report page.
//   - desktop: Export ▾ in the bar opens a panel (PDF + "Include comments" + "Include highlights" + Export PDF)
//   - phone: Export lives in the ⋯ menu (hub: an "Export…" row; report page: the ⋯ button)
//   - the two toggles are remembered (after a reload, and between the hub and the report page)
//   - the PDF honours them: comments as a list after the report; highlights keep their colour marks
//     (proved in a real PDF made by the browser with "background graphics" off: the highlight fill is in it or not)
// 1440 light, 2400 dark, 390 touch. Real clicks and taps; page.evaluate only reads (and stands in for the print window).
//   PLAYWRIGHT=<path to playwright> node scripts/__tests__/export-ui.e2e.mjs [shotDir]
// Isolation: scratch store, hub on a free port (hub-proc startHub), REPORT_DELIVER_ALLOW = a fake session name only.
import fs from 'node:fs';
import os from 'node:os';
import './tmp-clean.mjs'; // removes this run's temp dirs on exit
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
let chromium; try { ({ chromium } = require(process.env.PLAYWRIGHT || 'playwright')); } catch { console.error('Playwright not found: set PLAYWRIGHT=<path to the playwright package>'); process.exit(2); }
const here = path.dirname(fileURLToPath(import.meta.url)), S = path.join(here, '..');
const SHOTS = process.argv[2] || path.join(os.tmpdir(), 'export-ui-shots');
fs.mkdirSync(SHOTS, { recursive: true });
const { startHub } = await import('./hub-proc.mjs');
const FAKE = 'fake-lane-export';
const results = [];
const check = (name, ok, extra = '') => { results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' - ' + extra : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// every drawing instruction of a PDF, as text (the browser deflates its page streams)
function pdfOps(buf) {
  const out = []; let i = 0;
  for (;;) {
    const s = buf.indexOf('stream', i); if (s < 0) break;
    let a = s + 6; if (buf[a] === 13) a++; if (buf[a] === 10) a++;
    const e = buf.indexOf('endstream', a); if (e < 0) break;
    try { out.push(zlib.inflateSync(buf.subarray(a, e)).toString('latin1')); } catch { /* not a deflated stream */ }
    i = e + 9;
  }
  return out.join('\n');
}
// the yellow highlight (rgb 255 212 0) as a fill colour; green (60 200 90) likewise
const YELLOW = /(^|\s)1 0?\.83\d* 0 rg/m, GREEN = /(^|\s)0?\.23\d* 0?\.78\d* 0?\.35\d* rg/m;

function store() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rexp-'));
  const env = { ...process.env, REPORT_HUB_DIR: dir, REPORT_TZ: 'UTC', REPORT_NO_AUTOSTART: '1', REPORT_TEAM_SYNC: 'off', REPORT_TEAM_GH: 'off', REPORT_TEAM_AGENTS: 'off', REPORT_DELIVER_ALLOW: FAKE };
  // the demo report + an image and a 12-row table (a filter box appears over 10 rows), for the HTML export
  const src = fs.mkdtempSync(path.join(os.tmpdir(), 'rexp-src-'));
  fs.mkdirSync(path.join(src, 'media')); fs.copyFileSync(path.join(S, '..', 'examples', 'media', 'shot.png'), path.join(src, 'media', 'shot.png'));
  const rows = Array.from({ length: 12 }, (_, i) => `| Row ${String.fromCharCode(65 + i)} | ${(i * 7) % 12} |`).join('\n');
  fs.writeFileSync(path.join(src, 'export-demo.md'), fs.readFileSync(path.join(S, '..', 'examples', 'demo-report.md'), 'utf8') + `\n\n## Export extras\n\n![A screenshot for export](media/shot.png)\n\n\`\`\`js\nconst veryLongLine = 'keep every character of this code block intact, even when the line runs well past the page edge';\n\`\`\`\n\n| Name | Score |\n|---|---|\n${rows}\n`);
  const id = execFileSync('node', [path.join(S, 'hub.mjs'), 'add', path.join(src, 'export-demo.md'), '--author', FAKE], { env, encoding: 'utf8' }).match(/^added (\S+)/m)[1];
  return { dir, env, id };
}

async function run(label, viewport, scheme, touch) {
  const L = label, phone = viewport.width < 600;
  const st = store();
  const { applyToFile: addComment } = await import(path.join(S, 'comments-store.mjs'));
  const { applyToFile: addHl } = await import(path.join(S, 'highlights-store.mjs'));
  const rdir = path.join(st.dir, 'reports', st.id);
  addComment(path.join(rdir, 'comments.json'), { op: 'add', anchor: { quote: 'Roll out to everyone now?' }, text: 'Seeded comment one', author: 'you' });
  addComment(path.join(rdir, 'comments.json'), { op: 'add', anchor: { quote: 'The canary started on Monday' }, text: 'Seeded comment two', author: 'you' });
  addHl(path.join(rdir, 'highlights.json'), { op: 'add', anchor: { quote: 'Numbers look good so far' }, color: 'yellow' });
  { const cf = path.join(rdir, 'comments.json'), cj = JSON.parse(fs.readFileSync(cf, 'utf8')); cj.threads[1].messages[0].by = { name: 'Ada Lovelace', email: 'ada@example.invalid' }; fs.writeFileSync(cf, JSON.stringify(cj)); } // a teammate's comment: a real name in the HTML export
  addHl(path.join(rdir, 'highlights.json'), { op: 'add', anchor: { quote: 'Fix the two flaky tests' }, color: 'green' });
  const h = await startHub(S, st.env, { allow: [FAKE] });
  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext({ viewport, colorScheme: scheme, hasTouch: touch, isMobile: touch });
    const page = await ctx.newPage(); page.setDefaultTimeout(8000);
    const errs = []; page.on('pageerror', (e) => errs.push(e.message));
    page.on('dialog', (d) => { errs.push(`browser dialog: ${d.message()}`); d.dismiss().catch(() => {}); });
    const shot = (n) => page.screenshot({ path: path.join(SHOTS, `${L}-${n}.png`) });
    const press = (sel) => (touch ? page.tap(sel) : page.click(sel));
    const panel = () => page.evaluate(() => { const p = document.querySelector('.expp'); if (!p) return null; const r = p.getBoundingClientRect(), g = p.querySelector('.expgo').getBoundingClientRect(), row = p.querySelector('.expt').getBoundingClientRect(), sw = (k) => p.querySelector(`.expsw[data-exp="${k}"]`).checked, hit = document.elementFromPoint(r.left + r.width / 2, r.top + 14);
      return { text: p.innerText.replace(/\s+/g, ' ').trim(), comments: sw('comments'), highlights: sw('highlights'), fmt: [...p.querySelectorAll('.expo')].map((b) => b.textContent + ':' + b.getAttribute('aria-checked')).join(), fits: r.left >= 0 && r.top >= 0 && r.right <= innerWidth + 0.5 && r.bottom <= innerHeight + 0.5, top: p.contains(hit), goH: Math.round(g.height), rowH: Math.round(row.height), left: Math.round(r.left), right: Math.round(r.right), y: Math.round(r.top) }; });
    const prefs = () => page.evaluate(() => JSON.parse(localStorage.getItem('hub.exp') || 'null'));
    // the print window belongs to the browser: note what the page looks like when it would open, and leave it "open"
    const STUB = () => { window.__printed = []; window.print = () => { const r = document.documentElement, d = document.querySelector('#doc'), l = document.querySelector('#printComments'); window.__printed.push({ pc: r.classList.contains('pc'), ph: r.classList.contains('ph'), list: l ? l.innerText.replace(/\s+/g, ' ').trim() : '', last: !!l && d.lastElementChild === l }); }; };
    const closePrint = (t) => t.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    const printedOf = (t) => t.evaluate(() => (window.__printed || []).slice());
    const waitPrinted = (t, n) => t.waitForFunction((k) => (window.__printed || []).length >= k, n, { timeout: 5000 }).catch(() => {});

    // =================== A. the hub bar ===================
    await page.goto(`${h.base}#${st.id}`);
    await page.waitForSelector('#pdfWrap:not([hidden])', { state: 'attached' });
    let fr = null; for (let i = 0; i < 80 && !fr; i++) { fr = page.frame({ url: new RegExp(`/r/${st.id}/`) }); if (!fr) await sleep(100); } // the hub loads the report frame a moment after the bar
    await fr.waitForSelector('mark.hlt'); await fr.evaluate(STUB);
    const bar = await page.evaluate(() => { const v = (s) => { const e = document.querySelector(s); return !!e && !e.hidden && getComputedStyle(e).display !== 'none' && e.getBoundingClientRect().width > 0; }, e = document.querySelector('#exportBtn'), b = document.querySelector('#bar'); return { exp: v('#exportBtn'), more: v('#barMore'), text: e.textContent.trim(), caret: !!e.querySelector('svg'), old: !!document.querySelector('#pdfBtn,#pdfMore'), over: b.scrollWidth > b.clientWidth + 1 || document.documentElement.scrollWidth > innerWidth + 1 }; });
    if (phone) check(`${L}: A1 hub, phone: no Export in the bar, the ⋯ button is there, the bar fits`, !bar.exp && bar.more && !bar.old && !bar.over, JSON.stringify(bar));
    else check(`${L}: A1 hub: the bar shows one "Export ▾" button (the PDF split is gone), the bar fits`, bar.exp && bar.text === 'Export' && bar.caret && !bar.old && !bar.more && !bar.over, JSON.stringify(bar));
    await shot('a1-hub-bar');
    const openHub = async () => { if (phone) { await page.tap('#barMore'); await page.waitForSelector('.menu .mi'); await page.tap('.menu >> text=Export…'); } else await press('#exportBtn'); await page.waitForSelector('.expp'); await sleep(150); };
    if (phone) {
      await page.tap('#barMore'); await page.waitForSelector('.menu .mi');
      const items = await page.evaluate(() => [...document.querySelectorAll('.menu .mi')].map((b) => b.textContent.trim()));
      check(`${L}: A2 hub, phone: the ⋯ menu has one "Export…" row (no "Save as PDF" rows)`, items.filter((t) => t === 'Export…').length === 1 && !items.some((t) => /PDF/.test(t)), items.join(' | '));
      await shot('a2-hub-more-menu');
      await page.tap('.menu >> text=Export…'); await page.waitForSelector('.expp'); await sleep(150);
    } else await openHub();
    const p1 = await panel();
    check(`${L}: A3 hub: the panel reads Export / Format PDF / Include comments / Include highlights / Export PDF`, /^Export Format PDF HTML Include comments .*Include highlights .*Export PDF$/.test(p1.text) && p1.fmt === 'PDF:true,HTML:false', p1.text);
    check(`${L}: A4 hub: first use = comments off, highlights on`, p1.comments === false && p1.highlights === true, JSON.stringify(p1));
    check(`${L}: A5 hub: the panel is fully on screen and on top${touch ? ', rows and the button are 44 px or taller' : ''}`, p1.fits && p1.top && (!touch || (p1.goH >= 44 && p1.rowH >= 44)), JSON.stringify(p1));
    if (!phone) { const a = await page.evaluate(() => { const b = document.querySelector('#exportBtn'), r = b.getBoundingClientRect(); return { right: Math.round(r.right), bottom: Math.round(r.bottom), open: b.getAttribute('aria-expanded') }; }); check(`${L}: A6 hub: the panel hangs under the Export button, which is marked open`, a.open === 'true' && p1.y >= a.bottom && p1.y - a.bottom <= 12 && p1.left <= a.right && p1.right >= a.right - 1, JSON.stringify({ a, p1 })); }
    await shot('a3-hub-panel');
    // flip "Include comments" on with a real click on the switch: saved at once
    await press('.expp .expsw[data-exp="comments"]'); await sleep(250);
    const p2 = await panel();
    check(`${L}: A7 hub: a click on "Include comments" turns it on and is saved at once`, p2.comments === true && JSON.stringify(await prefs()) === '{"comments":true,"highlights":true}', JSON.stringify(await prefs()));
    await shot('a7-hub-comments-on');
    // close without exporting: Esc (desktop) / a press outside
    if (!touch) { await page.keyboard.press('Escape'); await sleep(200); check(`${L}: A8 hub: Esc closes the panel, nothing is printed`, !(await page.$('.expp')) && (await printedOf(fr)).length === 0 && (phone || (await page.getAttribute('#exportBtn', 'aria-expanded')) === 'false')); await openHub(); }
    if (touch) await page.touchscreen.tap(Math.round(viewport.width / 2), Math.min(viewport.height - 40, 700)); else await page.mouse.click(Math.round(viewport.width / 2), 700);
    await sleep(250);
    check(`${L}: A9 hub: a press outside closes the panel, nothing is printed`, !(await page.$('.expp')) && (await printedOf(fr)).length === 0);
    // reopen: the choice was remembered; the label is a tap target too
    await openHub();
    const p3 = await panel();
    check(`${L}: A10 hub: reopened, "Include comments" is still on`, p3.comments === true && p3.highlights === true, JSON.stringify(p3));
    await press('.expp .expgo'); await waitPrinted(fr, 1);
    const pr1 = (await printedOf(fr))[0] || {};
    check(`${L}: A11 hub: Export PDF prints the open report with both: comments list after the report, highlights marked`, pr1.pc && pr1.ph && pr1.last && /^Comments \(2\)/.test(pr1.list) && /Roll out to everyone now\?/.test(pr1.list) && /You: Seeded comment one/.test(pr1.list) && /You: Seeded comment two/.test(pr1.list) && !(await page.$('.expp')), JSON.stringify(pr1));
    await closePrint(fr); await sleep(150);
    const clean1 = await fr.evaluate(() => ({ list: !!document.querySelector('#printComments'), cls: document.documentElement.className }));
    check(`${L}: A12 hub: after the print window closes the list and the print modes are gone`, !clean1.list && !/\b(pc|ph)\b/.test(clean1.cls), JSON.stringify(clean1));
    // both off, by tapping the words (the whole row is the switch)
    await openHub();
    await press('.expp .expt:has(.expsw[data-exp="comments"]) .expl'); await press('.expp .expt:has(.expsw[data-exp="highlights"]) .expl'); await sleep(250);
    const p4 = await panel();
    check(`${L}: A13 hub: a press on the words flips the switch (both off now)`, p4.comments === false && p4.highlights === false, JSON.stringify(p4));
    await shot('a13-hub-both-off');
    await press('.expp .expgo'); await waitPrinted(fr, 2);
    const pr2 = (await printedOf(fr))[1] || {};
    check(`${L}: A14 hub: Export PDF with both off: no comments list, no highlight mode`, pr2.pc === false && pr2.ph === false && pr2.list === '', JSON.stringify(pr2));
    await closePrint(fr);
    const hubWide = await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
    check(`${L}: A15 hub: no sideways scroll`, hubWide);

    // =================== B. the report page on its own ===================
    await page.goto(`${h.base}r/${st.id}/`); await page.waitForSelector('mark.hlt'); await page.evaluate(STUB);
    const opener = phone ? '#topMore' : '#exportBtn';
    const top = await page.evaluate(() => { const v = (s) => { const e = document.querySelector(s); return !!e && getComputedStyle(e).display !== 'none' && e.getBoundingClientRect().width > 0; }, t = document.querySelector('header.top'); return { exp: v('#exportBtn'), more: v('#topMore'), old: !!document.querySelector('#pdfBtn'), over: t.scrollWidth > t.clientWidth + 1 || document.documentElement.scrollWidth > innerWidth + 1, moreW: Math.round(document.querySelector('#topMore').getBoundingClientRect().width) }; });
    if (phone) check(`${L}: B1 report page, phone: Export ▾ is hidden, the ⋯ button (36 px or wider) is there, the bar fits`, !top.exp && top.more && top.moreW >= 36 && !top.old && !top.over, JSON.stringify(top));
    else check(`${L}: B1 report page: "Export ▾" in the top bar (no PDF button, no ⋯), the bar fits`, top.exp && !top.more && !top.old && !top.over, JSON.stringify(top));
    await press(opener); await page.waitForSelector('.expp'); await sleep(150);
    const q1 = await panel();
    check(`${L}: B2 report page: the same panel; it shows the choice made in the hub (both off)`, /^Export Format PDF HTML Include comments .*Include highlights .*Export PDF$/.test(q1.text) && q1.comments === false && q1.highlights === false, JSON.stringify(q1));
    check(`${L}: B3 report page: the panel is fully on screen and on top`, q1.fits && q1.top, JSON.stringify(q1));
    // highlights off: the real PDF has no highlight fill
    await press('.expp .expgo'); await waitPrinted(page, 1);
    const off = (await printedOf(page))[0] || {};
    const scr0 = await page.evaluate(() => getComputedStyle(document.querySelector('mark.hlt')).backgroundColor);
    const pdfOff = await page.pdf({ printBackground: false, format: 'A4' });
    fs.writeFileSync(path.join(SHOTS, `${L}-b4-without.pdf`), pdfOff);
    const opsOff = pdfOps(pdfOff);
    check(`${L}: B4 report page: PDF with both off: no comments list, and the PDF has no highlight colour in it`, off.pc === false && off.ph === false && off.list === '' && pdfOff.subarray(0, 5).toString() === '%PDF-' && opsOff.length > 500 && !YELLOW.test(opsOff) && !GREEN.test(opsOff), JSON.stringify({ off, ops: opsOff.length }));
    await closePrint(page); await sleep(150);
    const scr1 = await page.evaluate(() => getComputedStyle(document.querySelector('mark.hlt')).backgroundColor);
    check(`${L}: B5 report page: on screen the highlights never went away`, !/rgba\(0, 0, 0, 0\)|transparent/.test(scr0) && scr1 === scr0, `${scr0} / ${scr1}`);
    // both on
    await press(opener); await page.waitForSelector('.expp');
    await press('.expp .expsw[data-exp="comments"]'); await press('.expp .expsw[data-exp="highlights"]'); await sleep(250);
    const q2 = await panel();
    check(`${L}: B6 report page: both switches turned on`, q2.comments === true && q2.highlights === true, JSON.stringify(q2));
    await shot('b6-page-panel-both-on');
    await press('.expp .expgo'); await waitPrinted(page, 2);
    const on = (await printedOf(page))[1] || {};
    // what the paper looks like: the print layout, as the print window would show it
    await page.emulateMedia({ media: 'print' });
    const pv = await page.evaluate(() => { const m = document.querySelector('mark.hlt'), cs = getComputedStyle(m), l = document.querySelector('#printComments'), vis = (s) => { const e = document.querySelector(s); return !!e && getComputedStyle(e).display !== 'none'; }; return { bg: cs.backgroundColor, ink: cs.color, cm: getComputedStyle(document.querySelector('mark.cm')).color, adj: cs.printColorAdjust || cs.webkitPrintColorAdjust, list: !!l && getComputedStyle(l).display !== 'none', top: vis('header.top'), btn: vis('#exportBtn') || vis('#topMore'), panel: vis('.expp') }; });
    check(`${L}: B7 report page: print layout with both on: highlight keeps its colour (forced to print), comments list shown, no bar or buttons`, !/rgba\(0, 0, 0, 0\)|transparent/.test(pv.bg) && pv.adj === 'exact' && pv.list && !pv.top && !pv.btn && !pv.panel, JSON.stringify(pv));
    check(`${L}: B7b report page: on paper the marks use the light tint with dark text (readable in ${scheme} mode too)`, pv.bg === 'rgba(255, 212, 0, 0.42)' && pv.ink === 'rgb(29, 29, 27)' && pv.cm === 'rgb(29, 29, 27)', JSON.stringify({ bg: pv.bg, ink: pv.ink, cm: pv.cm }));
    await page.locator('mark.hlt').first().scrollIntoViewIfNeeded(); await shot('b7-print-highlights');
    await page.locator('#printComments').scrollIntoViewIfNeeded(); await shot('b7-print-comments');
    await page.emulateMedia({ media: null, colorScheme: scheme });
    const pdfOn = await page.pdf({ printBackground: false, format: 'A4' });
    fs.writeFileSync(path.join(SHOTS, `${L}-b8-with.pdf`), pdfOn);
    const opsOn = pdfOps(pdfOn);
    check(`${L}: B8 report page: PDF with both on: comments listed after the report; the yellow and green highlight fills are in the PDF (background graphics off)`, on.pc && on.ph && on.last && /^Comments \(2\)/.test(on.list) && /You: Seeded comment two/.test(on.list) && YELLOW.test(opsOn) && GREEN.test(opsOn) && pdfOn.length > pdfOff.length, JSON.stringify({ on, y: YELLOW.test(opsOn), g: GREEN.test(opsOn), sizes: [pdfOff.length, pdfOn.length] }));
    await closePrint(page); await sleep(150);
    const clean2 = await page.evaluate(() => ({ list: !!document.querySelector('#printComments'), cls: document.documentElement.className }));
    check(`${L}: B9 report page: after printing the list and the print modes are gone`, !clean2.list && !/\b(pc|ph)\b/.test(clean2.cls), JSON.stringify(clean2));
    // remembered after a reload
    await page.reload(); await page.waitForSelector('mark.hlt'); await page.evaluate(STUB);
    await press(opener); await page.waitForSelector('.expp'); await sleep(150);
    const q3 = await panel();
    check(`${L}: B10 report page: after a reload both switches are still on`, q3.comments === true && q3.highlights === true, JSON.stringify(q3));
    await shot('b10-page-panel-after-reload');
    // keyboard (desktop): focus starts on Export PDF, Tab walks the panel, Space flips a switch, Esc returns to the button
    if (!touch) {
      const f0 = await page.evaluate(() => document.activeElement && document.activeElement.className);
      await page.keyboard.press('Shift+Tab'); await page.keyboard.press('Space'); await sleep(150);
      const q4 = await panel();
      await page.keyboard.press('Space'); await sleep(150);
      await page.keyboard.press('Escape'); await sleep(200);
      const f1 = await page.evaluate(() => document.activeElement && document.activeElement.id);
      check(`${L}: B11 report page: keyboard: focus starts on Export PDF, Space flips the switch before it, Esc closes and returns to Export ▾`, /expgo/.test(f0 || '') && q4.highlights === false && !(await page.$('.expp')) && f1 === 'exportBtn' && (await printedOf(page)).length === 0, JSON.stringify({ f0, f1, q4h: q4.highlights }));
      await press(opener); await page.waitForSelector('.expp');
      await press(opener); await sleep(200);
      check(`${L}: B12 report page: a second click on Export ▾ closes the panel`, !(await page.$('.expp')) && (await page.getAttribute('#exportBtn', 'aria-expanded')) === 'false');
    } else {
      await page.touchscreen.tap(Math.round(viewport.width / 2), viewport.height - 60); await sleep(250);
      check(`${L}: B11 report page: a tap outside closes the panel, nothing is printed`, !(await page.$('.expp')) && (await printedOf(page)).length === 0);
    }
    // =================== C. HTML export (report page) ===================
    const htmlExport = async (tag) => { const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), press('.expp .expgo')]); const f = path.join(SHOTS, `${L}-${tag}-${dl.suggestedFilename()}`); await dl.saveAs(f); const all = fs.readFileSync(f, "utf8"); return { name: dl.suggestedFilename(), file: f, all, markup: all.replace(/<script>[\s\S]*?<\/script>/g, ''), html: all.replace(/<script>[\s\S]*?<\/script>/g, (m) => (m.length > 100000 ? "<script>/* vendored library */</script>" : m)) }; };
    await press(opener); await page.waitForSelector('.expp');
    await press('.expp .expo[data-format="html"]'); await sleep(150);
    const c1 = await panel(); const pf = await prefs();
    check(`${L}: C1 HTML chosen: the button reads Export HTML and the choice is saved`, /Export HTML$/.test(c1.text) && c1.fmt === 'PDF:false,HTML:true' && pf.format === 'html', JSON.stringify({ t: c1.text, pf }));
    if (!c1.comments) await press('.expp .expsw[data-exp="comments"]'); if (!c1.highlights) await press('.expp .expsw[data-exp="highlights"]'); await sleep(150);
    await shot('c1-panel-html');
    const e1 = await htmlExport('both-on');
    const imgs = [...e1.markup.matchAll(/<img\b[^>]*\bsrc="([^"]*)"/g)].map((m) => m[1]);
    const MARK = (c) => new RegExp(`<mark\\b[^>]*class="[^"]*\\b${c}\\b`);
    const HUB = /fetch\(['"](comments|checklist|highlights|decisions|edit)|["'(]\/(team|suggest|api|vendor|r)\/|127\.0\.0\.1|localhost:\d/;
    check(`${L}: C2 the file is named from the report title`, e1.name === 'Weekly agent report: checkout redesign.html'.replace(/:/g, ' ').replace(/\s+/g, ' '), e1.name);
    check(`${L}: C3 every image is a data: URI (${imgs.length} images)`, imgs.length > 0 && imgs.every((u) => u.startsWith('data:')), imgs.map((u) => u.slice(0, 30)).join());
    check(`${L}: C4 no hub endpoints in the file, no hub UI (comment column, Send to agent, Export, composer)`, !HUB.test(e1.html) && !/id="(margin|cbtn|exportBtn|composer|cmtBtn)"/.test(e1.html) && !/Send to agent/.test(e1.html), (e1.html.match(HUB) || [''])[0]);
    check(`${L}: C5 highlights on: colour marks kept; comments on: the list with real names`, MARK('hlt').test(e1.markup) && /id="printComments"/.test(e1.markup) && /Ada Lovelace: Seeded comment (one|two)/.test(e1.markup) && />[^<:]+: Seeded comment one</.test(e1.markup) && MARK('cm').test(e1.markup), (e1.markup.match(/id="printComments"[\s\S]{0,300}/) || ['no list'])[0]);
    // open the file with the network off: zero requests, and it still works
    const offCtx = await browser.newContext({ viewport, colorScheme: scheme, hasTouch: touch, isMobile: touch, offline: true });
    const fp = await offCtx.newPage(); const reqs = []; const ferrs = [];
    fp.on('request', (r) => { if (!/^(file|data|blob|about):/.test(r.url())) reqs.push(r.url()); }); fp.on('pageerror', (e) => ferrs.push(e.message));
    await fp.goto('file://' + e1.file); await fp.waitForLoadState('load');
    await fp.waitForSelector('figure .viz-on, .viz-on', { timeout: 15000 }).catch(() => {});
    const fv = await fp.evaluate(() => ({ vizOn: document.querySelectorAll('.viz-on').length, viz: document.querySelectorAll('script.viz').length, svg: document.querySelectorAll('.viz-out svg').length, pre: document.querySelectorAll('pre').length, copy: document.querySelectorAll('pre > button.copy').length, bg: getComputedStyle(document.body).backgroundColor, hdr: !!document.querySelector('header.top #outlineBtn') }));
    check(`${L}: C6 opened offline: zero network requests, no page errors`, reqs.length === 0 && !ferrs.length, reqs.concat(ferrs).join(' | '));
    check(`${L}: C7 diagrams and charts are drawn live in the file`, fv.viz > 0 && fv.vizOn === fv.viz && fv.svg >= fv.viz, JSON.stringify(fv));
    check(`${L}: C8 ${scheme} page: themed background, code blocks kept with Copy`, (scheme === 'dark' ? fv.bg === 'rgb(21, 22, 26)' : fv.bg !== 'rgb(21, 22, 26)') && fv.pre > 0 && fv.copy === fv.pre, JSON.stringify(fv));
    const tog = await fp.evaluate(() => { const d = document.querySelector('#doc details:not([open])'); return d ? 1 : 0; });
    if (tog) { if (touch) await fp.tap('#doc details:not([open]) > summary'); else await fp.click('#doc details:not([open]) > summary'); }
    const opened = await fp.evaluate(() => [...document.querySelectorAll('#doc details')].some((d) => d.open));
    const inp = fp.locator('.filter input').last(); await inp.fill('Row C');
    const flt = await fp.evaluate(() => { const t = [...document.querySelectorAll('.tbl table')].pop(); return [...t.tBodies[0].rows].filter((r) => r.style.display !== 'none').map((r) => r.cells[0].textContent.trim()); });
    await inp.fill(''); await fp.locator('.tbl table').last().locator('th').nth(1).click(); await fp.locator('.tbl table').last().locator('th').nth(1).click();
    const sorted = await fp.evaluate(() => { const t = [...document.querySelectorAll('.tbl table')].pop(); return [...t.tBodies[0].rows].map((r) => +r.cells[1].textContent); });
    check(`${L}: C9 in the file a toggle opens, the table filter and sort work`, tog === 1 && opened && flt.join() === 'Row C' && sorted.every((v, i) => !i || sorted[i - 1] >= v), JSON.stringify({ tog, opened, flt, sorted }));
    // comments link both ways, threads fold, the list filters
    const click = (loc) => (touch ? loc.tap() : loc.click());
    await click(fp.locator('mark.cm[data-t]').first()); await sleep(100);
    const toThread = await fp.evaluate(() => { const m = document.querySelector('mark.cm[data-t]'), t = document.querySelector(`#printComments details.pcm[data-t="${m.dataset.t}"]`), r = t && t.getBoundingClientRect(); return { flash: !!t && t.classList.contains('xflash'), inView: !!r && r.top >= 0 && r.top < innerHeight }; });
    await fp.screenshot({ path: path.join(SHOTS, `${L}-c12-comment-linked.png`) });
    await click(fp.locator('#printComments details.pcm .pmsg').last()); await sleep(100);
    const toMark = await fp.evaluate(() => { const t = [...document.querySelectorAll('#printComments details.pcm')].pop(), m = document.querySelector(`mark.cm[data-t="${t.dataset.t}"]`), r = m && m.getBoundingClientRect(); return { flash: !!m && m.classList.contains('xflash'), inView: !!r && r.top >= 0 && r.top < innerHeight }; });
    await click(fp.locator('#printComments details.pcm > summary').first()); const folded = await fp.evaluate(() => !document.querySelector('#printComments details.pcm').open);
    const vis = () => fp.evaluate(() => [...document.querySelectorAll('#printComments details.pcm')].filter((t) => !t.hidden).length);
    await click(fp.locator('#printComments .pf[data-f="resolved"]')); const nRes = await vis();
    await click(fp.locator('#printComments .pf[data-f="open"]')); const nOpen = await vis();
    await fp.selectOption('#printComments .pwho', 'Ada Lovelace'); const nAda = await vis();
    await fp.selectOption('#printComments .pwho', ''); await click(fp.locator('#printComments .pf[data-f="all"]'));
    check(`${L}: C12 comments link both ways (comment -> passage, passage -> comment), threads fold, Open/Resolved and author filters work`, toThread.flash && toThread.inView && toMark.flash && toMark.inView && folded && nRes === 0 && nOpen === 2 && nAda === 1, JSON.stringify({ toThread, toMark, folded, nRes, nOpen, nAda }));
    // decisions + checklists: read-only, visibly
    const ro = await fp.evaluate(() => { const c = [...document.querySelectorAll('figure.decision button, figure.decision input, figure.checklist input')]; return { n: c.length, dis: c.every((x) => x.disabled && x.title === 'Read-only in export'), cur: c.every((x) => getComputedStyle(x).cursor !== 'pointer'), op: c.filter((x) => x.matches('button:not(.chosen)')).every((x) => +getComputedStyle(x).opacity < 1), state: (document.querySelector('figure.decision .dstate') || {}).textContent || '', after: getComputedStyle(document.querySelector('figure.decision .dstate'), '::after').content }; });
    const before = await fp.evaluate(() => [...document.querySelectorAll('figure.checklist input')].map((x) => x.checked).join());
    await fp.locator('figure.checklist input').first().click({ force: true }).catch(() => {});
    const after = await fp.evaluate(() => [...document.querySelectorAll('figure.checklist input')].map((x) => x.checked).join());
    check(`${L}: C13 decision and checklist controls are read-only: disabled, "Read-only in export" tooltip, no pointer, dimmed; the saved state shows; a click changes nothing`, ro.n > 0 && ro.dis && ro.cur && ro.op && /Not decided yet\.|You /.test(ro.state) && /read-only in export/.test(ro.after) && before === after, JSON.stringify({ ...ro, before, after }));
    await fp.locator('figure.decision').first().scrollIntoViewIfNeeded(); await fp.screenshot({ path: path.join(SHOTS, `${L}-c13-decision-readonly.png`) });
    await fp.screenshot({ path: path.join(SHOTS, `${L}-c9-file-offline.png`) }); await offCtx.close();
    // both off: no marks, no comments list
    await press(opener); await page.waitForSelector('.expp');
    await press('.expp .expsw[data-exp="comments"]'); await press('.expp .expsw[data-exp="highlights"]'); await sleep(150);
    const e2 = await htmlExport('both-off');
    check(`${L}: C10 HTML with both off: no highlight marks, no comments list`, !MARK('hlt').test(e2.markup) && !/id="printComments"/.test(e2.markup) && !/Seeded comment/.test(e2.markup), '');
    await page.reload(); await page.waitForSelector('mark.hlt'); await page.evaluate(STUB);
    await press(opener); await page.waitForSelector('.expp'); const c3 = await panel();
    check(`${L}: C11 after a reload HTML is still the chosen format`, c3.fmt === 'PDF:false,HTML:true' && /Export HTML$/.test(c3.text), c3.text);
    await press('.expp .expo[data-format="pdf"]'); await sleep(100); // back to PDF for the next run
    if (touch) await page.touchscreen.tap(Math.round(viewport.width / 2), viewport.height - 60); else await page.keyboard.press('Escape'); await sleep(200);
    const wide = await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
    check(`${L}: B13 report page: no sideways scroll`, wide);
    check(`${L}: no browser dialog ever opened, no page errors`, !errs.length, errs.join(' | '));
  } catch (e) {
    const pg = browser.contexts()[0] && browser.contexts()[0].pages()[0];
    if (pg) await pg.screenshot({ path: path.join(SHOTS, `${label}-FAIL.png`) }).catch(() => {});
    throw e;
  } finally { await browser.close(); h.stop(); }
}

const ALL = [['1440-light', { width: 1440, height: 900 }, 'light', false], ['2400-dark', { width: 2400, height: 1200 }, 'dark', false], ['390-touch', { width: 390, height: 844 }, 'light', true]];
for (const [label, vp, scheme, touch] of ALL.filter((v) => !process.env.ONLY || v[0].startsWith(process.env.ONLY))) {
  try { await run(label, vp, scheme, touch); } catch (e) { check(`${label}: run finished`, false, String(e.message).split('\n')[0]); }
}
console.log(results.join('\n'));
console.log(`shots: ${SHOTS}`);
process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
