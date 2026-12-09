// Real-browser check: the report page asks and warns inline (no browser alert/confirm/prompt):
//   the PDF question in the top bar, and fix-it toasts when a checklist tick, a decision, a comment or a highlight
//   cannot be saved. 1440 light + 390 dark, scratch hub on a free port, failures injected per route.
//   PLAYWRIGHT=<path to playwright> node scripts/__tests__/report-dialogs-ui.e2e.mjs [shotDir]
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
const SHOTS = process.argv[2] || path.join(os.tmpdir(), 'report-dialogs-shots');
fs.mkdirSync(SHOTS, { recursive: true });
const { startHub } = await import('./hub-proc.mjs');
const results = [];
const check = (name, ok, extra = '') => { results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' - ' + extra : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const toastText = (page) => page.textContent('#iui-toast').catch(() => '');
const waitToast = (page, re) => page.waitForFunction((src) => { const t = document.querySelector('#iui-toast.on'); return t && new RegExp(src).test(t.textContent); }, re.source, { timeout: 6000 }).then(() => true).catch(() => false);

function store() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rdlg-'));
  const env = { ...process.env, REPORT_HUB_DIR: dir, REPORT_TZ: 'UTC', REPORT_NO_AUTOSTART: '1', REPORT_TEAM_SYNC: 'off', REPORT_TEAM_GH: 'off', REPORT_TEAM_AGENTS: 'off' };
  const id = execFileSync('node', [path.join(S, 'hub.mjs'), 'add', path.join(S, '..', 'examples', 'demo-report.md')], { env, encoding: 'utf8' }).match(/^added (\S+)/m)[1];
  return { dir, env, id };
}

