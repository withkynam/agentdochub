// Real-browser check: the hub asks every question inline (no browser alert/confirm/prompt) and offers Undo.
//   PLAYWRIGHT=<path to playwright> node scripts/__tests__/no-dialogs-ui.e2e.mjs [shotDir]
// Temp store + hub on a free port. 1440 light and 390 dark. Real clicks and keys.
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
const SHOTS = process.argv[2] || path.join(os.tmpdir(), 'no-dialogs-shots');
fs.mkdirSync(SHOTS, { recursive: true });
const { startHub } = await import('./hub-proc.mjs');
const results = [];
const check = (name, ok, extra = '') => { results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' - ' + extra : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const RED = 'rgb(217, 45, 32)';

function seed() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'no-dialogs-'));
  const env = { ...process.env, REPORT_HUB_DIR: dir, REPORT_TZ: 'UTC', REPORT_NO_AUTOSTART: '1', REPORT_TEAM_GH: 'off', REPORT_TEAM_SYNC: 'off', REPORT_TEAM_AGENTS: 'off' };
  const cli = (...a) => execFileSync('node', [path.join(S, 'hub.mjs'), ...a], { env, encoding: 'utf8' });
  const add = (name, md, ...a) => { const f = path.join(dir, name); fs.writeFileSync(f, md); return cli('add', f, ...a).match(/^added (\S+)/m)[1]; };
  cli('folder', 'add', 'Ideas');
  const ids = { loose: add('l.md', '# Loose notes\n\nHi.\n'), idea: add('i.md', '# Idea one\n\nHi.\n', '--folder', 'Ideas'), old: add('o.md', '# Old one\n\nHi.\n') };
  cli('archive', ids.old);
  return { dir, env, ids };
}
const hub = (st) => JSON.parse(fs.readFileSync(path.join(st.dir, 'hub.json'), 'utf8'));
const rep = (st, id) => hub(st).reports.find((r) => r.id === id);
const fold = (st, name) => hub(st).folders.find((f) => f.name === name);

