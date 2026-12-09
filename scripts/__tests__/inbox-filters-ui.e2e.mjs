// Real-browser check of the Inbox filters + team mentions (not part of `node --test`: needs Playwright).
//   PLAYWRIGHT=<path to the playwright package> node scripts/__tests__/inbox-filters-ui.e2e.mjs [shotDir]
// Temp store + hub on a free port from the OS. The hub runs as Alice; Bob and Carol write comments as themselves.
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
const SHOTS = process.argv[2] || path.join(os.tmpdir(), 'inbox-filter-shots');
const { startHub } = await import('./hub-proc.mjs');
let BASE = ''; // set per hub: a free port from the OS, used only after the hub's own ready line
fs.mkdirSync(SHOTS, { recursive: true });
const results = [];
const check = (name, ok, extra = '') => results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' - ' + extra : ''}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const as = (name, email) => ({ REPORT_GIT_NAME: name, REPORT_GIT_EMAIL: email });
const ALICE = as('Alice Ng', 'alice@example.com');

function store() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inbox-ui-'));
  const env = { ...process.env, REPORT_HUB_DIR: dir, REPORT_TZ: 'UTC', REPORT_TEAM_GH: 'off', ...ALICE };
  const add = (name, md, ...a) => { const f = path.join(dir, name); fs.writeFileSync(f, md); return execFileSync('node', [path.join(S, 'hub.mjs'), 'add', f, ...a], { env, encoding: 'utf8' }).match(/^added (\S+)/)[1]; };
  // a comment written by someone else (their own identity), like a teammate's synced comment
  const say = (who, id, quote, text) => execFileSync('node', ['--input-type=module', '-e',
    `const {applyToFile}=await import(${JSON.stringify(path.join(S, 'comments-store.mjs'))});applyToFile(${JSON.stringify(path.join(dir, 'reports', id, 'comments.json'))},{op:'add',anchor:{quote:${JSON.stringify(quote)}},text:${JSON.stringify(text)},author:'you'})`],
  { env: { ...env, ...who } });
  return { dir, env, add, say };
}

async function run(label, viewport, scheme) {
  const st = store();
  const a = st.add('a.md', '# Rollout plan\n\nIntro text.\n\n> [!needs-you] Approve the rollout window\n', '--owner', 'lane-rollout');
  const b = st.add('b.md', '# Budget\n\nThe budget line.\n', '--owner', 'lane-budget', '--folder', 'Q4');
  st.say(as('Bob Tran', 'bob@example.com'), b, 'budget line', '@alice can you sign off?');
  st.say(as('Carol Li', 'carol@example.com'), a, 'Intro text', 'cc @alice and @bob on this');
  st.say(as('Bob Tran', 'bob@example.com'), a, 'Intro', 'for @carol only');
  const hp = await startHub(S, st.env), srv = hp.srv;
  BASE = hp.base;
  try {
    for (const id of [a, b]) {
      const r = await fetch(BASE + 'needs-you', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'opened', id }) });
      if (!r.ok) throw new Error(`setup: marking ${id} opened failed (${r.status})`); // a silent setup failure once hid behind passing checks
    }
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport, colorScheme: scheme });
    const errs = []; page.on('pageerror', (e) => errs.push(e.message));
    await page.goto(BASE + '#needs');
    await page.waitForSelector('#needs .nyf');
    await sleep(400);
    const rows = () => page.$$eval('#needs .nyr', (rs) => rs.map((r) => r.dataset.kind + ':' + r.dataset.report));
    const count = () => page.$eval('.row.ny .cnt', (e) => e.textContent);
    check(`${label}: For me = 2 mentions + 1 callout`, (await rows()).sort().join() === [`callout:${a}`, `mention:${a}`, `mention:${b}`].sort().join(), (await rows()).join());
    check(`${label}: badge = For me count`, (await count()) === '3', await count());
    const meta = await page.textContent(`#needs .nyr[data-kind="mention"][data-report="${b}"] .meta`);
    check(`${label}: mention row names who tagged`, /Bob Tran/.test(meta), meta);
    await page.screenshot({ path: path.join(SHOTS, `inbox-${label}-forme.png`) });
    await page.click('.nyf .chip[data-type="mention"]'); await sleep(400);
    check(`${label}: type filter`, (await rows()).every((r) => r.startsWith('mention:')) && (await rows()).length === 2, (await rows()).join());
    await page.selectOption('.nyf select[data-f="person"]', 'bob'); await sleep(400);
    check(`${label}: person filter`, (await rows()).join() === `mention:${b}`, (await rows()).join());
    check(`${label}: badge unchanged by filters`, (await count()) === '3', await count());
    await page.reload(); await page.waitForSelector('#needs .nyf'); await sleep(400);
    check(`${label}: filters kept after reload`, (await rows()).join() === `mention:${b}` && (await page.$eval('.nyf select[data-f="person"]', (s) => s.value)) === 'bob');
    await page.selectOption('.nyf select[data-f="person"]', ''); await page.click('.nyf .chip[data-type="all"]'); await sleep(300);
    const fid = await page.$eval('.nyf select[data-f="folder"] option:nth-child(2)', (o) => o.value).catch(() => '');
    await page.selectOption('.nyf select[data-f="folder"]', fid); await sleep(400);
    check(`${label}: folder filter`, (await rows()).join() === `mention:${b}`, (await rows()).join());
    await page.selectOption('.nyf select[data-f="folder"]', ''); await sleep(300);
    await page.click('.nyf .seg .btn[data-scope="all"]'); await sleep(400);
    const team = await rows();
    check(`${label}: Everyone shows the mention for Carol too`, team.filter((r) => r.startsWith('mention:')).length === 3, team.join());
    await page.screenshot({ path: path.join(SHOTS, `inbox-${label}-team.png`) });
    await page.click('.nyf .seg .btn[data-scope="me"]'); await sleep(300);
    const openBtn = page.locator(`#needs .nyr[data-kind="mention"][data-report="${b}"] .btn`, { hasText: 'Open' });
    await openBtn.click(); await sleep(800);
    check(`${label}: opening a mention marks it read`, (await count()) === '2', await count());
    if (viewport.width < 900) { await page.click('#sideBtn'); await sleep(350); }
    await page.click('.row.ny'); await sleep(500);
    const tight = await page.$$eval('.nyf .chip, .nyf select, .nyf .seg .btn', (xs) => xs.filter((x) => x.getBoundingClientRect().height < (innerWidth < 900 ? 40 : 32)).length);
    check(`${label}: filter controls tall enough`, tight === 0, String(tight));
    const wide = await page.evaluate(() => document.querySelector('#needs').scrollWidth <= document.querySelector('#needs').clientWidth + 1);
    check(`${label}: no sideways scroll`, wide);
    check(`${label}: no page errors`, !errs.length, errs.join(' | '));
    await browser.close();
  } finally { srv.kill(); fs.rmSync(st.dir, { recursive: true, force: true }); }
}

await run('1440-light', { width: 1440, height: 900 }, 'light');
await run('390-dark', { width: 390, height: 844 }, 'dark');
console.log(results.join('\n'));
console.log(`shots: ${SHOTS}`);
process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
