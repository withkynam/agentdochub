// Real-browser check of the contributor avatar grid in the hub sidebar (not part of `node --test`: needs Playwright).
//   PLAYWRIGHT=<path to the playwright package> node scripts/__tests__/people-grid-ui.e2e.mjs [shotDir]
// Temp stores + a hub on a free port from the OS. 1 person (a local store: just me), 3 and 12 people (a team store with
// presence files and reports owned by different people). 1440 light and 390 dark.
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
const SHOTS = process.argv[2] || path.join(os.tmpdir(), 'people-grid-shots');
const { startHub } = await import('./hub-proc.mjs');
let BASE = ''; // set per hub: a free port from the OS, used only after the hub's own ready line
fs.mkdirSync(SHOTS, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'people-grid-'));
const gcfg = path.join(tmp, 'gitconfig');
fs.writeFileSync(gcfg, '[init]\n\tdefaultBranch = main\n[user]\n\tname = Alice Ng\n\temail = alice@example.com\n');
const ENV = { GIT_CONFIG_GLOBAL: gcfg, GIT_CONFIG_NOSYSTEM: '1', REPORT_TEAM_SYNC: 'off', REPORT_TEAM_GH: 'off', REPORT_TEAM_AGENTS: 'off', REPORT_MACHINE_ID: 'm0', REPORT_TZ: 'UTC' };
Object.assign(process.env, ENV);
const { addReport } = await import(path.join(S, 'hub.mjs'));
const { hubOp } = await import(path.join(S, 'hub-store.mjs'));
const { init } = await import(path.join(S, 'team.mjs'));
const results = [];
const check = (name, ok, extra = '') => results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' - ' + extra : ''}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
// a recognisable photo stand-in (face on a coloured disc), a broken avatar URL and an empty (0 x 0) image
const AV = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" fill="#7b5cd6"/><circle cx="20" cy="16" r="7" fill="#f3d2b5"/><rect x="9" y="26" width="22" height="14" rx="7" fill="#f3d2b5"/></svg>');
const BROKEN = 'data:image/png;base64,AAAA';
const EMPTY = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="0" height="0"/>');
const avatarFor = (i) => (i === 1 ? AV : i === 2 ? BROKEN : i === 3 ? EMPTY : null);

// n people: Alice (me) + n-1 others. Reports: 2 per person among the first 3; "Q4" folder holds only Alice's.
function store(n) {
  const dir = fs.mkdtempSync(path.join(tmp, `s${n}-`));
  const people = [{ login: 'alice', name: 'Alice Ng', email: 'alice@example.com' }];
  for (let i = 1; i < n; i++) people.push({ login: `p${i}`, name: `Person ${i} ${'Longname'.repeat(i % 3)}`.trim(), email: `p${i}@example.com` });
  if (n > 1) git(dir, 'init', '-q', '-b', 'main');
  const ids = {};
  const add = (title, owner, folder) => {
    const f = path.join(tmp, `${title.replace(/\W+/g, '-')}-${n}.md`);
    fs.writeFileSync(f, `# ${title}\n\nPlan text for ${title}.\n`);
    const id = addReport(dir, f, { title, owner: `${owner.login}-agent`, ...(folder ? { folder } : {}) });
    if (n > 1) hubOp({ op: 'owner', id, owner: `${owner.login}-agent`, ownerMachine: owner.login === 'alice' ? 'm0' : `m-${owner.login}`, ownerPerson: owner }, dir);
    (ids[owner.login] ||= []).push(id);
  };
  add('Alpha plan', people[0], 'Q4'); add('Beta plan', people[0]);
  for (const p of people.slice(1, 3)) { add(`${p.name.split(' ')[0]} ${p.login} plan one`, p); add(`${p.name.split(' ')[0]} ${p.login} plan two`, p); }
  if (n > 1) {
    const bare = fs.mkdtempSync(path.join(tmp, `bare-${n}-`));
    git(bare, 'init', '-q', '--bare', '-b', 'main');
    init(dir, bare);
    fs.mkdirSync(path.join(dir, 'presence'), { recursive: true });
    const now = Date.now();
    people.slice(1).forEach((p, i) => {
      const at = new Date(now - (i % 3 === 0 ? 0 : i % 3 === 1 ? 20 * 60e3 : 5 * 3600e3)).toISOString(); // online / idle / offline
      fs.writeFileSync(path.join(dir, 'presence', `m-${p.login}.json`), JSON.stringify({ machine: `m-${p.login}`, host: 'h', person: p, at, agents: [{ name: `${p.login}-agent`, slug: `${p.login}-agent`, status: 'idle', live: true, lastSeen: at }] }));
    });
    fs.writeFileSync(path.join(dir, '.git', 'hub-people.json'), JSON.stringify({ at: new Date().toISOString(), meLogin: 'alice', people: people.map((p, i) => ({ ...p, avatar: avatarFor(i) })) }));
  }
  return { dir, ids, people };
}