async function run(label, viewport, scheme) {
  const L = label, phone = viewport.width < 900;
  const st = store();
  const { applyToFile: addComment } = await import(path.join(S, 'comments-store.mjs'));
  const { applyToFile: addHl } = await import(path.join(S, 'highlights-store.mjs'));
  const rdir = path.join(st.dir, 'reports', st.id);
  addComment(path.join(rdir, 'comments.json'), { op: 'add', anchor: { quote: 'Roll out to everyone now?' }, text: 'Seeded comment', author: 'you' });
  addHl(path.join(rdir, 'highlights.json'), { op: 'add', anchor: { quote: 'Fix the two flaky tests' }, color: 'yellow' });
  const h = await startHub(S, st.env);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport, colorScheme: scheme, hasTouch: phone }); page.setDefaultTimeout(8000);
    const errs = []; page.on('pageerror', (e) => errs.push(e.message));
    page.on('dialog', (d) => { errs.push(`browser dialog: ${d.message()}`); d.dismiss().catch(() => {}); });
    // the report page itself (not the hub iframe), as a reader opens it
    await page.goto(`${h.base}r/${st.id}/`); await page.waitForSelector('.dopt');
    // print is the browser's own window; record the call instead of opening it
    // (the browser fires afterprint when its print window closes; so does this stand-in)
    await page.evaluate(() => { window.__printed = []; window.print = () => { window.__printed.push(!!document.querySelector('#printComments')); window.dispatchEvent(new Event('afterprint')); }; });
    const printed = () => page.evaluate(() => window.__printed.slice());
    const waitPrinted = (n) => page.waitForFunction((k) => window.__printed.length >= k, n, { timeout: 5000 }).catch(() => {});

    // ---- Export ▾ (was PDF): a small panel under the button, never a browser dialog. Desktop: Export ▾ in the top
    //      bar; under 600 px it lives in the ⋯ button. Depth (remembered toggles, print colours): export-ui.e2e.mjs ----
    const opener = phone ? '#topMore' : '#exportBtn';
    const press = (sel) => (phone ? page.tap(sel) : page.click(sel));
    check(`${L}: Export is ${phone ? 'in the ⋯ button on a phone (Export ▾ hidden)' : 'a button in the top bar (no ⋯)'}`, (await page.isVisible(opener)) && (await page.isHidden(phone ? '#exportBtn' : '#topMore')) && !(await page.$('#pdfBtn')));
    await press(opener); await page.waitForSelector('.expp');
    const q = (await page.innerText('.expp')).replace(/\s+/g, ' ');
    check(`${L}: Export opens a panel in the page (PDF, Include comments, Include highlights, Export PDF)`, /Export/.test(q) && /PDF/.test(q) && /Include comments/.test(q) && /Include highlights/.test(q) && /Export PDF/.test(q), q);
    await page.screenshot({ path: path.join(SHOTS, `${L}-pdf-question.png`) });
    await page.keyboard.press('Escape'); await sleep(200);
    check(`${L}: Export - Esc closes the panel and prints nothing`, (await printed()).length === 0 && !(await page.$('.expp')) && (await page.isVisible(opener)));
    await press(opener); await page.waitForSelector('.expp');
    if (phone) await page.touchscreen.tap(40, 500); else await page.mouse.click(40, 500);
    await sleep(200);
    check(`${L}: Export - a press outside closes the panel and prints nothing`, (await printed()).length === 0 && !(await page.$('.expp')));
    await press(opener); await page.waitForSelector('.expp');
    const sw = page.locator('.expp .expsw[data-exp="comments"]');
    if (await sw.isChecked()) await press('.expp .expsw[data-exp="comments"]');
    await press('.expp .expgo'); await waitPrinted(1);
    await press(opener); await page.waitForSelector('.expp');
    await press('.expp .expsw[data-exp="comments"]');
    await press('.expp .expgo'); await waitPrinted(2);
    const p = await printed();
    check(`${L}: Export PDF - "Include comments" off prints without the comments list, on prints with it`, p.length === 2 && p[0] === false && p[1] === true, JSON.stringify(p));
    await sleep(200);
    check(`${L}: Export PDF - after printing, the print-only comments list is gone again`, !(await page.$('#printComments')) && !(await page.evaluate(() => document.documentElement.classList.contains('pc') || document.documentElement.classList.contains('ph'))));

    // ---- save failures: fix-it toasts, nothing half-done ----
    // checklist: hub down -> the tick is put back + toast
    await page.route('**/checklist', (r) => (r.request().method() === 'POST' ? r.abort('connectionrefused') : r.continue()));
    const box = page.locator('input[data-cl]').first();
    await box.scrollIntoViewIfNeeded();
    const was = await box.isChecked();
    await box.click();
    const t1 = await waitToast(page, /Not saved: the hub is not answering/);
    check(`${L}: checklist, hub down: fix-it toast, the tick is put back`, t1 && (await box.isChecked()) === was, await toastText(page));
    await page.screenshot({ path: path.join(SHOTS, `${L}-checklist-not-saved.png`) });
    await page.unroute('**/checklist');
    // decision: the hub refuses -> its words + what to do
    await page.route('**/decisions', (r) => (r.request().method() === 'POST' ? r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ error: 'That decision changed meanwhile.' }) }) : r.continue()));
    await page.locator('.dopt').first().scrollIntoViewIfNeeded();
    await page.locator('.dopt').first().click();
    const t2 = await waitToast(page, /Not saved: That decision changed meanwhile\. Pick again\./);
    check(`${L}: decision, refused: the hub's words + "Pick again."`, t2, await toastText(page));
    await page.unroute('**/decisions');
    // comment: resolve fails -> toast, the saved comments are shown again
    await page.route('**/comments', (r) => (r.request().method() === 'POST' ? r.abort('connectionrefused') : r.continue()));
    if (phone) { const cb = await page.$('#cmtBtn:not([hidden])'); if (cb) { await cb.click(); await sleep(400); } }
    const rs = page.locator('button.ib[title="Resolve"]').first();
    await rs.click();
    const t3 = await waitToast(page, /Comment not saved: .*copy your text and try again/);
    check(`${L}: comment, hub down: fix-it toast, the thread stays open`, t3 && (await page.locator('button.ib[title="Resolve"]').count()) >= 1, await toastText(page));
    await page.screenshot({ path: path.join(SHOTS, `${L}-comment-not-saved.png`) });
    await page.unroute('**/comments');
    // highlight: removing fails -> toast, the highlight stays (Highlights is a top-bar button now: close the phone sheet first)
    await page.route('**/highlights', (r) => (r.request().method() === 'POST' ? r.abort('connectionrefused') : r.continue()));
    if (phone) { const cs = await page.$('#closeSheet'); if (cs && await cs.isVisible()) { await cs.click(); await sleep(350); } }
    const tabH = page.locator('#hlBtn');
    await tabH.click(); await sleep(300);
    await page.locator('.hrm').first().click();
    const t4 = await waitToast(page, /Highlight not saved: .*try again/);
    check(`${L}: highlight, hub down: fix-it toast, the highlight stays`, t4 && (await page.locator('.hrm').count()) >= 1, await toastText(page));
    await page.unroute('**/highlights');

    const wide = await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
    check(`${L}: no sideways scroll`, wide);
    check(`${L}: no browser dialog ever opened, no page errors`, !errs.length, errs.join(' | '));
  } catch (e) {
    const pg = browser.contexts()[0] && browser.contexts()[0].pages()[0];
    if (pg) await pg.screenshot({ path: path.join(SHOTS, `${label}-FAIL.png`) }).catch(() => {});
    throw e;
  } finally { await browser.close(); h.stop(); }
}

for (const [label, vp, scheme] of [['1440-light', { width: 1440, height: 900 }, 'light'], ['390-dark', { width: 390, height: 844 }, 'dark']]) {
  try { await run(label, vp, scheme); } catch (e) { check(`${label}: run finished`, false, String(e.message).split('\n')[0]); }
}
console.log(results.join('\n'));
console.log(`shots: ${SHOTS}`);
process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
