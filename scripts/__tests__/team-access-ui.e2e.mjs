// Real-browser check: the people grid shows the project's people with GitHub avatars (also in a LOCAL store), and
// "Give the team access" shows who is missing and invites / removes only after an inline confirm.
//   PLAYWRIGHT=<path to playwright> node scripts/__tests__/team-access-ui.e2e.mjs [shotDir]
// GitHub is a fake `gh` (fake-gh.mjs); avatars are data: images (no network). Scratch hubs on free ports. 1440 light + 390 dark.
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
const SHOTS = process.argv[2] || path.join(os.tmpdir(), 'team-access-shots');
fs.mkdirSync(SHOTS, { recursive: true });
const { startHub } = await import('./hub-proc.mjs');
const { makeFakeGh } = await import('./fake-gh.mjs');
const results = [];
const check = (name, ok, extra = '') => { results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' - ' + extra : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ta-ui-'));
const gcfg = path.join(tmp, 'gitconfig');
fs.writeFileSync(gcfg, '[init]\n\tdefaultBranch = main\n[user]\n\tname = alex\n\temail = alex@example.com\n');
const face = (c) => 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" fill="${c}"/><circle cx="20" cy="16" r="7" fill="#f3d2b5"/><rect x="9" y="26" width="22" height="14" rx="7" fill="#f3d2b5"/></svg>`);
const col = (...ls) => ls.map(([login, c]) => ({ login, avatar_url: face(c), type: 'User' }));
const state = () => ({
  user: { login: 'alexdev', name: 'alex', avatar_url: face('#7b5cd6') },
  users: { alice: { name: 'Alice Ng' }, bob: { name: 'Bob Tran' } },
  repos: {
    'acme/project': { collaborators: col(['alexdev', '#7b5cd6'], ['alice', '#2f9e75'], ['bob', '#c79a2b']) },
    'acme/reports': { collaborators: col(['alexdev', '#7b5cd6'], ['dave', '#555']), invitations: [] },
  },
});
const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: gcfg }, stdio: ['ignore', 'pipe', 'pipe'] }).trim();