async function run(label, viewport, scheme, n) {
  const st = store(n);
  const hp = await startHub(S, { ...process.env, ...ENV, REPORT_HUB_DIR: st.dir }), srv = hp.srv;
  BASE = hp.base;
  try {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport, colorScheme: scheme });
    const errs = []; page.on('pageerror', (e) => errs.push(e.message));
    await page.goto(BASE);
    const L = `${label} ${n}p`;
    const phone = viewport.width < 900;
    const openSide = async () => { if (phone && !(await page.$eval('#side', (s) => s.classList.contains('show')))) { await page.click('#sideBtn'); await sleep(350); } };
    await openSide();
    await page.waitForSelector('#peopleGrid .pav', { timeout: 8000 }).catch(() => {});
    const avs = await page.$$eval('#peopleGrid .pav', (b) => b.length);
    check(`${L}: grid visible with ${n} avatar(s)`, avs === n && !(await page.$eval('#peopleGrid', (g) => g.hidden)), String(avs));
    const rows = await page.$$eval('#peopleGrid .pav', (b) => new Set(b.map((x) => Math.round(x.getBoundingClientRect().top))).size);
    if (n === 12) check(`${L}: wraps to more than one row`, rows > 1, `${rows} rows`);
    const noSide = await page.evaluate(() => { const s = document.querySelector('#side'); return s.scrollWidth <= s.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth + 1; });
    check(`${L}: no horizontal scroll`, noSide);
    const minTap = await page.$$eval('#peopleGrid .pav', (b) => Math.min(...b.map((x) => Math.min(x.getBoundingClientRect().width, x.getBoundingClientRect().height))));
    check(`${L}: avatar size ${phone ? '>= 40' : '~28'} px`, phone ? minTap >= 40 : minTap >= 27 && minTap <= 30, `${minTap}`);
    // every avatar shows a face or initials: a broken or empty image falls back to the initials underneath
    if (n >= 4) {
      await sleep(300);
      const look = await page.$$eval('#peopleGrid .pav', (bs) => bs.map((b) => { const im = b.querySelector('img'); return { login: b.dataset.login, img: !!(im && im.naturalWidth), initials: (b.querySelector('.in') || {}).textContent || '' }; }));
      const byLogin = Object.fromEntries(look.map((x) => [x.login, x]));
      check(`${L}: photo avatar shows the photo`, byLogin.p1 && byLogin.p1.img, JSON.stringify(byLogin.p1));
      check(`${L}: broken and empty avatars show initials`, ['p2', 'p3'].every((k) => byLogin[k] && !byLogin[k].img && /^[A-Z0-9]{1,2}$/.test(byLogin[k].initials)), JSON.stringify([byLogin.p2, byLogin.p3]));
      check(`${L}: no blank avatar`, look.every((x) => x.img || /\S/.test(x.initials)));
    }
    const tip = await page.$eval('#peopleGrid .pav[data-login="alice"]', (b) => b.title);
    check(`${L}: tooltip has the name`, /Alice Ng \(@alice\) \(you\)/.test(tip), tip);
    const tabsShown = () => page.$$eval('#list .row.tab', (t) => t.map((x) => x.dataset.id).sort());
    await page.waitForFunction((k) => document.querySelectorAll('#list .row.tab').length === k, Object.values(st.ids).flat().length, { timeout: 8000 }).catch(() => {});
    const all = (await tabsShown()).length;
    check(`${L}: every tab listed before filtering`, all === Object.values(st.ids).flat().length, String(all));
    const who = n > 1 ? st.people[1] : st.people[0];
    await page.click(`#peopleGrid .pav[data-login="${who.login}"]`); await sleep(400);
    const only = await tabsShown();
    check(`${L}: filter shows only ${who.login}'s tabs`, only.join() === [...st.ids[who.login]].sort().join(), `${only.length}/${all}`);
    check(`${L}: active ring + chip`, (await page.$eval(`#peopleGrid .pav[data-login="${who.login}"]`, (b) => b.classList.contains('on') && b.getAttribute('aria-pressed') === 'true')) && /Showing: /.test(await page.textContent('#peopleGrid .pchip')));
    if (n > 1) check(`${L}: a folder with no matching tabs is hidden`, !(await page.$$eval('#list .row.folder .lbl', (f) => f.map((x) => x.textContent))).includes('Q4'));
    if (phone) { const chipX = await page.$eval('#peopleGrid .pchip .ib', (b) => Math.min(b.getBoundingClientRect().width, b.getBoundingClientRect().height)); check(`${L}: chip clear >= 40 px`, chipX >= 40, String(chipX)); }
    await page.screenshot({ path: path.join(SHOTS, `grid-${label}-${n}p-filtered.png`) });
    // combined with search
    await page.fill('#q', 'plan'); await sleep(500);
    const res = await page.$$eval('#results .res b', (r) => r.map((x) => x.textContent));
    const allowed = new Set(st.ids[who.login]);
    const hubj = await (await fetch(BASE + 'hub.json')).json();
    const titleOf = (id) => hubj.reports.find((r) => r.id === id).title;
    check(`${L}: search respects the filter`, res.length === allowed.size && res.every((t) => [...allowed].some((id) => titleOf(id) === t)), res.join(' | '));
    await page.fill('#q', ''); await page.dispatchEvent('#q', 'input'); await sleep(300);
    await page.click('#peopleGrid .pchip .ib'); await sleep(400);
    check(`${L}: clear brings every tab back`, (await tabsShown()).length === all && !(await page.$('#peopleGrid .pchip')));
    await page.click(`#peopleGrid .pav[data-login="${who.login}"]`); await sleep(300);
    await page.click(`#peopleGrid .pav[data-login="${who.login}"]`); await sleep(300);
    check(`${L}: clicking the avatar again clears`, (await tabsShown()).length === all);
    await page.screenshot({ path: path.join(SHOTS, `grid-${label}-${n}p.png`) });
    check(`${L}: no page errors`, !errs.length, errs.join(' | '));
    await browser.close();
  } finally { srv.kill(); await sleep(200); }
}

for (const n of [1, 3, 12]) {
  await run('1440-light', { width: 1440, height: 900 }, 'light', n);
  await run('390-dark', { width: 390, height: 844 }, 'dark', n);
}
fs.rmSync(tmp, { recursive: true, force: true });
console.log(results.join('\n'));
console.log(`shots: ${SHOTS}`);
process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
