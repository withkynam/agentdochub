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
const { makeFakeGh } = await import('./fake-gh.mjs');
const results = [];
const check = (name, ok, extra = '') => { results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' - ' + extra : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const RED = 'rgb(217, 45, 32)';

function seed() {
  // a box per run: the store, a joined team store next to it, a fake GitHub (fake gh + local bare repos that git
  // reaches through url.insteadOf, so "Create repo" really pushes, offline); all removed with the box on exit
  const box = fs.mkdtempSync(path.join(os.tmpdir(), 'no-dialogs-'));
  const dir = path.join(box, 'store'); fs.mkdirSync(dir);
  const repos = path.join(box, 'gh-repos'); fs.mkdirSync(repos);
  const gh = makeFakeGh(path.join(box, 'gh'), { user: { login: 'alexdev', name: 'alex' }, repos: {} });
  const gcfg = path.join(box, 'gitconfig');
  fs.writeFileSync(gcfg, `[init]\n\tdefaultBranch = main\n[user]\n\tname = alex\n\temail = k@example.com\n[url "${repos}/"]\n\tinsteadOf = https://github.com/\n`);
  const env = { ...process.env, REPORT_HUB_DIR: dir, REPORT_TZ: 'UTC', REPORT_NO_AUTOSTART: '1', REPORT_TEAM_GH: 'off', REPORT_TEAM_SYNC: 'off', REPORT_TEAM_AGENTS: 'off', REPORT_MACHINE_ID: 'm0',
    GIT_CONFIG_GLOBAL: gcfg, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0', REPORT_GH_BIN: gh.bin, FAKE_GH_STATE: path.join(box, 'gh', 'state.json'), FAKE_GH_LOG: path.join(box, 'gh', 'log.jsonl'), FAKE_GH_REPOS: repos };
  // a teammate's team store to join (a local bare repo)
  const other = path.join(box, 'other'); fs.mkdirSync(other);
  const oenv = { ...env, REPORT_HUB_DIR: other };
  const of = path.join(box, 'shared.md'); fs.writeFileSync(of, '# Shared plan\n\nFrom the team.\n');
  execFileSync('node', [path.join(S, 'hub.mjs'), 'add', of], { env: oenv });
  const joinBare = path.join(box, 'team-reports.git');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', joinBare], { env });
  execFileSync('node', [path.join(S, 'hub.mjs'), 'team', 'init', joinBare], { env: oenv });
  const cli = (...a) => execFileSync('node', [path.join(S, 'hub.mjs'), ...a], { env, encoding: 'utf8' });
  const add = (name, md, ...a) => { const f = path.join(dir, name); fs.writeFileSync(f, md); return cli('add', f, ...a).match(/^added (\S+)/m)[1]; };
  cli('folder', 'add', 'Ideas');
  const ids = { loose: add('l.md', '# Loose notes\n\nHi.\n'), idea: add('i.md', '# Idea one\n\nHi.\n', '--folder', 'Ideas'), old: add('o.md', '# Old one\n\nHi.\n') };
  cli('archive', ids.old);
  return { box, dir, env, ids, gh, repos, joinBare };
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
    // a delete question sits right UNDER its row (the row stays, red outline); an input takes the row's place
    const line = (sel) => page.$(`${sel} .iui-line, ${sel}+.iui-line`);

    // A. delete a report from its menu: Cancel, Esc, 6 s, then Delete + Undo
    await menuItem(tab(st.ids.loose), 'Delete');
    const txt = await page.textContent(`${tab(st.ids.loose)}+.iui-line`).catch(() => '');
    const red = await page.$eval(`${tab(st.ids.loose)}+.iui-line .iui-ok`, (b) => getComputedStyle(b).backgroundColor).catch(() => '');
    const rowRed = await page.$eval(tab(st.ids.loose), (r) => getComputedStyle(r).outlineColor).catch(() => '');
    check(`${L}: report Delete asks inline under its row (row outlined red), red Delete`, /Delete "Loose notes"\?/.test(txt) && red === RED && rowRed === RED && (await page.isVisible(`${tab(st.ids.loose)} .lbl`)), `${txt} | ${red} | ${rowRed}`);
    await page.screenshot({ path: path.join(SHOTS, `${L}-report-delete-confirm.png`) });
    await page.click(`${tab(st.ids.loose)}+.iui-line .iui-cancel`);
    check(`${L}: report Delete - Cancel keeps it`, !(await line(tab(st.ids.loose))) && !rep(st, st.ids.loose).deleted && (await page.isVisible(`${tab(st.ids.loose)} .lbl`)));
    await menuItem(tab(st.ids.loose), 'Delete'); await page.keyboard.press('Escape');
    check(`${L}: report Delete - Esc keeps it`, !(await line(tab(st.ids.loose))) && !rep(st, st.ids.loose).deleted);
    await menuItem(tab(st.ids.loose), 'Delete'); await sleep(6500);
    check(`${L}: report Delete - 6 s without an answer keeps it`, !(await line(tab(st.ids.loose))) && !rep(st, st.ids.loose).deleted);
    await menuItem(tab(st.ids.loose), 'Delete'); await page.click(`${tab(st.ids.loose)}+.iui-line .iui-ok`);
    await page.waitForSelector('#iui-toast.on .iui-undo', { timeout: 5000 }).catch(() => {});
    check(`${L}: report Delete - confirmed, gone, Undo toast`, !!rep(st, st.ids.loose).deleted && !(await page.$(tab(st.ids.loose))) && /Deleted "Loose notes"/.test(await page.textContent('#iui-toast')));
    await page.screenshot({ path: path.join(SHOTS, `${L}-report-delete-undo.png`) });
    await page.click('#iui-toast .iui-undo'); await page.waitForSelector(tab(st.ids.loose), { timeout: 5000 }).catch(() => {});
    check(`${L}: report Delete - Undo brings it back`, !rep(st, st.ids.loose).deleted && (await page.isVisible(tab(st.ids.loose))));

    // B. delete a folder from its menu: confirm + Undo (Cancel/Esc/timeout share the component, checked in A)
    const fsel = `#list .fold[data-fid="${fold(st, 'Ideas').id}"]>.folder`;
    await menuItem(fsel, 'Delete folder');
    check(`${L}: folder Delete asks inline, says children move up`, /Delete "Ideas"\? Its reports and subfolders move up one level/.test(await page.textContent(`${fsel}+.iui-line`).catch(() => '')));
    await page.keyboard.press('Escape');
    check(`${L}: folder Delete - Esc keeps it`, !fold(st, 'Ideas').deleted);
    await menuItem(fsel, 'Delete folder'); await page.click(`${fsel}+.iui-line .iui-cancel`);
    check(`${L}: folder Delete - Cancel keeps it`, !fold(st, 'Ideas').deleted && !(await page.$(`${fsel}+.iui-line`)));
    await menuItem(fsel, 'Delete folder'); await sleep(6500);
    check(`${L}: folder Delete - 6 s without an answer keeps it`, !fold(st, 'Ideas').deleted && !(await page.$(`${fsel}+.iui-line`)));
    await menuItem(fsel, 'Delete folder'); await page.click(`${fsel}+.iui-line .iui-ok`); await page.waitForSelector('#iui-toast.on .iui-undo', { timeout: 5000 }).catch(() => {});
    check(`${L}: folder Delete - confirmed, Undo toast`, !!fold(st, 'Ideas').deleted, `toast: ${await page.textContent('#iui-toast').catch(() => '-')} | line: ${!!(await page.$('.iui-line'))}`);
    await page.click('#iui-toast .iui-undo'); await sleep(500);
    check(`${L}: folder Delete - Undo brings it back`, !fold(st, 'Ideas').deleted);

    // C. delete from the Archived section (trash button): Undo restores it as archived
    await openSide();
    if (await page.$('.sec.closed:has-text("Archived")')) { await page.click('.sec:has-text("Archived")'); await sleep(600); } // let it finish opening
    // the archived report is only listed in the Archived section; while asking, the row stays and the question sits under it
    const arow = `.tab[data-id="${st.ids.old}"]`, trash = `${arow} .acts .rs[title^="Delete"]`;
    await page.waitForSelector(trash, { timeout: 5000 }).catch(() => {});
    await page.click(trash);
    check(`${L}: archived Delete asks inline on the row`, /Delete "Old one"\?/.test(await page.textContent(`${arow}+.iui-line`).catch(() => '')));
    if (L.startsWith('390')) await page.screenshot({ path: path.join(SHOTS, `${L}-archived-delete-confirm.png`) });
    await page.click(`${arow}+.iui-line .iui-cancel`);
    check(`${L}: archived Delete - Cancel keeps it`, !rep(st, st.ids.old).deleted);
    await page.click(trash); await page.keyboard.press('Escape');
    check(`${L}: archived Delete - Esc keeps it`, !rep(st, st.ids.old).deleted && !(await page.$(`${arow}+.iui-line`)));
    await page.click(trash); await sleep(6500);
    check(`${L}: archived Delete - 6 s without an answer keeps it`, !rep(st, st.ids.old).deleted && !(await page.$(`${arow}+.iui-line`)));
    await page.click(trash); await page.click(`${arow}+.iui-line .iui-ok`); await page.waitForSelector('#iui-toast.on .iui-undo', { timeout: 5000 }).catch(() => {});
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
    await menuItem(tab(st.ids.loose), 'New folder'); await page.fill(`${tab(st.ids.loose)} .iui-line input`, 'Never'); await page.click(`${tab(st.ids.loose)} .iui-cancel`);
    check(`${L}: New folder… - the Cancel button changes nothing (typed name dropped)`, !rep(st, st.ids.loose).folder && !fold(st, 'Never') && !(await line(tab(st.ids.loose))));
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
      // Join for real (a teammate's team store in a local bare repo): the current store stays, the team store goes
      // into a new folder next to it, and the toast says where and what to do (this hub is pinned by REPORT_HUB_DIR)
      const before = fs.readdirSync(st.dir).sort().join();
      await page.click(`${trow} a:has-text("Join team")`);
      await page.fill(`${trow} .iui-line input`, st.joinBare); await page.keyboard.press('Enter');
      const joined = await page.waitForFunction(() => /Joined: the team store is in/.test((document.querySelector('#iui-toast.on') || {}).textContent || ''), null, { timeout: 15000 }).then(() => true).catch(() => false);
      const jt = await page.textContent('#iui-toast').catch(() => '');
      const jdir = path.join(st.box, 'team-reports');
      check(`${L}: Join team - joins into a new folder next to the store, says where and how to switch`, joined && /set REPORT_HUB_DIR=.*team-reports and restart/.test(jt), jt);
      check(`${L}: Join team - the teammate's report is there; the current store is untouched`, fs.existsSync(path.join(jdir, '.git')) && /Shared plan/.test(fs.readFileSync(path.join(jdir, 'hub.log.jsonl'), 'utf8')) && fs.readdirSync(st.dir).sort().join() === before);
      await page.screenshot({ path: path.join(SHOTS, `${L}-team-joined.png`) });
      // Set up team -> Create repo, for real against the fake GitHub: private repo created, store pushed, toast
      await page.click(`${trow} a:has-text("Set up team")`); await page.click(`${trow} .iui-ok`);
      const made = await page.waitForFunction(() => /Team ready/.test((document.querySelector('#iui-toast.on') || {}).textContent || ''), null, { timeout: 30000 }).then(() => true).catch(() => false);
      const stt = await page.textContent('#iui-toast').catch(() => '');
      const created = st.gh.log().filter((a) => a[0] === 'repo' && a[1] === 'create').map((a) => `${a[2]} ${a[3]}`);
      check(`${L}: Set up team - Create repo makes the private repo (+ the public -hub shell) and says "Team ready" with the join line`, made && created.join() === 'alexdev/agent-reports --private,alexdev/agent-reports-hub --public' && /team join alexdev\/agent-reports/.test(stt), `${created.join()} | ${stt}`);
      const pushed = execFileSync('git', ['--git-dir', path.join(st.repos, 'alexdev', 'agent-reports.git'), 'ls-tree', '-r', '--name-only', 'main'], { encoding: 'utf8' });
      check(`${L}: Set up team - the store was pushed (reports yes, personal state no)`, /reports\/.*\/report\.md/.test(pushed) && !/hub\.json|hub\.local\.log/.test(pushed), pushed.split('\n').length + ' files');
      check(`${L}: Set up team - the hub now shows the Sync button, the team row is gone`, (await page.isVisible('#syncBtn')) && !(await page.$(trow)));
      await page.screenshot({ path: path.join(SHOTS, `${L}-team-ready.png`) });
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
