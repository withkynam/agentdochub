// Real-browser check of the PRIVATE Pages app shell (not part of `node --test`: needs Playwright).
//   PLAYWRIGHT=<path to the playwright package> node scripts/__tests__/shell-ui.e2e.mjs [shotDir]
// The built shell is served by a tiny static server on a free port; https://api.github.com is answered by
// fake-github.mjs over a local bare repo (routed inside the browser). Real clicks and typing; 390 dark + 1440 light
// (+ 2400 dark for the list). Prints PASS/FAIL lines; exit 1 on any FAIL.
import fs from 'node:fs';
import os from 'node:os';
import './tmp-clean.mjs'; // removes this run's temp dirs on exit
import path from 'node:path';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
let chromium; try { ({ chromium } = require(process.env.PLAYWRIGHT || 'playwright')); } catch { console.error('Playwright not found: set PLAYWRIGHT=<path to the playwright package>'); process.exit(2); }
const here = path.dirname(fileURLToPath(import.meta.url)), S = path.join(here, '..');
const SHOTS = process.argv[2] || path.join(os.tmpdir(), 'shell-shots');
fs.mkdirSync(SHOTS, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shell-ui-'));
fs.writeFileSync(path.join(tmp, 'gitconfig'), '[init]\n\tdefaultBranch = main\n[user]\n\tname = Alice Ng\n\temail = alice@example.com\n');
Object.assign(process.env, { GIT_CONFIG_GLOBAL: path.join(tmp, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1', REPORT_TEAM_SYNC: 'off', REPORT_TEAM_GH: 'off', REPORT_TEAM_AGENTS: 'off', REPORT_MACHINE_ID: 'm0', REPORT_TZ: 'UTC' });
const { init, sync } = await import(path.join(S, 'team.mjs'));
const { buildSite } = await import(path.join(S, 'pages.mjs'));
const { addReport } = await import(path.join(S, 'hub.mjs'));
const { applyToFile: comment } = await import(path.join(S, 'comments-store.mjs'));
const { freePort } = await import('./hub-proc.mjs');
const { fakeGitHub } = await import('./fake-github.mjs');
const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const results = [];
const check = (name, ok, extra = '') => results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' - ' + extra : ''}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TOKEN = 'github_pat_11SHELLTEST0' + 'q'.repeat(60);
const PNG = Buffer.from('89504e470d0a1a0a0000000d494844520000000400000004080200000026930929000000154944415478da63f8cfc0f09f818181e13f030003fd0afd66f7b8530000000049454e44ae426082', 'hex');

// a team store with one report (image + a comment that @mentions octo, the signed-in GitHub user)
const A = path.join(tmp, 'A'), bare = path.join(tmp, 'remote.git');
fs.mkdirSync(A); fs.mkdirSync(bare);
git(bare, 'init', '-q', '--bare', '-b', 'main'); git(A, 'init', '-q', '-b', 'main'); git(A, 'config', 'hub.pagesRepo', 'acme/reports');
fs.writeFileSync(path.join(tmp, 'chart.png'), PNG);
fs.writeFileSync(path.join(tmp, 'r.md'), '# Quokka Plan\n\nIntro line with a picture.\n\n![the chart](chart.png)\n\n## Risks\n\nSome risk here.\n');
const id = addReport(A, path.join(tmp, 'r.md'), { title: 'Quokka Plan', owner: 'lane-a' });
comment(path.join(A, 'reports', id, 'comments.json'), { op: 'add', anchor: { quote: 'Some risk' }, text: '@octo can you check the risk?', author: 'you' });
init(A, bare);
await sync(A);
const site = path.join(tmp, 'site');
await buildSite(A, site, { repo: 'acme/reports', mode: 'private' });
const gh = fakeGitHub(bare, tmp);

// static server for the site under /reports-hub/ (like GitHub Pages)
const TYPES = { '.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript', '.json': 'application/json' };
const port = await freePort();
const srv = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  let p = decodeURIComponent(u.pathname.replace(/^\/reports-hub\/?/, '')) || 'index.html';
  const f = path.join(site, p);
  if (!f.startsWith(site) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end('not found'); }
  // like GitHub Pages: every file is sent with Access-Control-Allow-Origin: * (the sandboxed report frame has an
  // opaque origin, so its module imports are CORS requests)
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream', 'access-control-allow-origin': '*' });
  res.end(fs.readFileSync(f));
});
await new Promise((r) => srv.listen(port, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${port}/reports-hub/`;
const requests = [];
let mode = 'ok'; // 'ok' | 'offline' | 'bad-token'

async function newPage(browser, viewport, scheme) {
  const ctx = await browser.newContext({ viewport, colorScheme: scheme, hasTouch: viewport.width < 900 });
  await ctx.route('https://api.github.com/**', async (route) => {
    const r = route.request();
    requests.push({ url: r.url(), method: r.method(), body: r.postData() || '' });
    if (mode === 'offline') return route.abort('internetdisconnected');
    const h = r.headers();
    if (mode === 'bad-token' || h.authorization === 'Bearer bad') return route.fulfill({ status: 401, contentType: 'application/json', body: '{"message":"Bad credentials"}' });
    try {
      const out = await gh.fetch(r.url(), { method: r.method(), headers: h, body: r.postData() || undefined });
      const body = Buffer.from(await out.arrayBuffer());
      const headers = {}; out.headers.forEach((v, k) => { headers[k] = v; });
      return await route.fulfill({ status: out.status, headers: { ...headers, 'access-control-allow-origin': '*' }, body });
    } catch (e) { // a fake-GitHub failure must show, never leave the request hanging
      requests.push({ url: r.url(), method: 'ERROR', body: String(e && e.message) });
      return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ message: String(e && e.message) }) }).catch(() => {});
    }
  });
  // GitHub avatars: a local face image (no network)
  await ctx.route('https://avatars.githubusercontent.com/**', (route) => route.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" fill="#2f9e75"/><circle cx="20" cy="16" r="7" fill="#f3d2b5"/></svg>' }));
  const page = await ctx.newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  return { ctx, page, errs };
}
const shot = async (page, name) => { const f = path.join(SHOTS, `${name}.png`); await page.screenshot({ path: f }); return f; };
// no browser dialogs: the token goes into the inline field that replaces the button
const signIn = async (page, token = TOKEN) => { await page.click('#signin'); await page.fill('#signinBox input', token); await page.click('#signinBox .iui-ok'); await page.waitForLoadState('load'); };
// Sign out is an inline confirm in place of the button
const signOut = async (page) => { await page.click('#signout'); await page.click('.iui-line .iui-ok'); await page.waitForLoadState('load'); };

async function run(label, viewport, scheme) {
  const browser = await chromium.launch();
  const { ctx, page, errs } = await newPage(browser, viewport, scheme);
  const L = label;
  page.on('dialog', (dl) => { errs.push(`browser dialog: ${dl.message()}`); dl.dismiss().catch(() => {}); }); // none allowed
  // 1. cold open, signed out: only the gate, no report content
  await page.goto(BASE);
  await page.waitForSelector('#signin');
  const gate = await page.textContent('#gate');
  check(`${L}: signed out shows only the sign-in gate`, /fine-grained token/.test(gate) && (await page.textContent('#repo')) === 'acme/reports' && !(await page.content()).includes('Quokka'), gate.slice(0, 80));
  check(`${L}: Sign out hidden when signed out`, await page.isHidden('#signout'));
  await shot(page, `${L}-01-gate`);
  // 1b. no-dialogs: the token field opens inline; Cancel and Esc put the button back, nothing saved
  await page.click('#signin');
  check(`${L}: Sign in opens an inline token field (password)`, (await page.getAttribute('#signinBox input', 'type')) === 'password' && !(await page.isVisible('#signin')));
  await shot(page, `${L}-01b-token-field`);
  await page.click('#signinBox .iui-cancel');
  check(`${L}: Cancel puts the button back`, await page.isVisible('#signin'));
  await page.click('#signin'); await page.fill('#signinBox input', 'typed'); await page.keyboard.press('Escape');
  check(`${L}: Esc cancels, nothing kept`, (await page.isVisible('#signin')) && (await page.evaluate(() => localStorage.getItem('hub.gh.token'))) === null);
  // 2. a wrong token: plain words, still at the gate, token not kept
  await signIn(page, 'bad');
  await page.waitForFunction(() => document.querySelector('#msg').textContent.length > 0, null, { timeout: 8000 }).catch(() => {});
  const bad = await page.textContent('#msg');
  check(`${L}: a refused token says what to do`, /did not accept this token.*Make a new fine-grained token/.test(bad) && !/\b401\b|GitHub ref/.test(bad), bad);
  check(`${L}: a refused token is not kept`, (await page.evaluate(() => localStorage.getItem('hub.gh.token'))) === null);
  await shot(page, `${L}-02-bad-token`);
  // 3. sign in with a good token (paste): tabs + mention of me
  await signIn(page);
  await page.waitForSelector('#list a[href^="r.html"]', { timeout: 10000 }).catch(() => {});
  await page.waitForSelector('#list h2', { timeout: 10000 }).catch(() => {}); // mentions load just after the tabs
  const list = await page.textContent('#list');
  check(`${L}: signed in lists the reports`, /Quokka Plan/.test(list), list.slice(0, 100));
  check(`${L}: my mention shows with a badge`, /Mentions\s*1/.test(list) && /can you check the risk/.test(list));
  check(`${L}: phone note + Sign out shown`, (await page.isVisible('#phoneNote')) && (await page.isVisible('#signout')));
  await shot(page, `${L}-03-list`);
  // 4. open the report: content + the private image through the API
  await page.click(`#list a[href="r.html?id=${id}"]`);
  // the report runs in a sandboxed frame (no same origin: it cannot read the token)
  const rf = async () => { await page.waitForSelector('#report-frame', { timeout: 10000 }).catch(() => {}); const h = await page.$('#report-frame'); return h ? h.contentFrame() : page.mainFrame(); };
  let F = await rf();
  await F.waitForSelector('text=Intro line with a picture', { timeout: 10000 }).catch(() => {});
  check(`${L}: the report opens from the private repo`, await F.isVisible('text=Some risk here'));
  const sandbox = await page.$eval('#report-frame', (f) => f.getAttribute('sandbox')).catch(() => '');
  const frameTok = await F.evaluate(() => { try { return localStorage.getItem('hub.gh.token'); } catch (e) { return 'blocked:' + e.name; } });
  check(`${L}: the report frame is sandboxed without same origin and cannot read the token`, /allow-scripts/.test(sandbox) && !/allow-same-origin/.test(sandbox) && frameTok !== TOKEN, `${sandbox} | ${frameTok}`);
  await F.waitForFunction(() => { const i = document.querySelector('img[data-hub-asset]'); return i && i.complete && i.naturalWidth > 0; }, null, { timeout: 8000 }).catch(() => {});
  const img = await F.$eval('img[data-hub-asset]', (i) => ({ src: i.src.slice(0, 5), w: i.naturalWidth })).catch(() => ({}));
  check(`${L}: the report image loads through the API`, img.src === 'blob:' && img.w > 0, JSON.stringify(img));
  await shot(page, `${L}-04-report`);
  // 5. reply in the thread by clicking and typing (desktop: the comments column is on screen)
  if (!(viewport.width < 900)) {
    const before = gh.log.filter((x) => x.method === 'PUT').length;
    await F.click('button.rlink');
    const ta = F.locator('.rin textarea[placeholder="Reply…"]').first();
    await ta.fill('Checked from the web app');
    const send = F.locator('.rin button.pri', { hasText: 'Reply' }).first();
    await send.dblclick(); // double click on purpose: still one op
    await F.waitForFunction(() => /Saved/.test((document.querySelector('#hub-gh-bar .msg') || {}).textContent || ''), null, { timeout: 10000 }).catch(() => {});
    await sleep(800);
    const puts = gh.log.filter((x) => x.method === 'PUT').length - before;
    check(`${L}: reply saved to the repo as one op file (double click = one)`, puts === 1, `${puts} PUT`);
    check(`${L}: bar says it is saved`, /Saved — on GitHub now/.test(await F.textContent('#hub-gh-bar .msg')));
    check(`${L}: the reply shows in the thread`, await F.isVisible('text=Checked from the web app'));
    // who-did-what: a teammate's comment shows the teammate, my own web reply shows "You"
    const authors = await F.$$eval('.who', (w) => w.map((x) => x.textContent.trim()));
    check(`${L}: a teammate's comment shows their name (not "You"); my reply shows "You"`, authors.includes('Alice Ng') && authors.includes('You') && authors.filter((a) => a === 'You').length === 1, JSON.stringify(authors));
    await shot(page, `${L}-05-replied`);
  }
  // 6. back button -> the list again
  await page.goBack(); await page.waitForSelector('#list a[href^="r.html"]', { timeout: 10000 }).catch(() => {});
  check(`${L}: back returns to the list`, await page.isVisible(`#list a[href="r.html?id=${id}"]`));
  // 7. deep link straight to a report (cold), signed in
  await page.goto(`${BASE}r.html?id=${id}`);
  F = await rf();
  await F.waitForSelector('text=Some risk here', { timeout: 10000 }).catch(() => {});
  check(`${L}: a cold deep link opens the report`, await F.isVisible('text=Some risk here'));
  const barMsg = await F.textContent('#hub-gh-bar .msg');
  check(`${L}: signed in, the bar never says "Read-only." (loading, then live)`, !/Read-only/.test(barMsg), barMsg);
  // (each fake-GitHub request runs git; on a busy machine the live load can take 10-20 s)
  await F.waitForFunction(() => /· live$/.test((document.querySelector('#hub-gh-bar .msg') || {}).textContent || ''), null, { timeout: 30000 }).catch(() => {});
  check(`${L}: the live version loads (comments in)`, /Signed in as octo · live/.test(await F.textContent('#hub-gh-bar .msg')), `${await F.textContent('#hub-gh-bar .msg')} | last requests: ${requests.slice(-6).map((r) => r.method + ' ' + r.url.replace('https://api.github.com', '')).join(' ; ')}`);
  // 7b. Sign out from the report's bar (inside the frame): inline (red), Cancel / Esc keep you in; confirm makes the
  //     shell forget the token and go back to its sign-in screen
  const barBtn = '#hub-gh-bar .signin', tok = () => page.evaluate(() => localStorage.getItem('hub.gh.token'));
  await F.waitForFunction(() => /Sign out/.test((document.querySelector('#hub-gh-bar .signin') || {}).textContent || ''), null, { timeout: 8000 }).catch(() => {});
  await F.click(barBtn);
  const barRed = await F.$eval('#hub-gh-bar .iui-ok', (b) => getComputedStyle(b).backgroundColor).catch(() => '');
  check(`${L}: report bar Sign out asks inline, red button`, /Sign out\? This browser forgets your GitHub token\./.test(await F.textContent('#hub-gh-bar').catch(() => '')) && barRed === 'rgb(217, 45, 32)', barRed);
  await shot(page, `${L}-07b-bar-signout-confirm`);
  await F.click('#hub-gh-bar .iui-cancel');
  check(`${L}: report bar Sign out - Cancel keeps you signed in`, (await tok()) === TOKEN && /Sign out/.test(await F.textContent(barBtn)));
  await F.click(barBtn); await page.keyboard.press('Escape');
  check(`${L}: report bar Sign out - Esc keeps you signed in`, (await tok()) === TOKEN && !(await F.$('#hub-gh-bar .iui-line')));
  await F.click(barBtn); await F.click('#hub-gh-bar .iui-ok');
  await page.waitForSelector('#signin', { timeout: 8000 }).catch(() => {});
  check(`${L}: report bar Sign out - confirmed: token gone, back at the sign-in screen`, !(await tok()) && (await page.isVisible('#signin')));
  await shot(page, `${L}-07c-bar-signed-out`);
  await signIn(page); await page.waitForSelector('#list a[href^="r.html"]', { timeout: 10000 }).catch(() => {});
  check(`${L}: signing in again works`, (await tok()) === TOKEN);
  // 8. a report that is not in the repo: plain words + a way back
  await page.goto(`${BASE}r.html?id=gone-1234`);
  await page.waitForSelector('#msg.err', { timeout: 8000 }).catch(() => {});
  const gone = await page.textContent('#msg');
  check(`${L}: a missing report says so, with a link back`, /not in the repo any more/.test(gone) && (await page.isVisible('#msg a[href="./"]')), gone);
  // 9. offline: plain words, still signed in
  mode = 'offline';
  await page.goto(BASE); await page.waitForSelector('#msg.err', { timeout: 8000 }).catch(() => {});
  const off = await page.textContent('#msg');
  check(`${L}: offline says so and keeps you signed in`, /Can't reach GitHub/.test(off) && (await page.evaluate(() => localStorage.getItem('hub.gh.token'))) === TOKEN, off);
  check(`${L}: offline shows one Reload button, no sign-in form`, (await page.isVisible('#reload')) && !(await page.isVisible('#signin')));
  await shot(page, `${L}-09-offline`);
  mode = 'ok';
  // 10. Sign out
  await page.goto(BASE); await page.waitForSelector('#signout:not([hidden])', { timeout: 8000 }).catch(() => {});
  // no-dialogs: Sign out asks inline (red button); Cancel, Esc and ~6 s of no answer keep you signed in
  await page.click('#signout');
  const red = await page.$eval('.iui-line .iui-ok', (b) => getComputedStyle(b).backgroundColor).catch(() => '');
  check(`${L}: Sign out asks inline, with a red Sign out button`, /Sign out\?/.test(await page.textContent('.iui-line')) && red === 'rgb(217, 45, 32)', red);
  await shot(page, `${L}-10-signout-confirm`);
  await page.click('.iui-line .iui-cancel');
  check(`${L}: Cancel keeps you signed in`, (await page.isVisible('#signout')) && (await page.evaluate(() => localStorage.getItem('hub.gh.token'))) === TOKEN);
  await page.click('#signout'); await page.keyboard.press('Escape');
  check(`${L}: Esc keeps you signed in`, (await page.isVisible('#signout')) && !(await page.$('.iui-line')));
  await page.click('#signout'); await page.waitForTimeout(6500);
  check(`${L}: no answer for 6 s cancels`, (await page.isVisible('#signout')) && !(await page.$('.iui-line')) && (await page.evaluate(() => localStorage.getItem('hub.gh.token'))) === TOKEN);
  await signOut(page); await page.waitForSelector('#signin');
  check(`${L}: Sign out clears the token and shows the gate`, (await page.evaluate(() => localStorage.getItem('hub.gh.token'))) === null && (await page.isVisible('#signin')) && !(await page.content()).includes('Quokka'));
  // 11. a deep link to a report while signed out -> the gate
  await page.goto(`${BASE}r.html?id=${id}`); await page.waitForSelector('#signin', { timeout: 8000 }).catch(() => {});
  check(`${L}: a report link while signed out goes to the gate`, (await page.isVisible('#signin')) && !(await page.content()).includes('Some risk here'));
  // 12-14. QR links: fresh -> signed in + fragment gone; same link again -> refused; old -> refused
  const nonce = Math.random().toString(16).slice(2, 18).padEnd(16, '0');
  const link = `${BASE}#t=${encodeURIComponent(TOKEN)}&ts=${Date.now()}&n=${nonce}`;
  await page.goto(link); await page.waitForSelector('#list a[href^="r.html"]', { timeout: 10000 }).catch(() => {});
  check(`${L}: QR link signs in and clears the address bar`, (await page.isVisible(`#list a[href="r.html?id=${id}"]`)) && !page.url().includes('#') && (await page.isVisible('#phoneNote')), page.url());
  await shot(page, `${L}-12-qr-signed-in`);
  await signOut(page); await page.waitForSelector('#signin');
  await page.goto(link); await page.waitForSelector('#msg.err', { timeout: 8000 }).catch(() => {});
  check(`${L}: the same QR link twice is refused`, /already used on this phone/.test(await page.textContent('#msg')) && !page.url().includes('#t='));
  await page.goto(`${BASE}#t=${encodeURIComponent(TOKEN)}&ts=${Date.now() - 5 * 60000}&n=${nonce.split('').reverse().join('')}`);
  await page.waitForSelector('#msg.err', { timeout: 8000 }).catch(() => {});
  check(`${L}: an old QR link is refused`, /expired/.test(await page.textContent('#msg')));
  await shot(page, `${L}-14-qr-expired`);
  const wire = requests.map((r) => `${r.url} ${r.body}`).join('\n');
  check(`${L}: no request ever carries the QR fragment or the token in a URL/body`, !wire.includes('#t=') && !wire.includes(nonce) && !wire.includes(TOKEN));
  const wide = await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
  check(`${L}: no sideways scroll`, wide);
  check(`${L}: no page errors`, !errs.length, errs.join(' | '));
  await ctx.close(); await browser.close();
}

try {
  for (const [label, vp, scheme] of [['1440-light', { width: 1440, height: 900 }, 'light'], ['390-dark', { width: 390, height: 844 }, 'dark']]) {
    try { await run(label, vp, scheme); } catch (e) { check(`${label}: run finished`, false, String(e.message).split('\n')[0]); }
  }
  // the list at 2400 dark (layout)
  const browser = await chromium.launch();
  const { ctx, page } = await newPage(browser, { width: 2400, height: 1300 }, 'dark');
  await page.goto(BASE); await signIn(page); await page.waitForSelector('#list a[href^="r.html"]', { timeout: 10000 }).catch(() => {});
  check('2400-dark: list readable, centred column', (await page.$eval('main', (m) => m.getBoundingClientRect().width)) <= 760);
  await shot(page, '2400-dark-list');
  await ctx.close(); await browser.close();
} finally { srv.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
console.log(results.join('\n'));
console.log(`shots: ${SHOTS}`);
process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
