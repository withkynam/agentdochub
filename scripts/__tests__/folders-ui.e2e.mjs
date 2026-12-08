// Real-browser check of nested folders in the hub sidebar (not part of `node --test`: needs Playwright).
//   PLAYWRIGHT=<path to playwright> node scripts/__tests__/folders-ui.e2e.mjs [shotDir]
// Temp store + hub on a free port from the OS. Mouse drags at 1440, touch long-press drags (CDP) at 390, a look at 2400 dark.
import fs from 'node:fs';
import os from 'node:os';
import './tmp-clean.mjs'; // removes this run's temp dirs on exit
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
let chromium; try { ({ chromium } = require(process.env.PLAYWRIGHT || 'playwright')); } catch { console.error('Playwright not found: set PLAYWRIGHT=<path to the playwright package>'); process.exit(2); }
const here = path.dirname(fileURLToPath(import.meta.url)), S = path.join(here, '..');
const SHOTS = process.argv[2] || path.join(os.tmpdir(), 'folder-shots');
const { startHub } = await import('./hub-proc.mjs');
let BASE = ''; // set per hub: a free port from the OS, used only after the hub's own ready line
fs.mkdirSync(SHOTS, { recursive: true });
const results = [];
const check = (name, ok, extra = '') => { results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' - ' + extra : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const { pathName, homeOf } = await import(path.join(S, 'hub-core.mjs'));

function store() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'folders-ui-'));
  const env = { ...process.env, REPORT_HUB_DIR: dir, REPORT_TZ: 'UTC', REPORT_NO_AUTOSTART: '1' };
  const cli = (...a) => execFileSync('node', [path.join(S, 'hub.mjs'), ...a], { env, encoding: 'utf8' });
  const add = (name, md, ...a) => { const f = path.join(dir, name); fs.writeFileSync(f, md); return cli('add', f, ...a).match(/^added (\S+)/m)[1]; };
  return { dir, env, cli, add };
}
const hub = (st) => JSON.parse(fs.readFileSync(path.join(st.dir, 'hub.json'), 'utf8'));
const where = (st, id) => { const h = hub(st); return pathName(h, homeOf(h, h.reports.find((r) => r.id === id))) || '(top)'; };
const fpath = (st, name) => { const h = hub(st); const f = h.folders.find((x) => x.name === name && !x.deleted); return f ? pathName(h, f.id) : null; };

async function seed() {
  const st = store();
  st.cli('folder', 'add', 'Work/Plans/Q1');
  st.cli('folder', 'add', 'Ideas');
  const ids = {};
  ids.q1 = st.add('q1.md', '# Q1 roadmap\n\nText.\n', '--folder', 'Work/Plans/Q1');
  ids.plan = st.add('p.md', '# Launch plan\n\nRisky bit here.\n', '--folder', 'Work/Plans');
  ids.loose = st.add('l.md', '# Loose notes\n\nHi.\n');
  ids.idea = st.add('i.md', '# Idea one\n\nHi.\n', '--folder', 'Ideas');
  const { applyToFile } = await import(path.join(S, 'comments-store.mjs'));
  applyToFile(path.join(st.dir, 'reports', ids.q1, 'comments.json'), { op: 'add', anchor: { quote: 'Text' }, text: 'Open question' });
  applyToFile(path.join(st.dir, 'reports', ids.plan, 'comments.json'), { op: 'add', anchor: { quote: 'Risky' }, text: 'Why?' });
  return { st, ids };
}
async function serve(st) {
  const h = await startHub(S, st.env);
  BASE = h.base;
  return h.srv;
}
const center = async (loc, fy = 0.5) => { const b = await loc.boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height * fy }; };
const tabRow = (page, id) => page.locator(`#list .tab[data-id="${id}"]`).first();
const foldRow = (page, st, name) => { const f = hub(st).folders.find((x) => x.name === name && !x.deleted); return page.locator(`#list .fold[data-fid="${f.id}"]>.folder`); };

