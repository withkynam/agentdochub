// Real-browser check: the WHOLE comments column is resizable from its left edge, and an expanded thread fits the
// column exactly (no sideways scrollbar, wrapped text). Not part of `node --test`.
//   PLAYWRIGHT=<path to playwright> node scripts/__tests__/column-ui.e2e.mjs [shotDir]      (ONLY=1440|2400|390 to run one)
// Real mouse drags, double-clicks, keys and taps; page.evaluate only READS (rects, scroll widths, classes).
// Temp store + scratch hub on a free port. Isolation: HOME is a temp dir and PATH has no `claude`, so no real session
// is ever found or tagged. Each check is tagged C<n> = the row in ledgers/column.md.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import './tmp-clean.mjs';

const require = createRequire(import.meta.url);
let chromium; try { ({ chromium } = require(process.env.PLAYWRIGHT || 'playwright')); } catch { console.error('Playwright not found: set PLAYWRIGHT=<path to the playwright package>'); process.exit(2); }
const here = path.dirname(fileURLToPath(import.meta.url)), S = path.join(here, '..');
const SHOTS = process.argv[2] || path.join(os.tmpdir(), 'column-shots');
fs.mkdirSync(SHOTS, { recursive: true });
const { startHub } = await import('./hub-proc.mjs');
const results = [];
const check = (name, ok, extra = '') => { results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' - ' + extra : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const FAKE = 'fake-column-lane (no such session)';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'column-ui-'));
const bin = path.join(tmp, 'bin'); fs.mkdirSync(bin); fs.mkdirSync(path.join(tmp, 'home'));
fs.symlinkSync(process.execPath, path.join(bin, 'node'));
const env = { HOME: path.join(tmp, 'home'), PATH: `${bin}:/usr/bin:/bin`, REPORT_TZ: 'UTC', REPORT_NO_AUTOSTART: '1', REPORT_TEAM_SYNC: 'off', REPORT_TEAM_GH: 'off', REPORT_TEAM_AGENTS: 'off', REPORT_DELIVER_ALLOW: FAKE };

const dir = path.join(tmp, 'store'), src = path.join(tmp, 'src'); fs.mkdirSync(src);
const LONGURL = 'https://example.test/' + 'averyveryverylongpathsegmentwithoutanybreak'.repeat(6);
const md = (title) => `# ${title}\n\n\`\`\`tldr\nUpdated 10:00 UTC. Drag the left edge of the comments column.\n\`\`\`\n\n## Plan\n\nChange notes appear on the section that changed, and each note can be replied to like any other comment in the column.\n\nThe second paragraph is long enough to wrap over several lines, so a wider comments column visibly changes where its lines break when the report column gets narrower.\n\n## More\n\n${Array.from({ length: 24 }, (_, i) => `Filler ${i} keeps the page long enough to scroll.`).join('\n\n')}\n`;
const e = { ...process.env, ...env, REPORT_HUB_DIR: dir };
const addRep = (name, title) => { fs.writeFileSync(path.join(src, name), md(title)); const r = spawnSync('node', [path.join(S, 'hub.mjs'), 'add', path.join(src, name), '--author', FAKE], { env: e, encoding: 'utf8' }); const m = (r.stdout || '').match(/^added (\S+)/m); if (!m) { console.error('add failed', r.stdout, r.stderr); process.exit(1); } return m[1]; };
const id = addRep('report.md', 'Column main'), id2 = addRep('other.md', 'Column other');
const { applyToFile } = await import(path.join(S, 'comments-store.mjs'));
const cj = path.join(dir, 'reports', id, 'comments.json');
applyToFile(cj, { op: 'add', anchor: { quote: 'Change notes appear on the section that changed' }, text: 'Nice. We already know this needs to be orange with the right avatar instead of purple, and it needs to be an actual comment we can reply to normally with the other features of a comment as well, just tagged as an Update.', author: 'you' });
const tid = JSON.parse(fs.readFileSync(cj, 'utf8')).threads[0].id;
applyToFile(cj, { op: 'reply', threadId: tid, text: `Yes, both are in progress. See ${LONGURL} for the long link that must wrap inside the panel and never push it wider than the column.`, author: 'claude' });
applyToFile(cj, { op: 'reply', threadId: tid, text: 'A third message so the thread has a real conversation in it, long enough to wrap over two or three lines in a narrow column.', author: 'you' });

