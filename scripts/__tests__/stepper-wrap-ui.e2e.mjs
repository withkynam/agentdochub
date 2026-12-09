// Real-browser check of the stepper rule (user, 09-12-26): the ↑ / ↓ buttons never grey out at the first or last item,
// they wrap around (↓ on the last -> first, ↑ on the first -> last), and the keys wrap too. Every stepper:
// comments (buttons + j / k), the Highlights and Decisions list views (buttons + ↑ / ↓ keys), the hub Inbox.
// Not part of `node --test`: needs Playwright.
//   PLAYWRIGHT=<path to the playwright package> node scripts/__tests__/stepper-wrap-ui.e2e.mjs [shotDir]
// Scratch store + hub on a free port (hub-proc startHub); a fake session name only; 1440 light, 2400 dark, 390 touch.
// Real clicks, taps and keys; page.evaluate only READS.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import './tmp-clean.mjs'; // removes this run's temp dirs on exit
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
let chromium; try { ({ chromium } = require(process.env.PLAYWRIGHT || 'playwright')); } catch { console.error('Playwright not found: set PLAYWRIGHT=<path to the playwright package>'); process.exit(2); }
const here = path.dirname(fileURLToPath(import.meta.url)), S = path.join(here, '..');
const SHOTS = process.argv[2] || path.join(os.tmpdir(), 'stepper-wrap-shots');
fs.mkdirSync(SHOTS, { recursive: true });
const { startHub } = await import('./hub-proc.mjs');
const results = [];
const check = (name, ok, extra = '') => { results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' - ' + extra : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const FAKE = 'stepper-fake-agent'; // not a real session: nothing is ever delivered
const fill = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => `Filler paragraph ${a + i} keeps the page long enough to scroll.`).join('\n\n');
const dec = (q) => `\`\`\`decision\n${JSON.stringify({ question: q, options: ['Yes', 'Wait'], recommended: 'Yes', why: 'The canary is clean.' })}\n\`\`\``;
const MD = `# Stepper plan\n\n## Summary\n\nThe build takes ten minutes on every push. The cache can go stale after a deploy.\n\n${fill(1, 8)}\n\n## First choice\n\n${dec('Ship the new cart on Monday?')}\n\n${fill(9, 16)}\n\n## Second choice\n\n${dec('Keep the old checkout for a week?')}\n\n${fill(17, 24)}\n\n## Third choice\n\n${dec('Turn on the new search for everyone?')}\n\n${fill(25, 30)}\n`;

function store() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stepper-'));
  const env = { ...process.env, REPORT_HUB_DIR: dir, REPORT_TZ: 'UTC', REPORT_NO_AUTOSTART: '1', REPORT_TEAM_SYNC: 'off', REPORT_TEAM_GH: 'off', REPORT_TEAM_AGENTS: 'off', REPORT_DELIVER_ALLOW: FAKE, REPORT_HUB_DELIVER_ONLY: 'none-tmp' };
  const md = path.join(dir, 'stepper.md'); fs.writeFileSync(md, MD);
  const id = execFileSync('node', [path.join(S, 'hub.mjs'), 'add', md, '--author', FAKE], { env, encoding: 'utf8' }).match(/^added (\S+)/m)[1];
  return { dir, env, id };
}