async function mouseDrag(page, from, to) {
  await page.mouse.move(from.x, from.y); await page.mouse.down();
  await page.mouse.move(from.x + 8, from.y + 8, { steps: 3 });
  await page.mouse.move(to.x, to.y, { steps: 12 }); await sleep(120);
  const state = await page.evaluate(() => ({ line: getComputedStyle(document.querySelector('.dropline') || document.body).display, into: !!document.querySelector('.drop-into') }));
  await page.mouse.up(); await sleep(500);
  return state;
}
async function touchDrag(page, cdp, from, to) {
  const tp = (p) => [{ x: p.x, y: p.y, id: 1 }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: tp(from) });
  await sleep(520); // long-press
  for (let i = 1; i <= 10; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: tp({ x: from.x + (to.x - from.x) * i / 10, y: from.y + (to.y - from.y) * i / 10 }) });
  await sleep(150);
  const into = await page.evaluate(() => !!document.querySelector('.drop-into'));
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await sleep(500);
  return into;
}

const browser = await chromium.launch();
const srvs = [];
try {
  // ---------- 1440 light: mouse ----------
  {
    const { st, ids } = await seed(); const srv = await serve(st); srvs.push(srv);
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, colorScheme: 'light' });
    const errs = []; page.on('pageerror', (e) => errs.push(e.message));
    await page.goto(BASE); await page.waitForSelector('#list .fold');
    const depths = await page.evaluate(() => [...document.querySelectorAll('#list .fold')].map((f) => f.querySelector('.folder .lbl').textContent + ':' + f.dataset.depth));
    check('tree renders 3 levels (Work > Plans > Q1)', depths.includes('Work:0') && depths.includes('Plans:1') && depths.includes('Q1:2'), depths.join(' '));
    const ind = await page.evaluate(() => { const x = (s) => document.querySelector(s).getBoundingClientRect().left; const fs = [...document.querySelectorAll('#list .fold>.folder .ic')]; return fs.map((e) => Math.round(e.getBoundingClientRect().left)); });
    check('indent ~14 px per level', ind[1] - ind[0] === 14 && ind[2] - ind[1] === 14, ind.join(','));
    await page.screenshot({ path: path.join(SHOTS, 'lane7-1440-light-tree.png') });

    // drag a top-level tab into Ideas (middle of the folder row = into)
    let s = await mouseDrag(page, await center(tabRow(page, ids.loose)), await center(foldRow(page, st, 'Ideas')));
    check('mouse: tab dropped into a folder row middle', where(st, ids.loose) === 'Ideas' && s.into, `${where(st, ids.loose)} into=${s.into}`);
    // drag a nested tab out to the top level (top 25% of the Work row = before Work)
    s = await mouseDrag(page, await center(tabRow(page, ids.plan)), await center(foldRow(page, st, 'Work'), 0.12));
    check('mouse: nested tab moved to the top level (before zone)', where(st, ids.plan) === '(top)' && hub(st).top[0] === `r:${ids.plan}`, where(st, ids.plan));
    // folder Q1 (depth 3) into Ideas (depth 1)
    s = await mouseDrag(page, await center(foldRow(page, st, 'Q1')), await center(foldRow(page, st, 'Ideas')));
    check('mouse: folder moved between levels (Q1 into Ideas)', fpath(st, 'Q1') === 'Ideas/Q1', fpath(st, 'Q1'));
    // folder into its own descendant: refused, no line
    const before = JSON.stringify(hub(st).folders);
    s = await mouseDrag(page, await center(foldRow(page, st, 'Work')), await center(foldRow(page, st, 'Plans')));
    check('mouse: folder into its own subfolder is refused (no line, no change)', s.line === 'none' && !s.into && JSON.stringify(hub(st).folders) === before, `line=${s.line}`);
    await page.screenshot({ path: path.join(SHOTS, 'lane7-1440-light-after-drags.png') });

    // New folder inside Work from its ⋯ menu, inline rename
    await foldRow(page, st, 'Work').click({ button: 'right' });
    await page.locator('.menu .mi', { hasText: 'New folder' }).click();
    await page.waitForSelector('#list input.rn'); await page.keyboard.type('Specs'); await page.keyboard.press('Enter'); await sleep(500);
    check('folder menu "New folder" creates a subfolder and renames it inline', fpath(st, 'Specs') === 'Work/Specs', fpath(st, 'Specs'));
    // rename a subfolder by double-click
    await foldRow(page, st, 'Plans').locator('.lbl').dblclick();
    await page.waitForSelector('#list input.rn'); await page.keyboard.press('Meta+A'); await page.keyboard.type('Roadmaps'); await page.keyboard.press('Enter'); await sleep(500);
    check('rename a subfolder inline', fpath(st, 'Roadmaps') === 'Work/Roadmaps', fpath(st, 'Roadmaps'));
    // archive + restore keeps the path
    await foldRow(page, st, 'Specs').click({ button: 'right' });
    await page.locator('.menu .mi', { hasText: 'Archive folder' }).click(); await sleep(500);
    await page.locator('#list .sec', { hasText: 'Archived' }).click(); await sleep(300);
    const archLabel = await page.locator('.arch .row.folder .lbl').first().textContent().catch(() => '');
    await page.screenshot({ path: path.join(SHOTS, 'lane7-1440-light-archived.png') });
    await page.locator('.arch .row.folder .ib.rs').first().click(); await sleep(500);
    check('archive shows the path; restore keeps it', archLabel === 'Work / Specs' && fpath(st, 'Specs') === 'Work/Specs' && !hub(st).folders.find((f) => f.name === 'Specs').archived, `${archLabel} -> ${fpath(st, 'Specs')}`);

    // counts roll up + collapsed state survives reload
    const ideasF = foldRow(page, st, 'Ideas');
    await ideasF.click(); await sleep(300);
    st.add('n.md', '# Fresh one\n\nNew.\n', '--folder', 'Ideas/Q1'); await sleep(2600);
    await page.reload(); await page.waitForSelector('#list .fold');
    const roll = await page.evaluate((fid) => { const b = document.querySelector(`#list .fold[data-fid="${fid}"]`); const h = b.querySelector(':scope>.folder'); return { closed: b.classList.contains('closed'), cnt: (h.querySelector('.cnt') || {}).textContent || '', cntShown: !!h.querySelector('.cnt') && getComputedStyle(h.querySelector('.cnt')).display !== 'none', dot: !!h.querySelector('.ic .dot') }; }, hub(st).folders.find((f) => f.name === 'Ideas').id);
    check('collapsed state survives reload', roll.closed);
    check('counts and unread roll up to the collapsed parent', roll.cntShown && roll.cnt === '1' && roll.dot, JSON.stringify(roll));
    await page.screenshot({ path: path.join(SHOTS, 'lane7-1440-light-collapsed.png') });
    check('no page errors at 1440', !errs.length, errs.join(' | '));
    await page.close(); srv.kill();
  }
  // ---------- 2400 dark: look ----------
  {
    const { st } = await seed(); const srv = await serve(st); srvs.push(srv);
    const page = await browser.newPage({ viewport: { width: 2400, height: 1300 }, colorScheme: 'dark' });
    await page.goto(BASE); await page.waitForSelector('#list .fold'); await sleep(300);
    await page.screenshot({ path: path.join(SHOTS, 'lane7-2400-dark.png') });
    await page.close(); srv.kill();
  }
  // ---------- 390 light: touch long-press ----------
  {
    const { st, ids } = await seed(); const srv = await serve(st); srvs.push(srv);
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: 'light', hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
    const page = await ctx.newPage(); const cdp = await ctx.newCDPSession(page);
    const errs = []; page.on('pageerror', (e) => errs.push(e.message));
    await page.goto(BASE); await page.waitForSelector('#list .fold', { state: 'attached' });
    await page.evaluate(() => { const b = document.querySelector('#sideBtn'); if (b) b.click(); }); await sleep(400);
    await page.screenshot({ path: path.join(SHOTS, 'lane7-390-light-tree.png') });
    let into = await touchDrag(page, cdp, await center(tabRow(page, ids.loose)), await center(foldRow(page, st, 'Plans')));
    check('touch long-press: tab into a nested folder', where(st, ids.loose) === 'Work/Plans' && into, `${where(st, ids.loose)} into=${into}`);
    await touchDrag(page, cdp, await center(foldRow(page, st, 'Ideas')), await center(foldRow(page, st, 'Work')));
    check('touch long-press: folder into another folder', fpath(st, 'Ideas') === 'Work/Ideas', fpath(st, 'Ideas'));
    await page.screenshot({ path: path.join(SHOTS, 'lane7-390-light-after-touch.png') });
    check('no page errors at 390', !errs.length, errs.join(' | '));
    await ctx.close(); srv.kill();
  }
} catch (e) { check('run', false, e.message.split('\n')[0]); } finally {
  for (const s of srvs) try { s.kill(); } catch {}
  await browser.close();
}
console.log(results.join('\n'));
console.log(`shots: ${SHOTS}`);
process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
