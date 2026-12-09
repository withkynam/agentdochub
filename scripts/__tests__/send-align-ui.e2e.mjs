// Real-browser check: (1) the Send split in the hub bar lines up with the comments column below it: its left edge on
// the column's left edge, its right edge on the column's right edge, and it follows the column while the column is
// resized (drag of the column's grip, keyboard, window resize). (2) The filter chips (Open · Unread · Resolved · All,
// with two-digit counts; authorfilter removed the Updates chip) stay on ONE line at >= 300 px: no chip overlaps or is cut off.
// 1440 light, 2400 dark, 1180 light (narrow desktop), 390 touch (the column is a sheet: the split keeps its own size).
// Real mouse drags, clicks, taps and keys; page.evaluate only READS. Scratch hub, fake agent session.
//   PLAYWRIGHT=<path to playwright> node scripts/__tests__/send-align-ui.e2e.mjs [shotDir]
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
const SHOTS = process.argv[2] || path.join(os.tmpdir(), 'send-align-shots');
fs.mkdirSync(SHOTS, { recursive: true });
const { startHub } = await import('./hub-proc.mjs');
const results = [];
const check = (name, ok, extra = '') => { results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' - ' + String(extra).replace(/\n/g, ' ⏎ ') : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const FAKE = 'send-align-fake-agent'; // not a real session
const N = 12;
const md = (tail) => '# Align plan\n\n' + Array.from({ length: N }, (_, i) => `## Part ${i + 1}\n\nItem openw${i + 1}x and resw${i + 1}x are in part ${i + 1}.${tail}\n`).join('\n');

function store() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sendalign-'));
  const env = { ...process.env, REPORT_HUB_DIR: dir, REPORT_TZ: 'UTC', REPORT_NO_AUTOSTART: '1', REPORT_TEAM_SYNC: 'off', REPORT_TEAM_GH: 'off', REPORT_TEAM_AGENTS: 'off', REPORT_DELIVER_ALLOW: FAKE, REPORT_HUB_DELIVER_ONLY: 'none-tmp' };
  const cli = (...a) => execFileSync('node', [path.join(S, 'hub.mjs'), ...a], { env, encoding: 'utf8' });
  const f = path.join(dir, 'align.md'); fs.writeFileSync(f, md(''));
  const id = cli('add', f, '--author', FAKE).match(/^added (\S+)/m)[1];
  return { dir, env, id, cli, f };
}

