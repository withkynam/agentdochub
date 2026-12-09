// Real-browser check of the hub "Needs you" item and list (not part of `node --test`: needs Playwright).
//   node scripts/__tests__/needs-you-ui.e2e.mjs [shotDir]
// Temp store + hub on a free port from the OS. Runs 1440 light, 2400 dark, 390 light.
import fs from 'node:fs';
import os from 'node:os';
import './tmp-clean.mjs'; // removes this run's temp dirs on exit
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
// Playwright is a dev tool, not a kit dependency: PLAYWRIGHT=<path to the playwright package> or a global install.
let chromium; try { ({ chromium } = require(process.env.PLAYWRIGHT || 'playwright')); } catch { console.error('Playwright not found: set PLAYWRIGHT=<path to the playwright package>'); process.exit(2); }
const here = path.dirname(fileURLToPath(import.meta.url)), S = path.join(here, '..');
const SHOTS = process.argv[2] || path.join(os.tmpdir(), 'ny-shots');
const { startHub } = await import('./hub-proc.mjs');
let BASE = ''; // set per hub: a free port from the OS, used only after the hub's own ready line
fs.mkdirSync(SHOTS, { recursive: true });
const results = [];
const check = (name, ok, extra = '') => { results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' - ' + extra : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// One fixed "you" for this test process (it writes the setup comments), the CLI and the hub: on a cloud VM the hub's
// "you" (a GitHub identity) is not the "no git user" who wrote the setup comment, so the reply was never "for you".
process.env.REPORT_GIT_NAME = 'Test Reader'; process.env.REPORT_GIT_EMAIL = 'test.reader@example.com';

function store() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ny-ui-'));
  const env = { ...process.env, REPORT_HUB_DIR: dir, REPORT_TZ: 'UTC' };
  const add = (name, md, ...a) => { const f = path.join(dir, name); fs.writeFileSync(f, md); return execFileSync('node', [path.join(S, 'hub.mjs'), 'add', f, ...a], { env, encoding: 'utf8' }).match(/^added (\S+)/)[1]; };
  return { dir, env, add };
}

