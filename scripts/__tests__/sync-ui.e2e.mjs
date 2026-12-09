// Real-browser check of the team sync UI in the hub: the Sync button, its ahead / behind / error dot, plain-words
// errors, a double click, and sync-on-focus.
//   PLAYWRIGHT=<path to playwright> node scripts/__tests__/sync-ui.e2e.mjs [shotDir]
// Two clones of a local bare repo: A runs the hub (scratch store, free port), B is a teammate driven in this process.
// No GitHub, no network. 1440 light + 390 dark.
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
const SHOTS = process.argv[2] || path.join(os.tmpdir(), 'sync-ui-shots');
fs.mkdirSync(SHOTS, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sync-ui-'));
fs.writeFileSync(path.join(tmp, 'gitconfig'), '[init]\n\tdefaultBranch = main\n');
process.env.GIT_CONFIG_GLOBAL = path.join(tmp, 'gitconfig');
process.env.GIT_CONFIG_NOSYSTEM = '1';
process.env.REPORT_TEAM_GH = 'off'; process.env.REPORT_TEAM_AGENTS = 'off'; process.env.REPORT_MACHINE_ID = 'm-test';
const { startHub } = await import('./hub-proc.mjs');
const { init, join, sync } = await import('../team.mjs');
const { addReport } = await import('../hub.mjs');
const { paths } = await import('../hub-store.mjs');
const { applyToFile: comment, load: loadComments } = await import('../comments-store.mjs');
const results = [];
const check = (name, ok, extra = '') => { results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' - ' + extra : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const anchor = { quote: 'Some risk' };
let n = 0;
async function pair() {
  const root = path.join(tmp, `p${++n}`), bare = path.join(root, 'remote.git'), A = path.join(root, 'A'), B = path.join(root, 'B');
  fs.mkdirSync(bare, { recursive: true }); git(bare, 'init', '-q', '--bare', '-b', 'main');
  fs.mkdirSync(A); git(A, 'init', '-q', '-b', 'main'); git(A, 'config', 'user.name', 'Alice Ng'); git(A, 'config', 'user.email', 'alice@example.com');
  const md = path.join(root, 'r.md'); fs.writeFileSync(md, '# Plan\n\nSome risk here.\n');
  const id = addReport(A, md, { title: 'Plan', author: 'lane-a' });
  init(A, bare);
  await join(bare, { dir: B, configure: false });
  git(B, 'config', 'user.name', 'Bob Tran'); git(B, 'config', 'user.email', 'bob@example.com');
  return { root, bare, A, B, id, cf: (d) => path.join(paths(d).report(id), 'comments.json') };
}
const texts = (f) => loadComments(f).threads.map((t) => t.messages[0].text).sort();
const cls = (page) => page.$eval('#syncBtn', (b) => ({ ahead: b.classList.contains('ahead'), behind: b.classList.contains('behind'), err: b.classList.contains('err'), hidden: b.hidden, title: b.title, dot: getComputedStyle(b.querySelector('.sdot2')).backgroundColor }));

async function run(label, viewport, scheme) {
  const L = label, phone = viewport.width < 900;
  const browser = await chromium.launch();
  try {
    // ---- hub 1: auto-sync off, so every state stays put while we look at it ----
    {
      const p = await pair();
      const env = { ...process.env, REPORT_HUB_DIR: p.A, REPORT_TZ: 'UTC', REPORT_NO_AUTOSTART: '1', REPORT_TEAM_SYNC: 'off' };
      const h = await startHub(S, env);
      const page = await browser.newPage({ viewport, colorScheme: scheme }); page.setDefaultTimeout(8000);
      const errs = []; page.on('pageerror', (e) => errs.push(e.message)); page.on('dialog', (d) => { errs.push('dialog'); d.dismiss().catch(() => {}); });
      const open = async () => { await page.goto(h.base); await page.waitForSelector('#syncBtn:not([hidden])'); await sleep(300); };
      await open();
      let c = await cls(page);
      check(`${L}: Sync button shown for a team store, green dot, nothing to send or get`, !c.hidden && !c.ahead && !c.behind && !c.err && c.dot === 'rgb(47, 158, 117)', JSON.stringify(c));
      check(`${L}: the button says what it does on hover`, /Team sync/.test(c.title) && /Syncs every 30 s/.test(c.title), c.title);
      await page.screenshot({ path: path.join(SHOTS, `${L}-sync-idle.png`) });
      // a local change -> "1 to send", amber dot
      comment(p.cf(p.A), { op: 'add', anchor, text: 'from A', author: 'you' });
      await open();
      c = await cls(page);
      check(`${L}: a local change shows "to send" (amber dot)`, c.ahead && c.dot !== 'rgb(47, 158, 117)' && /to send/.test(c.title), JSON.stringify(c));
      await page.screenshot({ path: path.join(SHOTS, `${L}-sync-ahead.png`) });
      // click Sync: pushed, back to green, toast; the teammate gets it
      await page.click('#syncBtn');
      await page.waitForFunction(() => /Synced/.test((document.querySelector('#iui-toast') || {}).textContent || ''), null, { timeout: 15000 }).catch(() => {});
      c = await cls(page);
      check(`${L}: Sync pushes it: green again, "Synced"`, !c.ahead && !c.err && /Synced/.test(await page.textContent('#iui-toast').catch(() => '')), JSON.stringify(c));
      await sync(p.B);
      check(`${L}: the teammate gets it after their sync`, texts(p.cf(p.B)).includes('from A'));
      // the teammate pushes -> after a fetch the hub shows "to get"; Sync pulls it in
      comment(p.cf(p.B), { op: 'add', anchor, text: 'from B', author: 'you' });
      await sync(p.B);
      git(p.A, 'fetch', '-q', 'origin');
      await open();
      c = await cls(page);
      check(`${L}: a teammate's push shows "to get"`, c.behind && /to get/.test(c.title), JSON.stringify(c));
      await page.screenshot({ path: path.join(SHOTS, `${L}-sync-behind.png`) });
      await page.click('#syncBtn');
      await page.waitForFunction(() => !document.querySelector('#syncBtn').classList.contains('behind'), null, { timeout: 15000 }).catch(() => {});
      check(`${L}: Sync pulls the teammate's comment in`, texts(p.cf(p.A)).includes('from B') && !(await cls(page)).behind);
      // double click: one run, one commit at most
      comment(p.cf(p.A), { op: 'add', anchor, text: 'double', author: 'you' });
      const before = Number(git(p.A, 'rev-list', '--count', 'HEAD'));
      await open();
      await page.dblclick('#syncBtn');
      await sleep(2500);
      const made = Number(git(p.A, 'rev-list', '--count', 'HEAD')) - before;
      check(`${L}: double click on Sync = one commit`, made === 1, `${made} commits`);
      // offline: red dot + plain words, nothing lost
      git(p.A, 'remote', 'set-url', 'origin', path.join(p.root, 'nowhere.git'));
      comment(p.cf(p.A), { op: 'add', anchor, text: 'offline', author: 'you' });
      await sleep(2500); // let the live "New comment" toast for that change come and go first
      await page.click('#syncBtn');
      await page.waitForFunction(() => /Sync problem/.test((document.querySelector('#iui-toast') || {}).textContent || ''), null, { timeout: 15000 }).catch(() => {});
      const toast = await page.textContent('#iui-toast').catch(() => '');
      c = await cls(page);
      check(`${L}: offline shows a red dot and plain words (no git text)`, c.err && /Can't reach the team repo/.test(toast) && !/fatal|git/i.test(toast) && c.dot === 'rgb(192, 57, 43)', `${toast} | ${JSON.stringify(c)}`);
      check(`${L}: offline keeps the change here`, texts(p.cf(p.A)).includes('offline'));
      await page.screenshot({ path: path.join(SHOTS, `${L}-sync-offline.png`) });
      git(p.A, 'remote', 'set-url', 'origin', p.bare);
      await page.click('#syncBtn');
      await page.waitForFunction(() => !document.querySelector('#syncBtn').classList.contains('err'), null, { timeout: 15000 }).catch(() => {});
      check(`${L}: back online, Sync clears the error`, !(await cls(page)).err);
      const wide = await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
      check(`${L}: no sideways scroll`, wide);
      if (phone) { const b = await page.$eval('#syncBtn', (x) => x.getBoundingClientRect()); check(`${L}: Sync button is on screen at phone size`, b.right <= viewport.width && b.width > 0, JSON.stringify(b)); }
      check(`${L}: no page errors / dialogs (manual sync)`, !errs.length, errs.join(' | '));
      await page.close(); h.stop();
    }
    // ---- hub 2: auto-sync on: coming back to the tab syncs (sync-on-focus) ----
    {
      const p = await pair();
      const env = { ...process.env, REPORT_HUB_DIR: p.A, REPORT_TZ: 'UTC', REPORT_NO_AUTOSTART: '1' };
      delete env.REPORT_TEAM_SYNC;
      const h = await startHub(S, env);
      const ctx = await browser.newContext({ viewport, colorScheme: scheme });
      const page = await ctx.newPage(); page.setDefaultTimeout(8000);
      const errs = []; page.on('pageerror', (e) => errs.push(e.message));
      const nowCalls = []; page.on('request', (r) => { if (/\/team\/sync-now$/.test(r.url())) nowCalls.push(Date.now()); });
      await page.goto(h.base); await page.waitForSelector('#syncBtn:not([hidden])');
      await sleep(11000); // past the 10 s minimum gap after the start-up sync
      comment(p.cf(p.B), { op: 'add', anchor, text: 'while you were away', author: 'you' });
      await sync(p.B);
      // the user switches to another tab, then comes back
      const other = await ctx.newPage(); await other.goto('about:blank'); await other.bringToFront(); await sleep(300);
      await page.bringToFront();
      // headless Chromium never hides a tab or moves OS focus, so the OS "window got focus" signal is sent here;
      // everything after it (the hub's sync-now call, the pull, the repaint) is the real code path
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
      for (let i = 0; i < 40 && !texts(p.cf(p.A)).includes('while you were away'); i++) await sleep(250);
      check(`${L}: coming back to the tab syncs (sync-now called)`, nowCalls.length >= 1, `${nowCalls.length} calls`);
      check(`${L}: and the teammate's comment arrives`, texts(p.cf(p.A)).includes('while you were away'));
      check(`${L}: no page errors (focus sync)`, !errs.length, errs.join(' | '));
      await ctx.close(); h.stop();
    }
  } finally { await browser.close(); }
}

for (const [label, vp, scheme] of [['1440-light', { width: 1440, height: 900 }, 'light'], ['390-dark', { width: 390, height: 844 }, 'dark']]) {
  try { await run(label, vp, scheme); } catch (e) { check(`${label}: run finished`, false, String(e.message).split('\n')[0]); }
}
console.log(results.join('\n'));
console.log(`shots: ${SHOTS}`);
process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
