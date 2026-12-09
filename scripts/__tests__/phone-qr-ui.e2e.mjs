// Real-browser check of "Sign in on phone" in the hub (not part of `node --test`: needs Playwright).
//   PLAYWRIGHT=<path to the playwright package> node scripts/__tests__/phone-qr-ui.e2e.mjs [shotDir]
// A temp team store with the Pages app; a free port the OS gives us. 1440 light and 390 dark.
import fs from 'node:fs';
import os from 'node:os';
import './tmp-clean.mjs'; // removes this run's temp dirs on exit
import path from 'node:path';
import net from 'node:net';
import { spawn, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
let chromium; try { ({ chromium } = require(process.env.PLAYWRIGHT || 'playwright')); } catch { console.error('Playwright not found: set PLAYWRIGHT=<path to the playwright package>'); process.exit(2); }
const here = path.dirname(fileURLToPath(import.meta.url)), S = path.join(here, '..');
const SHOTS = process.argv[2] || path.join(os.tmpdir(), 'phone-qr-shots');
fs.mkdirSync(SHOTS, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'phone-qr-'));
fs.writeFileSync(path.join(tmp, 'gitconfig'), '[init]\n\tdefaultBranch = main\n[user]\n\tname = Alice Ng\n\temail = alice@example.com\n');
const ENV = { GIT_CONFIG_GLOBAL: path.join(tmp, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1', REPORT_TEAM_SYNC: 'off', REPORT_TEAM_GH: 'off', REPORT_TEAM_AGENTS: 'off', REPORT_MACHINE_ID: 'm0', REPORT_TZ: 'UTC' };
Object.assign(process.env, ENV);
const { init } = await import(path.join(S, 'team.mjs'));
const { setPages } = await import(path.join(S, 'pages.mjs'));
const { addReport } = await import(path.join(S, 'hub.mjs'));
const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const results = [];
const check = (name, ok, extra = '') => results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' - ' + extra : ''}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TOKEN = 'github_pat_11AAAAUITEST0' + 'z'.repeat(60);

async function run(label, viewport, scheme) {
  const A = fs.mkdtempSync(path.join(tmp, 'A-')), bare = fs.mkdtempSync(path.join(tmp, 'b-')), shell = fs.mkdtempSync(path.join(tmp, 's-'));
  for (const b of [bare, shell]) git(b, 'init', '-q', '--bare', '-b', 'main');
  git(A, 'init', '-q', '-b', 'main'); git(A, 'config', 'hub.pagesRepo', 'acme/reports'); git(A, 'config', 'hub.pagesHostRepo', 'acme/reports-hub');
  fs.writeFileSync(path.join(tmp, 'r.md'), '# Plan\n\nIntro.\n');
  addReport(A, path.join(tmp, 'r.md'), { title: 'Plan', owner: 'lane-a' });
  init(A, bare); setPages(A, true, 'private', { remote: shell });
  const port = await new Promise((ok) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const q = s.address().port; s.close(() => ok(q)); }); });
  const log = [];
  const srv = spawn('node', [path.join(S, 'serve-report.mjs'), '--hub', '--port', String(port)], { env: { ...process.env, REPORT_HUB_DIR: A, REPORT_DELIVER_ALLOW: '' /* this scratch hub delivers to no agent session */ }, stdio: ['ignore', 'pipe', 'pipe'] });
  srv.stdout.on('data', (d) => log.push(String(d))); srv.stderr.on('data', (d) => log.push(String(d)));
  const BASE = `http://127.0.0.1:${port}/`;
  for (let i = 0; i < 100 && !log.join('').includes(`report hub: ${BASE}`); i++) await sleep(100);
  try {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport, colorScheme: scheme });
    const errs = []; page.on('pageerror', (e) => errs.push(e.message));
    await page.goto(BASE);
    await page.waitForSelector('#phoneBtn:not([hidden])', { state: 'attached', timeout: 8000 }).catch(() => {});
    // under 600px the hub bar folds "Phone" into the ⋯ menu ("Sign in on phone"); wider, it is its own button
    const narrow = viewport.width <= 600;
    if (narrow) {
      check(`${label}: narrow: Phone is folded into ⋯, and ⋯ is on screen`, !(await page.isVisible('#phoneBtn')) && (await page.isVisible('#barMore')));
      await page.click('#barMore'); await page.click('.menu >> text=Sign in on phone');
    } else {
      check(`${label}: "Phone" button shown for a team store with Pages`, await page.isVisible('#phoneBtn'));
      await page.click('#phoneBtn');
    }
    await page.waitForSelector('#phoneBody input', { timeout: 8000 }).catch(() => {});
    const txt = await page.textContent('#phoneBody');
    check(`${label}: first time asks for a fine-grained token for the repo`, /fine-grained token for the reports repo only \(acme\/reports\)/.test(txt), txt.slice(0, 120));
    check(`${label}: link to GitHub's new-token page`, /personal-access-tokens\/new/.test(await page.getAttribute('#phoneBody a', 'href')));
    const fields = await page.textContent('#phoneBody .pfields');
    check(`${label}: fallback field list if the pre-fill does not work`, fields.includes('Token name: report hub phone · Expiration: 90 days · Resource owner: acme · Repository access: Only select repositories → reports · Permissions → Contents: Read and write'), fields);
    // no-dialogs: the gh warning is an inline confirm on the button row (red), Esc / Cancel / 15 s = nothing saved
    page.on('dialog', (dl) => { errs.push(`browser dialog: ${dl.message()}`); dl.dismiss().catch(() => {}); });
    const noTok = async () => !(await (await fetch(BASE + 'team/phone')).json()).hasToken;
    const ghBtn = '#phoneBody button:has-text("GitHub CLI")';
    await page.click(ghBtn); await page.waitForSelector('#phoneBody .iui-line', { timeout: 8000 }).catch(() => {});
    const red = await page.$eval('#phoneBody .iui-line .iui-ok', (b) => getComputedStyle(b).backgroundColor).catch(() => '');
    check(`${label}: the gh fallback asks inline first, red "Use it anyway"`, /Use it anyway\?/.test(await page.textContent('#phoneBody .iui-line').catch(() => '')) && red === 'rgb(217, 45, 32)', red);
    await page.screenshot({ path: path.join(SHOTS, `qr-${label}-gh-confirm.png`) });
    await page.keyboard.press('Escape'); await sleep(200);
    check(`${label}: Esc cancels the gh question, dialog stays open, nothing saved`, !(await page.$('#phoneBody .iui-line')) && (await page.isVisible('#phoneDlg')) && (await noTok()));
    await page.click(ghBtn); await page.click('#phoneBody .iui-cancel'); await sleep(200);
    check(`${label}: Cancel = nothing saved`, !(await page.$('#phoneBody .iui-line')) && (await noTok()));
    await page.click(ghBtn); await page.waitForSelector('#phoneBody .iui-line'); await sleep(15600);
    check(`${label}: no answer for 15 s cancels`, !(await page.$('#phoneBody .iui-line')) && (await noTok()));
    await page.fill('#phoneBody input', TOKEN);
    await page.click('#phoneBody button:has-text("Save token")');
    await page.waitForSelector('#phoneBody .qr svg', { timeout: 8000 }).catch(() => {});
    const shown = await page.isVisible('#phoneBody .qr svg');
    check(`${label}: QR shown after saving`, shown, shown ? '' : `dialog says: ${(await page.textContent('#phoneBody')).slice(0, 200)} | toast: ${await page.textContent('#toast').catch(() => '')}`);
    if (!shown) { await page.screenshot({ path: path.join(SHOTS, `qr-${label}-fail.png`) }); await browser.close(); return; }
    const body = await page.textContent('#phoneBody');
    check(`${label}: the token never appears as text`, !body.includes('github_pat_') && !(await page.content()).includes(TOKEN));
    // honest wording: the code is a bearer link for 2 minutes (only the phone's own browser refuses a reused one)
    check(`${label}: countdown + plain warning`, /Expires in [12]:\d\d/.test(body) && /Anyone who scans this within 2 minutes gets access\. Don't share it\./.test(body) && !/works once/.test(body), body.slice(0, 200));
    const qr = await page.$eval('#phoneBody .qr svg', (s) => s.getBoundingClientRect().width);
    check(`${label}: QR big enough to scan`, qr >= 200, String(qr));
    const fit = await page.$eval('#phoneDlg .pd', (d) => d.getBoundingClientRect().right <= innerWidth && d.getBoundingClientRect().left >= 0);
    check(`${label}: dialog fits the screen`, fit);
    await page.screenshot({ path: path.join(SHOTS, `qr-${label}.png`) });
    await page.keyboard.press('Escape'); await sleep(200);
    check(`${label}: Esc closes`, await page.isHidden('#phoneDlg'));
    check(`${label}: no page errors`, !errs.length, errs.join(' | '));
    check(`${label}: token not in the server log`, !log.join('').includes(TOKEN));
    await browser.close();
  } finally { srv.kill(); }
}
await run('1440-light', { width: 1440, height: 900 }, 'light');
await run('390-dark', { width: 390, height: 844 }, 'dark');
fs.rmSync(tmp, { recursive: true, force: true });
console.log(results.join('\n'));
console.log(`shots: ${SHOTS}`);
process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