async function run(label, viewport, scheme) {
  const box = fs.mkdtempSync(path.join(tmp, `${label}-`));
  const gh = makeFakeGh(path.join(box, 'gh'), state());
  const env0 = { ...process.env, GIT_CONFIG_GLOBAL: gcfg, REPORT_TZ: 'UTC', REPORT_NO_AUTOSTART: '1', REPORT_TEAM_SYNC: 'off', REPORT_TEAM_AGENTS: 'off', REPORT_MACHINE_ID: 'm0',
    REPORT_GH_BIN: gh.bin, FAKE_GH_STATE: path.join(box, 'gh', 'state.json'), FAKE_GH_LOG: path.join(box, 'gh', 'log.jsonl'), REPORT_PROJECT_REPO: 'acme/project', GIT_TERMINAL_PROMPT: '0' };
  delete env0.REPORT_TEAM_GH;
  const L = label;
  const browser = await chromium.launch();
  try {
    // A. LOCAL store: the grid shows the project's people with photos; me first, tooltip "alex (@alexdev)"
    {
      const dir = path.join(box, 'local'); fs.mkdirSync(dir);
      const md = path.join(box, 'r.md'); fs.writeFileSync(md, '# Local plan\n\nHi.\n');
      execFileSync('node', [path.join(S, 'hub.mjs'), 'add', md], { env: { ...env0, REPORT_HUB_DIR: dir } });
      const h = await startHub(S, { ...env0, REPORT_HUB_DIR: dir });
      const page = await browser.newPage({ viewport, colorScheme: scheme }); page.setDefaultTimeout(8000);
      const errs = []; page.on('pageerror', (e) => errs.push(e.message)); page.on('dialog', (d) => { errs.push('dialog'); d.dismiss().catch(() => {}); });
      await page.goto(h.base); await page.waitForSelector('#peopleGrid .pav');
      await page.waitForFunction(() => document.querySelectorAll('#peopleGrid .pav').length >= 3, null, { timeout: 8000 }).catch(() => {});
      if (viewport.width < 900 && !(await page.$eval('#side', (s) => s.classList.contains('show')))) { await page.click('#sideBtn'); await sleep(350); }
      await sleep(300);
      const look = await page.$$eval('#peopleGrid .pav', (bs) => bs.map((b) => { const im = b.querySelector('img'); return { login: b.dataset.login, img: !!(im && im.naturalWidth), title: b.title }; }));
      check(`${L} local: the grid lists the project's people (me first), not an email guess`, look.map((x) => x.login).join() === 'alexdev,alice,bob' || (look[0] && look[0].login === 'alexdev' && look.length === 3), JSON.stringify(look.map((x) => x.login)));
      check(`${L} local: every person shows their GitHub photo`, look.length === 3 && look.every((x) => x.img), JSON.stringify(look.map((x) => [x.login, x.img])));
      check(`${L} local: my tooltip says "alex (@alexdev) (you)"`, /^alex \(@alexdev\) \(you\)/.test((look[0] || {}).title || ''), (look[0] || {}).title);
      check(`${L} local: no email-guessed "alex" login anywhere in the grid`, !look.some((x) => x.login === "alex" || /@alex\b/.test(x.title)));
      await page.click('#peopleGrid .pav[data-login="alexdev"]'); await sleep(300);
      const shown = await page.$$eval('#list .row.tab', (t) => t.map((x) => x.textContent.trim()));
      check(`${L} local: filtering by me shows my report (same identity)`, shown.some((t) => /Local plan/.test(t)), JSON.stringify(shown));
      check(`${L} local: the team-access link is hidden in a local store`, await page.isHidden('#accessBox'));
      await page.screenshot({ path: path.join(SHOTS, `${L}-local-grid.png`) });
      check(`${L} local: no page errors / dialogs`, !errs.length, errs.join(' | '));
      await page.close(); h.stop();
    }
    // B. TEAM store: "Give the team access"
    {
      const dir = path.join(box, 'team'); fs.mkdirSync(dir);
      const bare = path.join(box, 'remote.git'); fs.mkdirSync(bare); git(bare, 'init', '-q', '--bare', '-b', 'main');
      const md = path.join(box, 't.md'); fs.writeFileSync(md, '# Team plan\n\nHi.\n');
      git(dir, 'init', '-q', '-b', 'main');
      execFileSync('node', [path.join(S, 'hub.mjs'), 'add', md], { env: { ...env0, REPORT_HUB_DIR: dir } });
      execFileSync('node', [path.join(S, 'hub.mjs'), 'team', 'init', bare], { env: { ...env0, REPORT_HUB_DIR: dir } });
      // the reports repo "is" acme/reports; git really talks to the local bare repo
      git(dir, 'remote', 'set-url', 'origin', 'https://github.com/acme/reports.git');
      git(dir, 'config', `url.${bare}.insteadOf`, 'https://github.com/acme/reports.git');
      const h = await startHub(S, { ...env0, REPORT_HUB_DIR: dir });
      const page = await browser.newPage({ viewport, colorScheme: scheme }); page.setDefaultTimeout(8000);
      const errs = []; page.on('pageerror', (e) => errs.push(e.message)); page.on('dialog', (d) => { errs.push('dialog'); d.dismiss().catch(() => {}); });
      await page.goto(h.base);
      if (viewport.width < 900 && !(await page.$eval('#side', (s) => s.classList.contains('show')).catch(() => true))) { await page.click('#sideBtn'); await sleep(350); }
      await page.waitForSelector('#accessBox:not([hidden]) #accessBtn');
      const writes = () => gh.log().filter((a) => a.includes('-X'));
      await page.click('#accessBtn');
      await page.waitForSelector('#accInvite');
      const body = await page.textContent('#accessBody');
      check(`${L} team: shows who is missing ("Invite 2 people … alice, bob")`, /Invite 2 people from acme\/project: alice, bob/.test(body), body.slice(0, 160));
      check(`${L} team: lists "dave: has access but isn't a project collaborator", with Remove access; never me/owner`, /dave: has access but isn't a project collaborator/.test(body) && (await page.isVisible('#accessBody button[data-login="dave"]')) && !(await page.$('#accessBody button[data-login="alexdev"]')));
      check(`${L} team: looking changed nothing on GitHub`, writes().length === 0);
      await page.screenshot({ path: path.join(SHOTS, `${L}-team-access.png`) });
      // invite: inline confirm; Cancel and Esc send nothing; confirm sends exactly one PUT for bob
      await page.click('#accInvite');
      check(`${L} team: Invite asks inline, naming the people and the repo`, /Invite alice, bob to acme\/reports\? GitHub emails each an invitation\./.test(await page.textContent('#accessBody .iui-line').catch(() => '')));
      await page.screenshot({ path: path.join(SHOTS, `${L}-team-invite-confirm.png`) });
      await page.click('#accessBody .iui-cancel');
      await page.click('#accInvite'); await page.keyboard.press('Escape'); await sleep(200);
      check(`${L} team: Cancel and Esc invite nobody`, writes().length === 0);
      await page.click('#accInvite'); await page.click('#accessBody .iui-ok');
      await page.waitForFunction(() => /Invited, not accepted yet: alice, bob/.test(document.querySelector('#accessBody').textContent), null, { timeout: 8000 }).catch(() => {});
      const put = (l) => ['api', '-X', 'PUT', `repos/acme/reports/collaborators/${l}`, '-f', 'permission=push'];
      check(`${L} team: confirm invites exactly alice and bob, with push access`, JSON.stringify(writes()) === JSON.stringify([put('alice'), put('bob')]), JSON.stringify(writes()));
      check(`${L} team: the panel then says they are invited, and the toast says so`, /Invited, not accepted yet: alice, bob/.test(await page.textContent('#accessBody')) && /Invited 2/.test(await page.textContent('#iui-toast').catch(() => '')) && /Everyone on/.test(await page.textContent('#accessBody')));
      // remove: red inline confirm; confirm sends one DELETE for dave
      await page.click('#accessBody button[data-login="dave"]');
      const red = await page.$eval('#accessBody .iui-line .iui-ok', (b) => getComputedStyle(b).backgroundColor).catch(() => '');
      check(`${L} team: Remove access asks inline with a red button`, /Remove dave's access to acme\/reports\?/.test(await page.textContent('#accessBody .iui-line').catch(() => '')) && red === 'rgb(217, 45, 32)', red);
      await page.screenshot({ path: path.join(SHOTS, `${L}-team-remove-confirm.png`) });
      await page.click('#accessBody .iui-line .iui-ok');
      await page.waitForFunction(() => !/dave: has access/.test(document.querySelector('#accessBody').textContent), null, { timeout: 8000 }).catch(() => {});
      check(`${L} team: confirm removes exactly dave`, writes().filter((a) => a.includes('DELETE')).map((a) => a[3]).join() === 'repos/acme/reports/collaborators/dave');
      const gutter = await page.$eval('#accessBox', (b) => b.getBoundingClientRect().left - document.querySelector('#side').getBoundingClientRect().left);
      check(`${L} team: the access panel keeps the sidebar gutter`, gutter >= 8, String(gutter));
      const wide = await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
      check(`${L} team: no sideways scroll`, wide);
      check(`${L} team: no page errors / dialogs`, !errs.length, errs.join(' | '));
      await page.close(); h.stop();
    }
  } finally { await browser.close(); }
}

for (const [label, vp, scheme] of [['1440-light', { width: 1440, height: 900 }, 'light'], ['390-dark', { width: 390, height: 844 }, 'dark']]) {
  try { await run(label, vp, scheme); } catch (e) { check(`${label}: run finished`, false, String(e.message).split('\n')[0]); }
}
console.log(results.join('\n'));
console.log(`shots: ${SHOTS}`);
process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