const VIEWS = [
  { tag: '1440', viewport: { width: 1440, height: 900 }, scheme: 'light', phone: false },
  { tag: '2400', viewport: { width: 2400, height: 1350 }, scheme: 'dark', phone: false },
  { tag: '390', viewport: { width: 390, height: 844 }, scheme: 'light', phone: true },
].filter((v) => !process.env.ONLY || v.tag === process.env.ONLY);

const browser = await chromium.launch();
const h = await startHub(S, { ...process.env, ...env, REPORT_HUB_DIR: dir });
try {
  for (const v of VIEWS) {
    const ctx = await browser.newContext({ viewport: v.viewport, colorScheme: v.scheme, hasTouch: v.phone, isMobile: v.phone, deviceScaleFactor: v.phone ? 2 : 1 });
    const page = await ctx.newPage(); page.setDefaultTimeout(6000);
    const errs = [], dialogs = []; page.on('pageerror', (x) => errs.push(x.message)); page.on('dialog', (d) => { dialogs.push(d.message()); d.dismiss().catch(() => {}); });
    const T = (n) => `${v.tag} ${n}`, shot = (n) => page.screenshot({ path: path.join(SHOTS, `${v.tag}-${n}.png`) });
    const tap = (l) => (v.phone ? l.tap() : l.click());
    let F = null;
    const frame = async (rid) => { for (let i = 0; i < 40; i++) { F = page.frames().find((x) => x.url().includes(`/r/${rid}/`)); if (F && (await F.locator('#threads .th').count().catch(() => 0))) return F; await sleep(150); } return F; };
    const open = async (rid) => { await page.goto(`${h.base}#${rid}`); await sleep(1500); await frame(rid); await sleep(500); };
    const L = (s) => F.locator(s);
    // reads only: the geometry of the layout inside the report frame (frame coordinates)
    const geo = () => F.evaluate(() => {
      const q = (s) => document.querySelector(s), r = (el) => { if (!el) return null; const b = el.getBoundingClientRect(); return { l: b.left, r: b.right, t: b.top, w: b.width, h: b.height }; };
      const de = document.documentElement, tb = q('#tpanel .tp-body'), mk = q('mark.cm'), th = q('#threads .th');
      return { iw: innerWidth, sw: de.scrollWidth, cw: de.clientWidth, aside: r(q('#margin')), doc: r(q('#doc')), panel: r(q('#tpanel:not([hidden])')), grip: r(q('#cgrip')),
        gripShown: q('#cgrip') ? getComputedStyle(q('#cgrip')).display !== 'none' : false, pill: q('#cgrip i') ? +getComputedStyle(q('#cgrip i')).opacity : -1,
        tbSw: tb ? tb.scrollWidth : 0, tbCw: tb ? tb.clientWidth : 0, mode: de.className, mark: r(mk), card: r(th), saved: localStorage.getItem('cmw'), panelSaved: localStorage.getItem('tpw'),
        para: r([...document.querySelectorAll('#doc p')].find((p) => p.textContent.startsWith('The second paragraph'))),
        over: [...document.querySelectorAll('#tpanel *')].filter((x) => x.getBoundingClientRect().width && x.getBoundingClientRect().right > q('#tpanel').getBoundingClientRect().right + 1).map((x) => x.className || x.tagName).slice(0, 5) };
    });
    // frame coordinates -> page coordinates (the report is an iframe in the hub)
    const off = async () => { if (F === page.mainFrame()) return { x: 0, y: 0 }; const fe = await F.frameElement(); const b = await fe.boundingBox(); return b || { x: 0, y: 0 }; };
    const gripPoint = async () => { const g = await geo(), o = await off(); return { x: o.x + g.grip.l + g.grip.w / 2, y: o.y + Math.min(v.viewport.height - o.y - 80, 420), g, o }; };
    const dragGripTo = async (frameX) => { const p = await gripPoint(); await page.mouse.move(p.x, p.y); await sleep(120); await page.mouse.down(); const tx = p.o.x + frameX; for (let i = 1; i <= 8; i++) { await page.mouse.move(p.x + ((tx - p.x) * i) / 8, p.y + i); await sleep(25); } return { p, tx }; };
    const noSideScroll = (g) => g.sw <= g.cw + 1;
    const step = async (n, fn) => { try { await fn(); } catch (x) { check(T(`${n} (threw)`), false, String(x.message).split('\n')[0].slice(0, 160)); await shot(`${n}-threw`).catch(() => {}); await page.mouse.up().catch(() => {}); await page.keyboard.press('Escape').catch(() => {}); } };
    const expand = async () => { const th = L('#threads .th:visible:not(.collapsed)').first(); await th.scrollIntoViewIfNeeded(); if (!v.phone) await th.hover(); await tap(th.locator('.xpb')); await sleep(700); };
    const panelFits = async (label) => {
      const g = await geo();
      check(T(`${label} panel is inside the column`), !!g.panel && g.panel.l >= g.aside.l - 1 && g.panel.r <= g.aside.r + 1, JSON.stringify({ p: g.panel, a: g.aside }));
      check(T(`${label} panel is inside the window`), !!g.panel && g.panel.r <= g.iw + 1 && g.panel.l >= -1, JSON.stringify({ p: g.panel, iw: g.iw }));
      check(T(`${label} no sideways scrollbar (page, thread)`), noSideScroll(g) && g.tbSw <= g.tbCw + 1, JSON.stringify({ sw: g.sw, cw: g.cw, tbSw: g.tbSw, tbCw: g.tbCw }));
      check(T(`${label} nothing in the panel sticks out (text wraps)`), g.over.length === 0, g.over.join(','));
      return g;
    };

    await open(id);
    if (!F) { check(T('C0 report opens'), false); await ctx.close(); continue; }

    if (!v.phone) {
      let def = 0;
      await step('C1', async () => { // the grip is on the column's left edge, shown on hover
        await page.mouse.move(40, v.viewport.height - 40); await sleep(250);
        let g = await geo(); def = Math.round(g.aside.w);
        check(T('C1 grip sits on the column left edge'), g.gripShown && g.grip.r <= g.aside.l + 1 && g.grip.l >= g.doc.r - 1 && g.grip.h > 200, JSON.stringify({ grip: g.grip, a: g.aside.l, d: g.doc.r }));
        check(T('C1 handle hidden until hover'), g.pill === 0, String(g.pill));
        const p = await gripPoint(); await page.mouse.move(p.x, p.y); await sleep(350); g = await geo();
        check(T('C1 handle visible on hover'), g.pill > 0.9, String(g.pill) + ' ' + (await F.evaluate(([x, y]) => { const e = document.elementFromPoint(x, y); return e ? e.tagName + '#' + e.id + '.' + e.className : 'none'; }, [p.x - p.o.x, p.y - p.o.y])));
        check(T('C1 resize cursor'), (await L('#cgrip').evaluate((x) => getComputedStyle(x).cursor)) === 'col-resize');
        await shot('c1-hover');
      });
      await step('C2', async () => { // drag left: the column grows, its edge follows the pointer, the report reflows
        const b = await geo(); const target = b.aside.l - 180;
        const { p } = await dragGripTo(target); await sleep(150); const mid = await geo();
        check(T('C2 edge follows the pointer while dragging'), Math.abs(mid.aside.l + (p.g.grip.l + p.g.grip.w / 2 - p.g.aside.l) - target) <= 3, JSON.stringify({ l: mid.aside.l, target }));
        await shot('c2-dragging'); await page.mouse.up(); await sleep(400);
        const g = await geo();
        check(T('C2 column is wider'), g.aside.w > b.aside.w + 100, `${b.aside.w} -> ${g.aside.w}`);
        check(T('C2 report column reflows (no overlap, no sideways scroll)'), g.doc.r <= g.aside.l + 1 && noSideScroll(g) && g.doc.w >= 359 && (g.doc.w < b.doc.w - 1 || g.doc.l < b.doc.l - 1), JSON.stringify({ doc: g.doc, was: b.doc }));
        check(T('C2 the card still sits at its anchor'), Math.abs(g.card.t - g.mark.t) < 40 && g.card.l >= g.aside.l - 12 && g.card.r <= g.aside.r + 1, JSON.stringify({ c: g.card, m: g.mark }));
        check(T('C2 width saved for this person'), +g.saved === Math.round(g.aside.w), `${g.saved} vs ${g.aside.w}`);
        await shot('c2-wide');
      });
      await step('C3', async () => { // limits: 300 px .. 55% of the window, the report keeps 360 px
        await dragGripTo(-400); await page.mouse.up(); await sleep(350); let g = await geo();
        check(T('C3 wide column: no "See more" left on a comment that now fits'), (await L('#threads .seemore').count()) === (await F.evaluate(() => [...document.querySelectorAll('#threads .msg .tx')].filter((x) => { const lh = parseFloat(getComputedStyle(x).lineHeight) || 20; return x.scrollHeight > lh * 6 + 4; }).length)));
        check(T('C3 widest: at most 55% of the window'), g.aside.w <= g.iw * 0.55 + 1 && g.aside.w > 300 && g.doc.w >= 359 && noSideScroll(g), JSON.stringify({ w: g.aside.w, iw: g.iw, doc: g.doc.w }));
        await shot('c3-max');
        await dragGripTo(g.iw + 300); await page.mouse.up(); await sleep(350); g = await geo();
        check(T('C3 narrowest: 300 px'), Math.round(g.aside.w) === 300 && noSideScroll(g), String(g.aside.w));
        await shot('c3-min');
      });
      let kept = 0;
      await step('C4', async () => { // remembered: reload, and another report, show the same width
        const b = await geo(); await dragGripTo(b.aside.l - 140); await page.mouse.up(); await sleep(350);
        kept = Math.round((await geo()).aside.w);
        await page.reload(); await sleep(1500); await frame(id); await sleep(500);
        check(T('C4 same width after reload'), Math.abs((await geo()).aside.w - kept) <= 1, `${kept} vs ${(await geo()).aside.w}`);
        await open(id2); const g2 = await F.evaluate(() => document.querySelector('#margin').getBoundingClientRect().width);
        check(T('C4 same width on another report'), Math.abs(g2 - kept) <= 1, `${kept} vs ${g2}`);
        await open(id);
      });
      await step('C5', async () => { // keyboard: arrows resize, Enter resets
        await L('#cgrip').focus(); const b = await geo();
        await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowLeft'); await sleep(200);
        check(T('C5 ArrowLeft widens by 16 px a press'), Math.abs((await geo()).aside.w - b.aside.w - 32) <= 1, `${b.aside.w} -> ${(await geo()).aside.w}`);
        await page.keyboard.press('ArrowRight'); await sleep(200);
        check(T('C5 ArrowRight narrows'), Math.abs((await geo()).aside.w - b.aside.w - 16) <= 1);
      });
      await step('C6', async () => { // BUG: the expanded thread fits the column, with the sidebar pinned AND auto-hidden
        for (const round of ['a', 'b']) {
          await expand(); check(T(`C6${round} thread panel open`), await L('.tp-card').isVisible());
          const g = await panelFits(`C6${round} (${/ol-pin/.test((await geo()).mode) ? 'outline pinned' : /ol-hover/.test((await geo()).mode) ? 'outline on hover' : 'plain'})`);
          check(T(`C6${round} the long link wraps inside the panel`), await L('#tpanel .msg .tx').filter({ hasText: 'averyvery' }).evaluate((x) => x.getBoundingClientRect().height > 60 && x.scrollWidth <= x.clientWidth + 1));
          check(T(`C6${round} panel is at least as wide as the column was`), g.aside.w >= kept - 1 && g.aside.w >= 300, `${g.aside.w} vs ${kept}`);
          await shot(`c6${round}-panel`);
          if (round === 'a') { // drag the same grip with the panel open, then Back: the column returns to ITS width
            const b = await geo(); await dragGripTo(b.aside.l - 120); await page.mouse.up(); await sleep(350);
            const w = await panelFits('C6a after dragging the panel');
            check(T('C6a the grip resizes the open panel'), w.aside.w > b.aside.w + 60, `${b.aside.w} -> ${w.aside.w}`);
            await shot('c6a-panel-wide');
          }
          await L('#tpanel .tp-back').click(); await sleep(600);
          const back = await geo();
          check(T(`C6${round} Back: the column has its own width again`), !back.panel && Math.abs(back.aside.w - (+back.saved || 0)) <= 1 && noSideScroll(back), JSON.stringify({ w: back.aside.w, saved: back.saved }));
          if (round === 'a') { // flip the hub sidebar mode with its real button, so the other outline layout is covered too
            const was = (await geo()).mode; const btn = page.locator('#pinBtn:visible, #showSide:visible').first();
            await btn.click(); await sleep(900);
            if (!/ol-(pin|hover)/.test((await geo()).mode) || (await geo()).mode === was) { await page.locator('#pinBtn:visible, #showSide:visible').first().click().catch(() => {}); await sleep(900); }
            check(T('C6 the other outline layout is on'), (await geo()).mode !== was, `${was} -> ${(await geo()).mode}`);
            check(T('C6 column keeps its width in the other layout'), noSideScroll(await geo()) && (await geo()).aside.w >= 300);
          }
        }
      });
      await step('C7', async () => { // double-click resets, for the panel and for the column
        const p = await gripPoint(); await page.mouse.dblclick(p.x, p.y); await sleep(500);
        const g = await geo();
        check(T('C7 double-click resets the column'), g.saved === null && g.aside.w >= 299 && g.aside.w <= 321 && noSideScroll(g), JSON.stringify({ w: g.aside.w, saved: g.saved }));
        check(T('C7 cards placed after the reset'), g.card.l >= g.aside.l - 12 && g.card.r <= g.aside.r + 1 && Math.abs(g.card.t - g.mark.t) < 40, JSON.stringify({ c: g.card, a: g.aside }));
        await shot('c7-reset');
        await expand(); let x = await geo(); check(T('C7 panel kept its own remembered width'), x.panelSaved !== null && Math.abs(x.aside.w - +x.panelSaved) <= 1, JSON.stringify({ w: x.aside.w, s: x.panelSaved }));
        const q = await gripPoint(); await page.mouse.dblclick(q.x, q.y); await sleep(500); x = await panelFits('C7 after the panel reset');
        check(T('C7 double-click resets the panel (default 480 or the widest that fits)'), x.panelSaved === null && x.aside.w >= 300 && x.aside.w <= 481, String(x.aside.w));
        await page.keyboard.press('Escape'); await sleep(600);
        check(T('C7 Esc closes the panel'), !(await geo()).panel);
      });
      await step('C8', async () => { // the report page on its own (no hub), three-column and two-column layouts
        await page.goto(`${h.base}r/${id}/`); await sleep(1500); F = page.mainFrame(); await L('#threads .th').first().waitFor();
        for (const w of [v.viewport.width, 1240]) {
          await page.setViewportSize({ width: w, height: v.viewport.height }); await sleep(500);
          const b = await geo(); await dragGripTo(b.aside.l - 100); await sleep(100); const mid = await geo(); await page.mouse.up(); await sleep(350); const g = await geo();
          check(T(`C8 own page at ${w}: drag widens, edge under the pointer, no sideways scroll`), g.aside.w > b.aside.w + 60 && Math.abs(mid.aside.l - (b.aside.l - 100) - (b.aside.l - (b.grip.l + b.grip.w / 2))) <= 3 && noSideScroll(g) && g.doc.r <= g.aside.l + 1, JSON.stringify({ was: b.aside, now: g.aside, sw: g.sw, cw: g.cw }));
          await expand(); await panelFits(`C8 own page at ${w}`); await shot(`c8-own-${w}`);
          await L('#tpanel .tp-back').click(); await sleep(500);
          const p = await gripPoint(); await page.mouse.dblclick(p.x, p.y); await sleep(400);
        }
        await page.setViewportSize(v.viewport);
      });
    } else {
      await step('C9', async () => { // phone: the column is a sheet, there is no grip; the expanded thread fills the screen
        let g = await geo();
        check(T('C9 no grip on a phone'), !g.gripShown);
        check(T('C9 no sideways scroll on the report'), noSideScroll(g), `${g.sw} > ${g.cw}`);
        await tap(L('#cfab:visible, #cmtBtn:visible').first()); await sleep(700); await shot('c9-sheet');
        await expand(); check(T('C9 thread opens full screen'), await L('.tp-card').isVisible());
        g = await geo();
        check(T('C9 panel fills the phone screen exactly'), !!g.panel && Math.abs(g.panel.l) <= 1 && Math.abs(g.panel.r - g.iw) <= 1, JSON.stringify(g.panel));
        check(T('C9 no sideways scrollbar (page, thread)'), noSideScroll(g) && g.tbSw <= g.tbCw + 1, JSON.stringify({ sw: g.sw, cw: g.cw, tbSw: g.tbSw, tbCw: g.tbCw }));
        check(T('C9 nothing sticks out (text wraps)'), g.over.length === 0, g.over.join(','));
        await shot('c9-panel');
        await tap(L('#tpanel .tp-back')); await sleep(600);
        check(T('C9 Back closes the panel'), !(await geo()).panel);
      });
    }
    check(T('C10 no browser pop-ups'), dialogs.length === 0, dialogs.join(' | '));
    check(T('C10 no page errors'), errs.length === 0, errs.slice(0, 3).join(' | '));
    await ctx.close();
  }
} finally { h.stop(); await browser.close(); }

console.log(results.join('\n'));
const fails = results.filter((x) => x.startsWith('FAIL'));
console.log(`\n${results.length - fails.length}/${results.length} passed`);
process.exit(fails.length ? 1 : 0);