async function run(label, viewport, scheme) {
  const L = label, phone = viewport.width < 900;
  const st = store();
  const { applyToFile: addComment } = await import(path.join(S, 'comments-store.mjs'));
  const { applyToFile: addHl } = await import(path.join(S, 'highlights-store.mjs'));
  const rdir = path.join(st.dir, 'reports', st.id);
  for (const [q, t] of [['ten minutes', 'First comment'], ['Filler paragraph 5 keeps', 'Second comment'], ['Filler paragraph 22 keeps', 'Third comment']]) addComment(path.join(rdir, 'comments.json'), { op: 'add', anchor: { quote: q }, text: t, author: 'you' });
  for (const [q, c] of [['go stale', 'yellow'], ['Filler paragraph 12 keeps', 'green'], ['Filler paragraph 28 keeps', 'blue']]) addHl(path.join(rdir, 'highlights.json'), { op: 'add', anchor: { quote: q }, color: c });
  const h = await startHub(S, st.env);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport, colorScheme: scheme, hasTouch: phone }); page.setDefaultTimeout(8000);
    const errs = []; page.on('pageerror', (e) => errs.push(e.message));
    page.on('dialog', (d) => { errs.push(`browser dialog: ${d.message()}`); d.dismiss().catch(() => {}); });
    const press = (target, sel) => (phone ? target.tap(sel) : target.click(sel)); // a tap on the phone, a click on desktop
    const shot = (n) => page.screenshot({ path: path.join(SHOTS, `${L}-${n}.png`) });

    await page.goto(`${h.base}#${st.id}`);
    await page.waitForSelector('#hubViews:not([hidden])');
    const fr = page.frame({ url: new RegExp(`/r/${st.id}/`) });
    await fr.waitForSelector('#threads .th'); await fr.waitForSelector('mark.hlt');

    // =================== 1. comments stepper (#cprev / #cnext / #cpos), buttons then j / k ===================
    if (phone) { await fr.tap('#cfab'); await sleep(500); }
    const cst = () => fr.evaluate(() => { const a = document.querySelector('#threads .th.act'); return { pos: document.querySelector('#cpos').textContent.trim(), off: [document.querySelector('#cprev').disabled, document.querySelector('#cnext').disabled].join(), act: a ? a.querySelector('.msg .tx').textContent : '', op: getComputedStyle(document.querySelector('#cnext')).opacity }; });
    const c0 = await cst();
    check(`${L}: comments: starts at 0 / 3 with both buttons enabled`, c0.pos === '0 / 3' && c0.off === 'false,false', JSON.stringify(c0));
    const walk = [];
    for (let i = 0; i < 3; i++) { await press(fr, '#cnext'); await sleep(450); walk.push(await cst()); }
    check(`${L}: comments: Next walks 1 / 3, 2 / 3, 3 / 3`, walk.map((w) => w.pos).join() === '1 / 3,2 / 3,3 / 3' && walk[2].act === 'Third comment', walk.map((w) => w.pos + ' ' + w.act).join(' | '));
    check(`${L}: comments: at the last item Next is NOT greyed (enabled, full opacity)`, walk[2].off === 'false,false' && walk[2].op === '1', JSON.stringify(walk[2]));
    await shot('comments-last');
    await press(fr, '#cnext'); await sleep(600); const cw1 = await cst();
    check(`${L}: comments: Next on the last item wraps to the first (1 / 3)`, cw1.pos === '1 / 3' && cw1.act === 'First comment', JSON.stringify(cw1));
    check(`${L}: comments: at the first item Previous is NOT greyed`, cw1.off === 'false,false', cw1.off);
    await shot('comments-first');
    await press(fr, '#cprev'); await sleep(600); const cw2 = await cst();
    check(`${L}: comments: Previous on the first item wraps to the last (3 / 3)`, cw2.pos === '3 / 3' && cw2.act === 'Third comment', JSON.stringify(cw2));
    await page.keyboard.press('j'); await sleep(600); const ck1 = await cst();
    check(`${L}: comments: key j on the last item wraps to the first`, ck1.pos === '1 / 3' && ck1.act === 'First comment', JSON.stringify(ck1));
    await page.keyboard.press('k'); await sleep(600); const ck2 = await cst();
    check(`${L}: comments: key k on the first item wraps to the last`, ck2.pos === '3 / 3' && ck2.act === 'Third comment', JSON.stringify(ck2));
    await page.keyboard.press('Alt+ArrowDown'); await sleep(600); const ck3 = await cst();
    check(`${L}: comments: Alt+↓ on the last item wraps to the first`, ck3.pos === '1 / 3', ck3.pos);
    await page.keyboard.press('k'); await sleep(400); await page.keyboard.press('k'); await sleep(600); const ck4 = await cst();
    check(`${L}: comments: a plain step still works after a wrap (k, k -> 2 / 3)`, ck4.pos === '2 / 3' && ck4.act === 'Second comment', JSON.stringify(ck4));
    if (phone) { await fr.tap('#closeSheet').catch(() => {}); await sleep(400); }

    // =================== 2 + 3. the list views: Highlights, then Decisions ===================
    const view = () => fr.evaluate(() => { const bs = [...document.querySelectorAll('#hlview .vstep .st-btn')]; return { count: (document.querySelector('#hlview .st-count') || {}).textContent || '', cur: [...document.querySelectorAll('#hlview .hrow')].findIndex((r) => r.classList.contains('cur')), rows: document.querySelectorAll('#hlview .hrow').length, off: bs.map((b) => b.disabled).join(), op: bs.map((b) => getComputedStyle(b).opacity).join() }; });
    for (const [name, btn] of [['Highlights', '#hubHl'], ['Decisions', '#hubDec']]) {
      await press(page, btn); await fr.waitForSelector('html.hlv #hlview .hrow'); await sleep(250);
      const NX = '#hlview .vstep .st-btn >> nth=1', PV = '#hlview .vstep .st-btn >> nth=0';
      const v0 = await view();
      check(`${L}: ${name}: list opens at 0 / 3 with both buttons enabled`, v0.count === '0 / 3' && v0.rows === 3 && v0.off === 'false,false', JSON.stringify(v0));
      await press(fr, PV); await sleep(300); const vp = await view();
      check(`${L}: ${name}: Previous before any step goes to the last (3 / 3), Next not greyed there`, vp.count === '3 / 3' && vp.cur === 2 && vp.off === 'false,false' && vp.op === '1,1', JSON.stringify(vp));
      await shot(`${name.toLowerCase()}-last`);
      await press(fr, NX); await sleep(300); const v1 = await view();
      check(`${L}: ${name}: Next on the last row wraps to the first (1 / 3)`, v1.count === '1 / 3' && v1.cur === 0 && v1.off === 'false,false', JSON.stringify(v1));
      await press(fr, PV); await sleep(300); const v2 = await view();
      check(`${L}: ${name}: Previous on the first row wraps to the last (3 / 3)`, v2.count === '3 / 3' && v2.cur === 2, JSON.stringify(v2));
      await page.keyboard.press('ArrowDown'); await sleep(300); const v3 = await view();
      check(`${L}: ${name}: key ↓ on the last row wraps to the first`, v3.count === '1 / 3' && v3.cur === 0, JSON.stringify(v3));
      await page.keyboard.press('ArrowUp'); await sleep(300); const v4 = await view();
      check(`${L}: ${name}: key ↑ on the first row wraps to the last`, v4.count === '3 / 3' && v4.cur === 2, JSON.stringify(v4));
      await press(fr, PV); await sleep(300); const v5 = await view();
      check(`${L}: ${name}: a plain step still works after a wrap (2 / 3)`, v5.count === '2 / 3' && v5.cur === 1, JSON.stringify(v5));
      await press(page, btn); await sleep(300); // the same button again: back to the report
    }

    // =================== 4. the hub Inbox ===================
    if (phone) await page.goto(`${h.base}#needs`); else await page.click('.row.ny');
    await page.waitForSelector('#needs .nyr'); await sleep(400);
    const N = await page.$$eval('#needs .nyr', (r) => r.length);
    const ist = () => page.evaluate(() => ({ pos: document.querySelector('#nyPos').textContent, cur: [...document.querySelectorAll('#needs .nyr')].findIndex((r) => r.classList.contains('cur')), off: [document.querySelector('#nyPrev').disabled, document.querySelector('#nyNext').disabled].join(), op: getComputedStyle(document.querySelector('#nyNext')).opacity }));
    const i0 = await ist();
    check(`${L}: Inbox: ${N} items (3 or more), starts at 0 / ${N} with both buttons enabled`, N >= 3 && i0.pos === `0 / ${N}` && i0.off === 'false,false', JSON.stringify(i0));
    for (let i = 0; i < N; i++) await press(page, '#nyNext');
    const i1 = await ist();
    check(`${L}: Inbox: Next walks to the last (${N} / ${N}); Next is NOT greyed there`, i1.pos === `${N} / ${N}` && i1.cur === N - 1 && i1.off === 'false,false' && i1.op === '1', JSON.stringify(i1));
    await sleep(250); await shot('inbox-last');
    await press(page, '#nyNext'); const i2 = await ist();
    check(`${L}: Inbox: Next on the last item wraps to the first (1 / ${N})`, i2.pos === `1 / ${N}` && i2.cur === 0 && i2.off === 'false,false', JSON.stringify(i2));
    await press(page, '#nyPrev'); const i3 = await ist();
    check(`${L}: Inbox: Previous on the first item wraps to the last (${N} / ${N})`, i3.pos === `${N} / ${N}` && i3.cur === N - 1, JSON.stringify(i3));
    await press(page, '#nyPrev'); const i4 = await ist();
    check(`${L}: Inbox: a plain step still works after a wrap (${N - 1} / ${N})`, i4.pos === `${N - 1} / ${N}` && i4.cur === N - 2, JSON.stringify(i4));
    const focusIn = await page.evaluate(() => !!document.activeElement && document.activeElement.closest('.nyr') === document.querySelector('#needs .nyr.cur'));
    check(`${L}: Inbox: focus follows the current item`, focusIn);
    check(`${L}: no page errors, no browser dialogs`, !errs.length, errs.join(' | '));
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