async function run(label, viewport, scheme) {
  const st = seed();
  const h = await startHub(S, st.env);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport, colorScheme: scheme });
    page.setDefaultTimeout(8000);
    const errs = []; page.on('pageerror', (e) => errs.push(e.message));
    page.on('dialog', (dl) => { errs.push(`browser dialog: ${dl.message()}`); dl.dismiss().catch(() => {}); });
    await page.goto(h.base); await page.waitForSelector(`#list .tab[data-id="${st.ids.loose}"]`);
    const L = label, tab = (id) => `#list .tab[data-id="${id}"]`;
    // phone: the sidebar is a drawer that closes when a report opens
    const openSide = async () => { if (viewport.width < 900 && !(await page.$eval('#side', (s) => s.classList.contains('show')))) { await page.click('#sideBtn'); await sleep(350); } };
    const menuItem = async (sel, text) => { await openSide(); await page.click(`${sel} .lbl`, { button: 'right' }); await page.click(`.menu .mi:has-text("${text}")`); };
    const line = (sel) => page.$(`${sel} .iui-line`);

    // A. delete a report from its menu: Cancel, Esc, 6 s, then Delete + Undo
    await menuItem(tab(st.ids.loose), 'Delete');
    const txt = await page.textContent(`${tab(st.ids.loose)} .iui-line`).catch(() => '');
    const red = await page.$eval(`${tab(st.ids.loose)} .iui-ok`, (b) => getComputedStyle(b).backgroundColor).catch(() => '');
    check(`${L}: report Delete asks inline on the row, red Delete`, /Delete "Loose notes"\?/.test(txt) && red === RED, `${txt} | ${red}`);
    await page.screenshot({ path: path.join(SHOTS, `${L}-report-delete-confirm.png`) });
    await page.click(`${tab(st.ids.loose)} .iui-cancel`);
    check(`${L}: report Delete - Cancel keeps it`, !(await line(tab(st.ids.loose))) && !rep(st, st.ids.loose).deleted && (await page.isVisible(`${tab(st.ids.loose)} .lbl`)));
    await menuItem(tab(st.ids.loose), 'Delete'); await page.keyboard.press('Escape');
    check(`${L}: report Delete - Esc keeps it`, !(await line(tab(st.ids.loose))) && !rep(st, st.ids.loose).deleted);
    await menuItem(tab(st.ids.loose), 'Delete'); await sleep(6500);
    check(`${L}: report Delete - 6 s without an answer keeps it`, !(await line(tab(st.ids.loose))) && !rep(st, st.ids.loose).deleted);
    await menuItem(tab(st.ids.loose), 'Delete'); await page.click(`${tab(st.ids.loose)} .iui-ok`);
    await page.waitForSelector('#iui-toast.on .iui-undo', { timeout: 5000 }).catch(() => {});
    check(`${L}: report Delete - confirmed, gone, Undo toast`, !!rep(st, st.ids.loose).deleted && !(await page.$(tab(st.ids.loose))) && /Deleted "Loose notes"/.test(await page.textContent('#iui-toast')));
    await page.screenshot({ path: path.join(SHOTS, `${L}-report-delete-undo.png`) });
    await page.click('#iui-toast .iui-undo'); await page.waitForSelector(tab(st.ids.loose), { timeout: 5000 }).catch(() => {});
    check(`${L}: report Delete - Undo brings it back`, !rep(st, st.ids.loose).deleted && (await page.isVisible(tab(st.ids.loose))));

    // B. delete a folder from its menu: confirm + Undo (Cancel/Esc/timeout share the component, checked in A)
    const fsel = `#list .fold[data-fid="${fold(st, 'Ideas').id}"]>.folder`;
    await menuItem(fsel, 'Delete folder');
    check(`${L}: folder Delete asks inline, says children move up`, /Delete "Ideas"\? Its reports and subfolders move up one level/.test(await page.textContent(`${fsel} .iui-line`).catch(() => '')));
    await page.keyboard.press('Escape');
    check(`${L}: folder Delete - Esc keeps it`, !fold(st, 'Ideas').deleted);
    await menuItem(fsel, 'Delete folder'); await page.click(`${fsel} .iui-ok`); await page.waitForSelector('#iui-toast.on .iui-undo', { timeout: 5000 }).catch(() => {});
    check(`${L}: folder Delete - confirmed, Undo toast`, !!fold(st, 'Ideas').deleted, `toast: ${await page.textContent('#iui-toast').catch(() => '-')} | line: ${!!(await page.$('.iui-line'))}`);
    await page.click('#iui-toast .iui-undo'); await sleep(500);
    check(`${L}: folder Delete - Undo brings it back`, !fold(st, 'Ideas').deleted);

    // C. delete from the Archived section (trash button): Undo restores it as archived
    await openSide();
    if (await page.$('.sec.closed:has-text("Archived")')) { await page.click('.sec:has-text("Archived")'); await sleep(600); } // let it finish opening
    // the archived report is only listed in the Archived section; while asking, the row's buttons are swapped out
    const arow = `.tab[data-id="${st.ids.old}"]`, trash = `${arow} .acts .rs[title^="Delete"]`;
    await page.waitForSelector(trash, { timeout: 5000 }).catch(() => {});
    await page.click(trash);
    check(`${L}: archived Delete asks inline on the row`, /Delete "Old one"\?/.test(await page.textContent(`${arow} .iui-line`).catch(() => '')));
    if (L.startsWith('390')) await page.screenshot({ path: path.join(SHOTS, `${L}-archived-delete-confirm.png`) });
    await page.click(`${arow} .iui-cancel`);
    check(`${L}: archived Delete - Cancel keeps it`, !rep(st, st.ids.old).deleted);
    await page.click(trash); await page.click(`${arow} .iui-ok`); await page.waitForSelector('#iui-toast.on .iui-undo', { timeout: 5000 }).catch(() => {});
    check(`${L}: archived Delete - confirmed`, !!rep(st, st.ids.old).deleted);
    await page.click('#iui-toast .iui-undo'); await sleep(800);
    const o = rep(st, st.ids.old);
    check(`${L}: archived Delete - Undo restores it still archived`, !o.deleted && !!o.archived, JSON.stringify({ d: o.deleted, a: o.archived }));

    // D. Move to > New folder…: inline input on the row (Esc cancels, Enter moves)
    await menuItem(tab(st.ids.loose), 'New folder');
    check(`${L}: New folder… is an inline field on the row`, await page.isVisible(`${tab(st.ids.loose)} .iui-line input`));
    await page.screenshot({ path: path.join(SHOTS, `${L}-new-folder-input.png`) });
    await page.keyboard.press('Escape');
    check(`${L}: New folder… - Esc changes nothing`, !rep(st, st.ids.loose).folder && !(await line(tab(st.ids.loose))));
    await menuItem(tab(st.ids.loose), 'New folder'); await page.fill(`${tab(st.ids.loose)} .iui-line input`, 'Later'); await page.keyboard.press('Enter'); await sleep(600);
    const lf = fold(st, 'Later');
    check(`${L}: New folder… - Enter moves it into the new folder`, !!lf && rep(st, st.ids.loose).folder === lf.id);

    // E. team row: Set up = inline confirm; Join = inline input; failures are fix-it toasts
    await openSide();
    const trow = '#list .teamrow';
    if (await page.$(trow)) {
      await page.click(`${trow} a:has-text("Set up team")`);
      check(`${L}: Set up team asks inline`, /PRIVATE GitHub repo/.test(await page.textContent(`${trow} .iui-line`).catch(() => '')));
      await page.screenshot({ path: path.join(SHOTS, `${L}-team-setup-confirm.png`) });
      await page.click(`${trow} .iui-cancel`);
      check(`${L}: Set up team - Cancel does nothing`, !fs.existsSync(path.join(st.dir, 'team.json')) && (await page.isVisible(`${trow} a:has-text("Set up team")`)));
      await page.click(`${trow} a:has-text("Join team")`);
      check(`${L}: Join team is an inline field`, await page.isVisible(`${trow} .iui-line input`));
      await page.keyboard.press('Escape');
      check(`${L}: Join team - Esc does nothing`, await page.isVisible(`${trow} a:has-text("Join team")`));
    } else check(`${L}: team row present`, false, 'no .teamrow');

    // no browser dialog ever opened; nothing scrolls sideways
    const wide = await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
    check(`${L}: no sideways scroll`, wide);
    check(`${L}: no page errors, no browser dialogs`, !errs.length, errs.join(' | '));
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