async function run(label, viewport, scheme) {
  const st = store();
  const a = st.add('a.md', '# Rollout plan\n\nIntro text.\n\n> [!needs-you] Approve the rollout window for Friday\n\n```decision\n{"id":"gate","question":"Enforce the e2e gate on main?","options":["Yes","Not yet"],"recommended":"Yes","why":"Stops untested UI."}\n```\n', '--owner', 'lane-rollout');
  await sleep(30);
  const b = st.add('b.md', '# Inbox audit\n\nThe inbox hook is slow on cold start.\n', '--owner', 'lane-inbox');
  const cf = path.join(st.dir, 'reports', b, 'comments.json');
  const { applyToFile } = await import(path.join(S, 'comments-store.mjs'));
  const th = applyToFile(cf, { op: 'add', anchor: { quote: 'inbox hook' }, text: 'How slow?' }).threads[0];
  await sleep(30);
  applyToFile(cf, { op: 'reply', threadId: th.id, text: 'About 11 ms idle, 80 ms cold.', author: 'claude' });
  const hp = await startHub(S, st.env), srv = hp.srv;
  BASE = hp.base;
  try {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport, colorScheme: scheme });
    const errs = []; page.on('pageerror', (e) => errs.push(e.message));
    await page.goto(BASE + '#needs');
    await page.waitForSelector('.row.ny');
    await sleep(300);
    const c = st.add('c.md', '# Fresh findings\n\nNew.\n', '--owner', 'lane-fresh');
    await page.waitForFunction(() => document.querySelectorAll('#needs .nyr').length === 4, null, { timeout: 8000 }).catch(() => {});
    const count = () => page.$eval('.row.ny .cnt', (e) => e.textContent);
    const kinds = () => page.$$eval('#needs .nyr', (rs) => rs.map((r) => r.dataset.kind));
    check(`${label}: count 4`, (await count()) === '4', await count());
    const k0 = await kinds();
    check(`${label}: rows newest first`, k0[0] === 'new-report' && k0[1] === 'reply' && k0.slice(2).sort().join() === 'callout,decision', k0.join(','));
    check(`${label}: title says Inbox`, (await page.textContent('#title')) === 'Inbox');
    const rowTxt = await page.textContent('#needs .nyr[data-kind="reply"]');
    check(`${label}: reply row has title, text, owner, age`, /Inbox audit/.test(rowTxt) && /80 ms cold/.test(rowTxt) && /lane-inbox/.test(rowTxt) && /(now|min)/.test(rowTxt), rowTxt.slice(0, 120));
    // inbox-stepper: the shared stepper steps through the items (same look as the report page's)
    const pos = () => page.textContent('#nyPos');
    const dis = () => page.$eval('#nyPrev', (p) => [p.disabled, document.querySelector('#nyNext').disabled]);
    check(`${label}: stepper shown, "0 / 4", both buttons enabled`, (await pos()) === '0 / 4' && (await dis()).join() === 'false,false', await pos());
    await page.click('#nyNext');
    const cur0 = await page.$$eval('#needs .nyr', (rs) => rs.findIndex((r) => r.classList.contains('cur')));
    check(`${label}: Next marks the first item, "1 / 4", focus on its Open`, (await pos()) === '1 / 4' && cur0 === 0 && (await page.evaluate(() => document.activeElement && document.activeElement.closest('.nyr') === document.querySelectorAll('#needs .nyr')[0])), await pos());
    for (let i = 0; i < 3; i++) await page.click('#nyNext');
    check(`${label}: at the end "4 / 4", Next still enabled`, (await pos()) === '4 / 4' && (await dis())[1] === false, await pos());
    // stepper-wrap: Next on the last item goes to the first, Previous on the first goes to the last
    await page.click('#nyNext');
    check(`${label}: Next at the end wraps to "1 / 4"`, (await pos()) === '1 / 4' && (await page.$$eval('#needs .nyr', (rs) => rs.findIndex((r) => r.classList.contains('cur')))) === 0, await pos());
    await page.click('#nyPrev');
    check(`${label}: Previous at the start wraps to "4 / 4"`, (await pos()) === '4 / 4' && (await page.$$eval('#needs .nyr', (rs) => rs.findIndex((r) => r.classList.contains('cur')))) === 3, await pos());
    await page.click('#nyPrev');
    check(`${label}: Previous steps back, "3 / 4"`, (await pos()) === '3 / 4');
    const look = await page.$eval('#nyNext', (b) => { const s = getComputedStyle(b); return [s.width, s.height, s.borderRadius].join(' '); });
    check(`${label}: same stepper as the report page (28 px squares, 8 px corners)`, look === '28px 28px 8px', look);
    await page.screenshot({ path: path.join(SHOTS, `lane4-${label}-stepper.png`) });
    await page.click('#nyPrev'); await page.click('#nyPrev'); // back to the first item ("1 / 4"; Previous stays enabled: it wraps)
    check(`${label}: back at the start "1 / 4", Previous still enabled`, (await pos()) === '1 / 4' && (await dis())[0] === false, await pos());
    await page.screenshot({ path: path.join(SHOTS, `lane4-${label}-list.png`) });
    if (viewport.width < 900) {
      await page.click('#sideBtn'); await sleep(350);
      await page.screenshot({ path: path.join(SHOTS, `lane4-${label}-drawer.png`) });
      await page.click('.row.ny'); await sleep(350);
    }
    // reply inline
    await page.click('#needs .nyr[data-kind="reply"] >> text=Reply inline');
    await page.fill('#needs .nyr[data-kind="reply"] textarea', 'Thanks, ship it.');
    await page.click('#needs .nyr[data-kind="reply"] >> text=Send');
    await page.waitForFunction(() => !document.querySelector('#needs .nyr[data-kind="reply"]'), null, { timeout: 5000 }).catch(() => {});
    check(`${label}: reply inline drops the item`, (await count()) === '3' && JSON.parse(fs.readFileSync(cf, 'utf8')).threads[0].messages.at(-1).text === 'Thanks, ship it.', await count());
    // decision
    await page.click('#needs .nyr[data-kind="decision"] >> text=Yes (recommended)');
    await page.waitForFunction(() => !document.querySelector('#needs .nyr[data-kind="decision"]'), null, { timeout: 5000 }).catch(() => {});
    const dec = JSON.parse(fs.readFileSync(path.join(st.dir, 'reports', a, 'decisions.json'), 'utf8')).decisions.gate;
    check(`${label}: decision answer drops it`, (await count()) === '2' && dec.action === 'approve', JSON.stringify(dec));
    // callout
    await page.click('#needs .nyr[data-kind="callout"] >> text=Mark handled');
    await page.waitForFunction(() => !document.querySelector('#needs .nyr[data-kind="callout"]'), null, { timeout: 5000 }).catch(() => {});
    check(`${label}: mark handled drops it`, (await count()) === '1');
    // open the new report
    await page.click('#needs .nyr[data-kind="new-report"] >> text=Open');
    await page.waitForFunction((id) => location.hash === '#' + id, c, { timeout: 5000 }).catch(() => {});
    await page.waitForFunction(() => document.querySelector('.row.ny .cnt').textContent === '0', null, { timeout: 5000 }).catch(() => {});
    check(`${label}: opening the new report drops it`, (await count()) === '0' && !!JSON.parse(fs.readFileSync(path.join(st.dir, 'hub.json'), 'utf8')).reports.find((r) => r.id === c).opened);
    check(`${label}: report iframe visible after leaving the list`, await page.$eval('#needs', (e) => e.hidden) && (await page.$$eval('iframe.rf', (fs) => fs.filter((f) => !f.hidden).length)) === 1);
    // live: an agent reply arrives
    execFileSync('node', [path.join(S, 'comments.mjs'), 'reply', cf, th.id, 'Also: cache the session map.'], { env: st.env });
    const toast = await page.waitForFunction(() => { const t = document.querySelector('#iui-toast.on') || document.querySelector('#toast'); return t && t.classList.contains('on') && /Claude replied on/.test(t.textContent) && t.textContent; }, null, { timeout: 6000 }).then((h) => h.jsonValue()).catch(() => '');
    check(`${label}: live reply -> count +1 and toast`, (await count()) === '1' && /Inbox audit/.test(toast), `${await count()} / ${toast}`);
    if (viewport.width >= 900) await page.click('.row.ny'); else await page.goto(BASE + '#needs');
    await page.waitForSelector('#needs .nyr[data-kind="reply"]');
    check(`${label}: no report tab selected while the list is open`, (await page.$$eval('.tab.on', (x) => x.map((t) => t.className + ' ' + t.dataset.id))).length === 0, (await page.$$eval('.tab.on', (x) => x.map((t) => t.dataset.id))).join());
    check(`${label}: sent reply text not kept as a draft`, !(await page.$$eval('#needs textarea', (x) => x.some((t) => t.value))));
    await sleep(400);
    await page.screenshot({ path: path.join(SHOTS, `lane4-${label}-live.png`) });
    // Open on a reply sends a read marker
    await page.click('#needs .nyr[data-kind="reply"] >> text=Open');
    await page.waitForFunction(() => document.querySelector('.row.ny .cnt').textContent === '0', null, { timeout: 5000 }).catch(() => {});
    check(`${label}: Open on a reply marks it read`, (await count()) === '0');
    check(`${label}: no page errors`, !errs.length, errs.join(' | '));
    await browser.close();
  } finally { srv.kill(); await sleep(200); }
}

await run('1440-light', { width: 1440, height: 900 }, 'light');
await run('2400-dark', { width: 2400, height: 1300 }, 'dark');
await run('390-light', { width: 390, height: 844 }, 'light');
console.log(results.join('\n'));
process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