async function run(label, viewport, scheme) {
  const L = label, phone = viewport.width < 900;
  const st = store();
  const { applyToFile: addComment } = await import(path.join(S, 'comments-store.mjs'));
  const cf = path.join(st.dir, 'reports', st.id, 'comments.json');
  // 12 open + 11 resolved comments, then an update that changes all 12 sections = 12 update notes: two-digit chips
  for (let i = 1; i <= N; i++) addComment(cf, { op: 'add', anchor: { quote: `openw${i}x` }, text: `Open question ${i}?`, author: 'you' });
  for (let i = 1; i < N; i++) addComment(cf, { op: 'add', anchor: { quote: `resw${i}x` }, text: `Done ${i}`, author: 'you' });
  for (const t of JSON.parse(fs.readFileSync(cf, 'utf8')).threads.slice(N)) addComment(cf, { op: 'resolve', threadId: t.id });
  fs.writeFileSync(st.f, md(' It changed.')); st.cli('update', st.id, st.f, '--agent-session', FAKE);
  const h = await startHub(S, st.env);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport, colorScheme: scheme, hasTouch: phone }); page.setDefaultTimeout(8000);
    const errs = []; page.on('pageerror', (e) => errs.push(e.message));
    page.on('dialog', (d) => { errs.push(`browser dialog: ${d.message()}`); d.dismiss().catch(() => {}); });
    const shot = (n) => page.screenshot({ path: path.join(SHOTS, `${L}-${n}.png`) });
    await page.goto(`${h.base}#${st.id}`);
    await page.waitForSelector('#sendWrap:not([hidden]) #sendAll:not([hidden])');
    const fr = page.frame({ url: new RegExp(`/r/${st.id}/`) }); await fr.waitForSelector('#threads .th');
    // the update notes have landed once All counts the 23 comments plus the 12 notes
    await fr.waitForFunction(() => { const b = document.querySelector('#cfilter .chip[data-f="all"] b'); return b && +b.textContent >= 35; });
    await sleep(700);

    // the split's edges and the column's edges, both in the hub window's coordinates (read only)
    const geo = async () => {
      // "the column" = the comment cards' box (#threads): what the eye lines the split up with
      const col = await fr.evaluate(() => { const m = document.querySelector('#threads').getBoundingClientRect(); const cards = [...document.querySelectorAll('#threads .th')].map((t) => t.getBoundingClientRect()).filter((r) => r.width); return { l: m.left, r: m.right, w: m.width, cardL: cards.length ? Math.min(...cards.map((c) => c.left)) : null, cardR: cards.length ? Math.max(...cards.map((c) => c.right)) : null }; });
      return page.evaluate((c) => { const f = [...document.querySelectorAll('iframe.rf')].find((x) => !x.hidden).getBoundingClientRect(), w = document.querySelector('#sendWrap'), r = w.getBoundingClientRect(), bar = document.querySelector('#bar'), b = document.querySelector('#sendBtn').getBoundingClientRect(), a = document.querySelector('#sendAll').getBoundingClientRect(), lbl = document.querySelector('#sendBtn .lbl'); return { col: w.classList.contains('col'), dl: +(r.left - (f.left + c.l)).toFixed(2), dr: +(r.right - (f.left + c.r)).toFixed(2), cardL: c.cardL == null ? 0 : +(r.left - (f.left + c.cardL)).toFixed(2), cardR: c.cardR == null ? 0 : +(r.right - (f.left + c.cardR)).toFixed(2), titleW: Math.round(document.querySelector('#title').getBoundingClientRect().width), w: Math.round(r.width), colW: Math.round(c.w), fills: Math.abs(b.left - r.left) < 1 && Math.abs(a.right - r.right) < 1, lblCut: lbl.scrollWidth > lbl.clientWidth + 1, over: bar.scrollWidth > bar.clientWidth + 1 || document.documentElement.scrollWidth > innerWidth + 1, inBar: r.right <= bar.getBoundingClientRect().right + 0.5 }; }, col);
    };
    const aligned = (g) => g.col && Math.abs(g.dl) <= 1 && Math.abs(g.dr) <= 1 && Math.abs(g.cardR) <= 1 && g.cardL >= -1 && g.cardL <= 12 /* the active card pops out 10px to the left */ && g.fills && !g.over && g.inBar && !g.lblCut;
    // a column wider than the room left in the bar: the right edge stays on the column, the split is as wide as fits
    const capped = (g) => g.col && Math.abs(g.dr) <= 1 && g.dl > 1 && g.fills && !g.over && g.inBar && !g.lblCut && g.w >= 200;
    // the chip row: every chip fully shown, inside the column, none overlapping another (read only)
    const chips = () => fr.evaluate(() => { const row = document.querySelector('#cfilter'), m = document.querySelector('#margin').getBoundingClientRect(), rr = row.getBoundingClientRect(); const cs = [...row.querySelectorAll('.chip')].filter((c) => !c.hidden && c.offsetWidth); const rs = cs.map((c) => c.getBoundingClientRect()); let overlap = 0, out = 0, cut = 0; rs.forEach((a, i) => { if (a.left < rr.left - 0.5 || a.right > rr.right + 0.5 || a.left < m.left - 0.5 || a.right > m.right + 0.5) out++; if (cs[i].scrollWidth > cs[i].clientWidth + 1) cut++; rs.forEach((b, j) => { if (j > i && a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5) overlap++; }); }); const hit = cs.filter((c, i) => { const e = document.elementFromPoint(rs[i].left + rs[i].width / 2, rs[i].top + rs[i].height / 2); return e && (e === c || c.contains(e)); }).length; return { n: cs.length, text: cs.map((c) => c.textContent.trim()).join(' | '), lines: new Set(rs.map((r) => Math.round(r.top))).size, overlap, out, cut, hit, rowW: Math.round(rr.width), colW: Math.round(m.width) }; });
    const chipsOk = (c) => c.n === 4 && !c.overlap && !c.out && !c.cut && c.hit === 4 && (c.colW < 300 || c.lines === 1);

    if (phone) {
      // ---- phone: the column is a bottom sheet, so the split keeps its own size ----
      const g = await page.evaluate(() => { const w = document.querySelector('#sendWrap'), bar = document.querySelector('#bar'); return { col: w.classList.contains('col'), style: w.getAttribute('style') || '', w: Math.round(w.getBoundingClientRect().width), over: bar.scrollWidth > bar.clientWidth + 1 || document.documentElement.scrollWidth > innerWidth + 1 }; });
      check(`${L}: phone: the split keeps its own small size (the column is a sheet), the bar fits`, !g.col && !/width/.test(g.style) && g.w < 130 && !g.over, JSON.stringify(g));
      await shot('bar');
      await fr.tap('#cfab'); await fr.waitForSelector('aside.margin.open'); await sleep(450);
      const c = await chips();
      check(`${L}: phone: the 4 chips (two-digit counts) fit one line inside the sheet: none cut off, none overlapping, all tappable`, chipsOk(c), JSON.stringify(c));
      await shot('sheet-chips');
      await fr.tap('#cfilter .chip[data-f="resolved"]'); await sleep(300);
      const on = await fr.evaluate(() => document.querySelector('#cfilter .chip.on').dataset.f);
      check(`${L}: phone: a tap on "Resolved" selects it`, on === 'resolved', on);
    } else {
      // ---- 1. default column width ----
      const g0 = await geo(), c0 = await chips();
      check(`${L}: the Send split sits exactly over the comments column: left edge on left edge, right on right, filling it`, aligned(g0) && Math.abs(g0.w - g0.colW) <= 1, JSON.stringify(g0));
      check(`${L}: chips "${c0.text}" at the default width (${c0.colW}px): no overlap, none cut off, all clickable`, chipsOk(c0) && /Open \d\d \| Unread \d+ \| Resolved 11 \| All \d\d$/.test(c0.text), JSON.stringify(c0));
      await shot('default');

      // ---- 2. drag the column's grip to several widths: the split follows, the chips re-wrap ----
      const grip = fr.locator('#cgrip');
      const dragBy = async (dx) => { const b = await grip.boundingBox(); const x = b.x + b.width / 2, y = b.y + Math.min(200, b.height / 2); await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + dx / 2, y, { steps: 4 }); const mid = await geo(); await page.mouse.move(x + dx, y, { steps: 4 }); await page.mouse.up(); await sleep(450); return mid; };
      const seen = [];
      for (const [name, dx] of [['wider', -90], ['much wider', -170], ['narrower', 120], ['narrowest', 900]]) {
        const mid = await dragBy(dx), g = await geo(), c = await chips(); seen.push(g.colW);
        if (capped(g)) check(`${L}: column dragged ${name} (${g.colW}px) is wider than the room in the bar: right edges still match, the split is as wide as fits (${g.w}px), nothing overflows`, viewport.width <= 1440, JSON.stringify(g));
        else check(`${L}: column dragged ${name} (${g.colW}px): the split has the same left and right edge and width`, aligned(g) && Math.abs(g.w - g.colW) <= 1, JSON.stringify(g));
        check(`${L}: column ${g.colW}px: chips on ${c.lines} line${c.lines === 1 ? '' : 's'}, no overlap, none cut off, all clickable`, chipsOk(c), JSON.stringify(c));
        if (name === 'wider') check(`${L}: the split follows DURING the drag too (mid-drag edges within 2px)`, mid.col && Math.abs(mid.dl) <= 2 && Math.abs(mid.dr) <= 2, JSON.stringify(mid));
        if (name === 'much wider') await shot('wide');
        if (name === 'narrowest') await shot('narrowest');
      }
      check(`${L}: the drags really changed the column (widths seen: ${seen.join(', ')})`, new Set(seen).size >= 3 && Math.min(...seen) <= 301 && Math.max(...seen) >= 380, seen.join());
      await fr.click('#cfilter .chip[data-f="resolved"]'); await sleep(300);
      const on = await fr.evaluate(() => document.querySelector('#cfilter .chip.on').dataset.f);
      check(`${L}: at the narrowest column a click on "Resolved" selects it (not covered by a neighbour)`, on === 'resolved', on);
      await fr.click('#cfilter .chip[data-f="open"]'); await sleep(200);

      // ---- 3. keyboard resize + reset on the grip ----
      await grip.focus(); for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowLeft'); await sleep(450);
      const gk = await geo(), ck = await chips();
      check(`${L}: ArrowLeft on the grip widens the column (${gk.colW}px) and the split follows; chips clean`, aligned(gk) && gk.colW > Math.min(...seen) + 30 && chipsOk(ck), JSON.stringify({ gk, ck }));
      await page.keyboard.press('Enter'); await sleep(450);
      const gr = await geo();
      check(`${L}: Enter resets the column (${gr.colW}px) and the split follows`, aligned(gr) && Math.abs(gr.colW - g0.colW) <= 1, JSON.stringify(gr));

      // ---- 4. the window is resized ----
      await page.setViewportSize({ width: viewport.width - 140, height: viewport.height }); await sleep(600);
      const gv = await geo(), cv = await chips();
      const sheetNow = await fr.evaluate(() => getComputedStyle(document.querySelector('#margin')).position === 'fixed');
      check(`${L}: window 140px narrower: ${sheetNow ? 'the column became a sheet, the split is back to its own size' : 'the split is still on the column\'s edges'}; chips clean`, (sheetNow ? !gv.col && !gv.over : aligned(gv)) && (sheetNow || chipsOk(cv)), JSON.stringify(gv));
      await page.setViewportSize(viewport); await sleep(600);
      check(`${L}: window back: aligned again`, aligned(await geo()));

      // ---- 5. the panel still opens under the split; focus mode gives the split its own size back ----
      await page.click('#sendBtn'); await page.waitForSelector('.sendp .spi');
      const pn = await page.evaluate(() => { const p = document.querySelector('.sendp').getBoundingClientRect(), w = document.querySelector('#sendWrap').getBoundingClientRect(); return { below: p.top >= w.bottom, fits: p.left >= 0 && p.right <= innerWidth + 0.5, rightDiff: Math.round(p.right - w.right) }; });
      check(`${L}: the review panel opens under the aligned split, on screen`, pn.below && pn.fits && Math.abs(pn.rightDiff) <= 8, JSON.stringify(pn));
      await sleep(400); await shot('panel'); // after the open fade
      await page.keyboard.press('Escape'); await sleep(200);
      await page.click('#focusBtn'); await sleep(700);
      const gf = await page.evaluate(() => { const w = document.querySelector('#sendWrap'); return { col: w.classList.contains('col'), w: Math.round(w.getBoundingClientRect().width), style: w.getAttribute('style') || '' }; });
      check(`${L}: focus mode (no comments column): the split is back to its own size`, !gf.col && !/width/.test(gf.style) && gf.w < 300, JSON.stringify(gf));
      await page.click('#focusBtn'); await sleep(700);
      check(`${L}: focus mode off: aligned again`, aligned(await geo()));
    }
    check(`${L}: no sideways scroll`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    check(`${L}: no browser dialog ever opened, no page errors`, !errs.length, errs.join(' | '));
  } catch (e) {
    for (const [i, pg] of (browser.contexts().flatMap((c) => c.pages())).entries()) await pg.screenshot({ path: path.join(SHOTS, `${label}-FAIL-${i}.png`) }).catch(() => {});
    throw e;
  } finally { await browser.close(); h.stop(); }
}

const only = process.env.ONLY;
for (const [label, vp, scheme] of [['1440-light', { width: 1440, height: 900 }, 'light'], ['2400-dark', { width: 2400, height: 1300 }, 'dark'], ['1700-light', { width: 1700, height: 900 }, 'light'], ['390-touch', { width: 390, height: 844 }, 'light']]) {
  if (only && !label.startsWith(only)) continue;
  try { await run(label, vp, scheme); } catch (e) { check(`${label}: run finished`, false, String(e.message).split('\n')[0]); }
}
console.log(results.join('\n'));
console.log(`shots: ${SHOTS}`);
process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
