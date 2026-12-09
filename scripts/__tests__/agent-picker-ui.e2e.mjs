// Real-browser check of the tab icons and the Agent Session picker (not part of `node --test`: needs Playwright).
//   PLAYWRIGHT=<path to the playwright package> node scripts/__tests__/agent-picker-ui.e2e.mjs [shotDir]
// Temp store + a scratch hub on a free port from the OS. The hub sees a FAKE session list (--agents-file) and an
// EMPTY sessions folder (--sessions-dir), so no real session is listed, tagged or sent to.
// Real clicks, taps and keys only. 1440 light, 2400 dark, 390 touch.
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
const SHOTS = process.argv[2] || path.join(os.tmpdir(), 'agent-picker-shots');
const { startHub } = await import('./hub-proc.mjs');
fs.mkdirSync(SHOTS, { recursive: true });
const results = [];
const check = (name, ok, extra = '') => results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' - ' + extra : ''}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pngSize = (b) => (b.subarray(1, 4).toString() === 'PNG' ? `${b.readUInt32BE(16)}x${b.readUInt32BE(20)}` : 'not a png');

// fake sessions only: 1 owner (working), 3 more running, 12 stopped this week, 1 stopped ten days ago
const NOW = Date.now(), H = 3600e3;
const ALPHA = 'fake-alpha report kit', BETA = 'fake-beta backend refactor', GAMMA = 'fake-gamma uxui design', DELTA = 'fake-delta qa watch', OLD = 'fake-ancient mic speed';
const AGENTS = [
  { name: ALPHA, sessionId: 'sess-alpha', status: 'busy', pid: 9001, startedAt: NOW - 1 * H },
  { name: BETA, sessionId: 'sess-beta', status: 'idle', pid: 9002, startedAt: NOW - 2 * H },
  { name: GAMMA, sessionId: 'sess-gamma', status: 'waiting', pid: 9003, startedAt: NOW - 3 * H },
  { name: DELTA, sessionId: 'sess-delta', status: 'idle', pid: 9004, startedAt: NOW - 4 * H },
  ...Array.from({ length: 12 }, (_, i) => ({ name: `fake-lane-${String(i + 1).padStart(2, '0')} unit suite`, sessionId: `sess-lane-${i + 1}`, status: 'stopped', startedAt: NOW - (i + 5) * H })),
  { name: OLD, sessionId: 'sess-old', status: 'stopped', startedAt: NOW - 240 * H },
];

async function run(label, viewport, scheme, touch) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-picker-')), sd = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-picker-sess-'));
  // REPORT_DELIVER_ALLOW: fake names only, so a hub that honours it can never reach a real session
  const env = { ...process.env, REPORT_HUB_DIR: dir, REPORT_TZ: 'UTC', REPORT_TEAM_SYNC: 'off', REPORT_DELIVER_ALLOW: AGENTS.map((a) => a.name).join(',') };
  const cli = (...a) => execFileSync('node', [path.join(S, 'hub.mjs'), ...a], { env, encoding: 'utf8' });
  const add = (name, md, ...more) => { const f = path.join(dir, name); fs.writeFileSync(f, md); return cli('add', f, '--author', ALPHA, ...more).match(/^added (\S+)/m)[1]; };
  const body = Array.from({ length: 12 }, (_, i) => `## Part ${i + 1}\n\nParagraph ${i + 1} keeps the page long enough to scroll.`).join('\n\n');
  const id = add('plan.md', `# Release plan\n\n${body}\n`);
  const idEmoji = add('chart.md', '# Chart report\n\nNumbers.\n', '--icon', '📊');
  const idColour = add('colour.md', '# Green report\n\nText.\n');
  cli('icon', idColour, '#1f8a5b');
  const agents = path.join(dir, 'agents.json');
  fs.writeFileSync(agents, JSON.stringify(AGENTS));
  const hub = await startHub(S, env, { args: ['--agents-file', agents, '--sessions-dir', sd] }), BASE = hub.base;
  const L = label;
  try {
    // ---------- tab icons: routes ----------
    const get = async (p) => { const r = await fetch(BASE + p); return { code: r.status, type: r.headers.get('content-type') || '', buf: Buffer.from(await r.arrayBuffer()) }; };
    const logo = fs.readFileSync(path.join(S, '..', 'templates', 'logo.svg'), 'utf8');
    const hubSvg = await get('favicon.svg');
    check(`${L}: hub icon is the logo (SVG)`, hubSvg.code === 200 && /^image\/svg\+xml/.test(hubSvg.type) && hubSvg.buf.toString() === logo, `${hubSvg.code} ${hubSvg.type}`);
    const p32 = await get('favicon-32.png'), ico = await get('favicon.ico'), touchIcon = await get('apple-touch-icon.png');
    check(`${L}: 32 px PNG fallback (+ /favicon.ico)`, pngSize(p32.buf) === '32x32' && pngSize(ico.buf) === '32x32' && p32.type === 'image/png', `${pngSize(p32.buf)} ${pngSize(ico.buf)}`);
    check(`${L}: 180 px home-screen icon`, pngSize(touchIcon.buf) === '180x180' && pngSize((await get(`r/${id}/apple-touch-icon.png`)).buf) === '180x180', pngSize(touchIcon.buf));
    check(`${L}: report without an icon shows the logo`, (await get(`r/${id}/favicon.svg`)).buf.toString() === logo);
    check(`${L}: report with an emoji icon keeps the emoji`, /📊/.test((await get(`r/${idEmoji}/favicon.svg`)).buf.toString()));
    const tile = (await get(`r/${idColour}/favicon.svg`)).buf.toString();
    check(`${L}: report with a colour icon shows a coloured letter tile`, /fill="#1f8a5b"/.test(tile) && />G<\/text>/.test(tile), tile.slice(0, 120));
    check(`${L}: unknown report or file: plain 404, no crash`, (await get('r/nope/favicon.svg')).code === 404 && (await get(`r/${id}/favicon.txt`)).code === 404);
    const inherited = []; for (const n of ['constructor', '__proto__', 'toString']) for (const p of [n, `r/${id}/${n}`]) { const r = await get(p); inherited.push(`${p}=${r.code}:${r.type.split(';')[0]}`); }
    check(`${L}: /constructor, /__proto__, /toString are not icons`, inherited.every((x) => !/=200:image\//.test(x)), inherited.join(' '));

    const browser = await chromium.launch();
    const ctx = await browser.newContext({ viewport, colorScheme: scheme, ...(touch ? { hasTouch: true, isMobile: true } : {}) });
    const page = await ctx.newPage();
    const errs = []; page.on('pageerror', (e) => errs.push(e.message));
    const posts = []; page.on('request', (r) => { if (r.method() === 'POST' && new URL(r.url()).pathname === '/hub') { try { const o = r.postDataJSON(); if (o.op === 'my-agent') posts.push(o); } catch {} } });

    // ---------- tab icons: in the pages ----------
    await page.goto(BASE + '#' + id); // cold deep link to a report inside the hub
    const links = (root) => root.$$eval('link[rel="icon"],link[rel="apple-touch-icon"]', (l) => l.map((x) => `${x.rel}|${x.type}|${x.href}`));
    const hubLinks = await links(page);
    check(`${L}: hub head links the logo (SVG, PNG, home-screen)`, hubLinks.includes(`icon|image/svg+xml|${BASE}favicon.svg`) && hubLinks.includes(`icon|image/png|${BASE}favicon-32.png`) && hubLinks.includes(`apple-touch-icon||${BASE}apple-touch-icon.png`), hubLinks.join(' , '));
    const gallery = await ctx.newPage();
    const bar = scheme === 'dark' ? '#202124' : '#dee1e6', fg = scheme === 'dark' ? '#e8eaed' : '#202124';
    const cell = (src, s, cap) => `<figure style="margin:0;text-align:center;font:11px system-ui;color:${fg}"><img src="${BASE}${src}" width="${s}" height="${s}"><figcaption>${cap}</figcaption></figure>`;
    await gallery.setContent(`<body style="margin:0;background:${bar}"><div id="g" style="display:flex;gap:22px;align-items:end;padding:18px;width:max-content;background:${bar}">${cell('favicon.svg', 16, 'hub 16')}${cell('favicon.svg', 32, 'hub 32')}${cell('favicon-32.png', 16, 'png 16')}${cell(`r/${idEmoji}/favicon.svg`, 16, 'emoji 16')}${cell(`r/${idEmoji}/favicon.svg`, 32, 'emoji 32')}${cell(`r/${idColour}/favicon.svg`, 16, 'colour 16')}${cell(`r/${idColour}/favicon.svg`, 32, 'colour 32')}${cell('apple-touch-icon.png', 90, 'home screen')}</div></body>`);
    await gallery.waitForFunction(() => [...document.images].every((i) => i.complete));
    const drawn = await gallery.$$eval('img', (im) => im.map((i) => i.naturalWidth > 0));
    check(`${L}: every icon draws in a browser`, drawn.length === 8 && drawn.every(Boolean), drawn.join());
    await (await gallery.$('#g')).screenshot({ path: path.join(SHOTS, `icons-${label}.png`) });
    await gallery.close();

    // ---------- the picker ----------
    const frameOf = async (rid) => { for (let i = 0; i < 80; i++) { const f = page.frames().find((x) => x.url().includes(`/r/${rid}/`)); if (f) return f; await sleep(100); } throw new Error('report frame not found'); };
    let f = await frameOf(id);
    const repLinks = await links(f);
    check(`${L}: report head links its own icon`, repLinks.includes(`icon|image/svg+xml|${BASE}r/${id}/favicon.svg`) && repLinks.includes(`apple-touch-icon||${BASE}r/${id}/apple-touch-icon.png`), repLinks.join(' , '));
    const press = (loc) => (touch ? loc.tap() : loc.click());
    const pill = () => f.locator('#ownerbar');
    const showPill = async () => { if (touch && !(await f.$eval('#margin', (m) => m.classList.contains('open')))) { await f.locator('#cfab').tap(); await sleep(450); } await pill().waitFor({ state: 'visible' }); };
    const openPick = async () => { await showPill(); await press(pill()); await f.waitForSelector('#agentpick'); };
    const loaded = () => f.waitForSelector('#agentpick .apo[role="option"]');
    const isOpen = () => f.$('#agentpick').then(Boolean);
    const view = () => f.evaluate(() => {
      const box = document.querySelector('#agentpick'), lst = box.querySelector('.apl'), q = box.querySelector('.apq'), r = box.getBoundingClientRect(), on = box.querySelector('.apo.on');
      const kids = [...lst.children].map((c) => c.classList.contains('apg') ? { g: c.firstChild.textContent, n: (c.querySelector('span') || {}).textContent || '' }
        : c.classList.contains('apo') ? { name: c.querySelector('em').textContent, state: c.querySelector('span').firstChild.textContent, hint: (c.querySelector('small') || {}).textContent || '', hintShown: !!c.querySelector('small') && getComputedStyle(c.querySelector('small')).display !== 'none', cur: c.classList.contains('cur'), marks: [...c.querySelectorAll('mark')].map((m) => m.textContent).join(''), h: Math.round(c.getBoundingClientRect().height) }
          : { note: c.textContent });
      const onR = on && on.getBoundingClientRect(), lr = lst.getBoundingClientRect(), hd = lst.querySelector('.apg');
      return { kids, groups: kids.filter((k) => k.g).map((k) => k.g + (k.n ? ' ' + k.n : '')), rows: kids.filter((k) => k.name), notes: kids.filter((k) => k.note).map((k) => k.note),
        focus: document.activeElement === q, qFont: parseFloat(getComputedStyle(q).fontSize), qH: Math.round(q.getBoundingClientRect().height), ad: q.getAttribute('aria-activedescendant'),
        on: on ? (on.querySelector('em') ? on.querySelector('em').textContent : on.textContent) : null, onId: on ? on.id : null, onCount: box.querySelectorAll('.apo.on').length,
        onSeen: !!onR && (on.classList.contains('apd') || (onR.top >= lr.top + (hd ? hd.offsetHeight : 0) - 1 && onR.bottom <= lr.bottom + 1)),
        box: [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)], vw: innerWidth, vh: innerHeight, scrolls: lst.scrollHeight > lst.clientHeight + 4, top: lst.scrollTop,
        defSeen: (() => { const d = box.querySelector('.apd').getBoundingClientRect(); return d.top >= 0 && d.bottom <= innerHeight + 1; })(), pageW: document.documentElement.scrollWidth, busy: box.classList.contains('busy') };
    });
    const pillText = () => f.$eval('#ownerbar', (b) => [b.querySelector('.ol').textContent, b.querySelector('.on').textContent, b.querySelector('.os').textContent].join(' | '));
    const mine = async () => (await (await fetch(BASE + 'status')).json()).reports[id];
    const toastSeen = (re) => page.waitForFunction((src) => new RegExp(src).test(document.body.innerText), re.source, { timeout: 4000 }).then(() => true, () => false);

    await showPill();
    await page.waitForFunction(() => true); await f.waitForFunction(() => /fake-alpha/.test(document.querySelector('#ownerbar .on').textContent), null, { timeout: 8000 }).catch(() => {});
    check(`${L}: pill shows the report's session and its state`, /Agent Session \| fake-alpha report kit \| · working/.test(await pillText()), await pillText());
    const y0 = await f.evaluate(() => scrollY);
    await press(pill()); await f.waitForSelector('#agentpick');
    const first = await view(); // before the list arrives or just after: the search box is there at once
    check(`${L}: search box on top, ${touch ? 'keyboard stays down on a phone (not focused)' : 'focused on open'}`, touch ? !first.focus : first.focus, `focus=${first.focus}`);
    await loaded();
    let v = await view();
    check(`${L}: groups in order with counts`, v.groups.join(' / ') === 'Current / Running 3 / Stopped 12', v.groups.join(' / '));
    check(`${L}: current session first, marked, with its state`, v.rows[0].name === ALPHA && v.rows[0].cur && v.rows[0].state === 'working' && v.on === ALPHA, JSON.stringify(v.rows[0]));
    check(`${L}: running rows show their state, waiting first`, v.rows.slice(1, 4).map((r) => `${r.name}=${r.state}`).join(',') === `${GAMMA}=waiting for you,${BETA}=idle,${DELTA}=idle`, v.rows.slice(1, 4).map((r) => `${r.name}=${r.state}`).join(','));
    const stopped = v.rows.slice(4);
    check(`${L}: stopped rows say stopped${touch ? ' (short on a phone)' : ' and what a tag does'}`, stopped.length === 12 && stopped.every((r) => r.state === 'stopped' && / a tag starts it/.test(r.hint) && r.hintShown === !touch), JSON.stringify(stopped[0]));
    check(`${L}: a session stopped over a week ago is hidden, with a hint`, !v.rows.some((r) => r.name === OLD) && v.notes.join() === '1 older stopped session is hidden. Search to find it.', v.notes.join());
    check(`${L}: the list scrolls inside the picker; the picker stays on screen`, v.scrolls && v.box[0] >= 0 && v.box[2] <= v.vw && v.box[1] >= 0 && v.box[3] <= v.vh && v.defSeen && v.box[3] - v.box[1] <= 480, JSON.stringify(v.box) + ` in ${v.vw}x${v.vh}`);
    check(`${L}: the page behind did not move or grow sideways`, (await f.evaluate(() => scrollY)) === y0 && v.pageW <= v.vw + 1, `${v.pageW}/${v.vw}`);
    check(`${L}: rows are at least 44 px tall`, Math.min(...v.rows.map((r) => r.h)) >= 44, String(Math.min(...v.rows.map((r) => r.h))));
    if (touch) check(`${L}: phone search box is 16 px text, 44 px tall (no zoom on focus)`, v.qFont >= 16 && v.qH >= 44, `${v.qFont}px ${v.qH}px`);
    await page.screenshot({ path: path.join(SHOTS, `picker-${label}-open.png`) });

    // keys: arrows move, the list follows, the ends wrap
    if (touch) { await f.locator('#agentpick .apq').tap(); check(`${L}: tapping the search box focuses it`, (await view()).focus); }
    await page.keyboard.press('ArrowDown'); v = await view();
    check(`${L}: ↓ moves to the next row (one row lit, announced)`, v.on === GAMMA && v.onCount === 1 && v.ad === v.onId, `${v.on} ${v.ad}`);
    for (let i = 0; i < 14; i++) await page.keyboard.press('ArrowDown');
    v = await view();
    check(`${L}: ↓ to the last row scrolls the list to it`, v.on === 'fake-lane-12 unit suite' && v.onSeen && v.top > 0, `${v.on} seen=${v.onSeen} top=${v.top}`);
    await page.screenshot({ path: path.join(SHOTS, `picker-${label}-scrolled.png`) });
    await page.keyboard.press('ArrowDown'); v = await view();
    check(`${L}: ↓ again reaches "Use the report's default"`, v.on === 'Use the report’s default', String(v.on));
    await page.keyboard.press('ArrowDown'); v = await view();
    check(`${L}: ↓ wraps to the top (list back at the start)`, v.on === ALPHA && v.top === 0, `${v.on} top=${v.top}`);
    await page.keyboard.press('ArrowUp'); v = await view();
    check(`${L}: ↑ from the top wraps to the end`, v.on === 'Use the report’s default', String(v.on));
    await page.keyboard.press('ArrowUp'); v = await view();
    check(`${L}: ↑ keeps the lit row in view`, v.on === 'fake-lane-12 unit suite' && v.onSeen, `${v.on} seen=${v.onSeen}`);

    // search: fuzzy over the names
    await page.keyboard.type('bkrf'); v = await view();
    check(`${L}: fuzzy "bkrf" finds only "${BETA}"`, v.rows.length === 1 && v.rows[0].name === BETA && v.rows[0].marks === 'bkrf' && v.groups.join() === 'Running 1' && v.on === BETA, JSON.stringify(v.rows) + v.groups.join());
    await page.screenshot({ path: path.join(SHOTS, `picker-${label}-fuzzy.png`) });
    await f.locator('#agentpick .apq').fill('lane-07'); v = await view();
    check(`${L}: an exact piece of a name ranks first`, v.rows[0].name === 'fake-lane-07 unit suite' && v.rows[0].marks === 'lane-07', v.rows.map((r) => r.name).join(','));
    await f.locator('#agentpick .apq').fill('UNIT suite'); v = await view();
    check(`${L}: search ignores letter case; groups stay`, v.rows.length === 12 && v.groups.join() === 'Stopped 12', `${v.rows.length} ${v.groups.join()}`);
    await f.locator('#agentpick .apq').fill('ancient'); v = await view();
    check(`${L}: search finds the hidden old session`, v.rows.length === 1 && v.rows[0].name === OLD && v.groups.join() === 'Stopped 1', JSON.stringify(v.rows));
    await f.locator('#agentpick .apq').fill('zzzz'); v = await view();
    check(`${L}: no match: plain message, nothing lit`, v.rows.length === 0 && v.notes.join() === 'No session matches “zzzz”.' && v.on === null, v.notes.join() + ' on=' + v.on);
    await page.keyboard.press('Enter'); await sleep(250);
    check(`${L}: Enter on no match changes nothing`, (await isOpen()) && posts.length === 0, `posts=${posts.length}`);
    await page.screenshot({ path: path.join(SHOTS, `picker-${label}-nomatch.png`) });
    await f.locator('#agentpick .apq').fill('<b>&"'); v = await view();
    check(`${L}: odd characters in the search are plain text`, v.rows.length === 0 && v.notes.join() === 'No session matches “<b>&"”.', v.notes.join());

    // Enter picks
    await f.locator('#agentpick .apq').fill('gam'); v = await view();
    check(`${L}: "gam" lights "${GAMMA}"`, v.on === GAMMA && v.rows.length === 1, String(v.on));
    await page.keyboard.press('Enter');
    await f.waitForSelector('#agentpick', { state: 'detached', timeout: 5000 }).catch(() => {});
    check(`${L}: Enter picks the lit session and closes the list`, !(await isOpen()) && posts.length === 1 && posts[0].name === GAMMA && posts[0].sessionId === 'sess-gamma' && posts[0].id === id, JSON.stringify(posts));
    check(`${L}: toast says where @claude goes now`, await toastSeen(/@claude now goes to fake-gamma uxui design/));
    await f.waitForFunction(() => /Your agent:/.test(document.querySelector('#ownerbar .ol').textContent)); await sleep(400);
    check(`${L}: pill shows "Your agent" with its state`, /Your agent: \| fake-gamma uxui design \| · waiting for you/.test(await pillText()), await pillText());
    let st = await mine();
    check(`${L}: the hub saved my pick`, st.mine === true && st.owner === GAMMA && st.sessionId === 'sess-gamma', JSON.stringify(st));
    await page.screenshot({ path: path.join(SHOTS, `picker-${label}-picked.png`) });

    // reopen: Esc, click outside, toggle
    await openPick(); await loaded(); v = await view();
    check(`${L}: reopened: my pick is the Current one`, v.rows[0].name === GAMMA && v.rows[0].cur && v.groups[0] === 'Current' && v.groups.join(' / ') === 'Current / Running 3 / Stopped 12', v.groups.join(' / ') + ' ' + v.rows[0].name);
    if (touch) await f.locator('#agentpick .apq').tap();
    await page.keyboard.type('j'); // a page shortcut key: must only type
    check(`${L}: typing in the search does not fire page shortcuts`, (await f.$eval('#agentpick .apq', (q) => q.value)) === 'j' && (await isOpen()));
    await page.keyboard.press('Escape'); await sleep(150);
    check(`${L}: Esc closes${touch ? '' : ' and the pill has the focus again'}`, !(await isOpen()) && (touch || (await f.evaluate(() => document.activeElement && document.activeElement.id)) === 'ownerbar'));
    if (!touch) { await page.keyboard.press('Enter'); await sleep(200); check(`${L}: Enter on the pill opens the list again, search empty and focused`, (await isOpen()) && (await view()).focus && (await f.$eval('#agentpick .apq', (q) => q.value)) === ''); }
    else await openPick();
    await loaded();
    await press(f.locator('#agentpick .aph')); await sleep(150);
    check(`${L}: a press on the picker's own heading keeps it open`, await isOpen());
    if (touch) await f.locator('#margin .mhead').tap({ position: { x: 300, y: 4 } }).catch(() => {}); else await f.locator('main#doc h1').first().click({ position: { x: 5, y: 5 } });
    await sleep(250);
    if (await isOpen()) { await page.keyboard.press('Escape'); await sleep(150); check(`${L}: a press outside closes`, false, 'still open after the outside press'); } else check(`${L}: a press outside closes`, true);
    await openPick(); await press(pill()); await sleep(200);
    check(`${L}: pressing the pill again closes`, !(await isOpen()));
    if (touch) {
      await openPick();
      const xb = await f.$eval('#agentpick .apx', (b) => { const r = b.getBoundingClientRect(); return Math.min(r.width, r.height); });
      await f.locator('#agentpick .apx').tap(); await sleep(150);
      check(`${L}: the ✕ closes (44 px target)`, !(await isOpen()) && xb >= 44, String(xb));
    } else check(`${L}: no ✕ on a desktop (Esc and outside press close)`, await (async () => { await openPick(); const shown = await f.$eval('#agentpick .apx', (b) => getComputedStyle(b).display !== 'none'); await page.keyboard.press('Escape'); return !shown; })());
    check(`${L}: none of that changed the pick`, posts.length === 1);

    // press a row; a double click sends once
    await openPick(); await loaded();
    const betaRow = f.locator('#agentpick .apo', { hasText: BETA });
    if (touch) await betaRow.tap(); else await betaRow.dblclick();
    await f.waitForSelector('#agentpick', { state: 'detached', timeout: 5000 }).catch(() => {}); await sleep(400);
    check(`${L}: ${touch ? 'a tap' : 'a double click'} on a row picks it once`, posts.length === 2 && posts[1].name === BETA && /Your agent: \| fake-beta backend refactor \| · idle/.test(await pillText()), `posts=${posts.length} ${await pillText()}`);

    // reload keeps the pick
    await page.reload(); f = await frameOf(id); await showPill();
    await f.waitForFunction(() => /Your agent:/.test(document.querySelector('#ownerbar .ol').textContent), null, { timeout: 8000 }).catch(() => {});
    check(`${L}: after a reload the pick is still there`, /Your agent: \| fake-beta backend refactor/.test(await pillText()), await pillText());

    // errors: the hub refuses, then the network drops; the picker stays usable
    await openPick(); await loaded();
    await page.route('**/hub', (r) => (r.request().method() === 'POST' ? r.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: 'no such session' }) }) : r.continue()));
    await press(f.locator('#agentpick .apo', { hasText: DELTA }));
    check(`${L}: hub says no: plain toast`, await toastSeen(/Not changed: no such session/));
    v = await view();
    check(`${L}: hub says no: list stays open and takes presses again`, (await isOpen()) && !v.busy && /fake-beta/.test(await pillText()), `busy=${v.busy}`);
    await page.unroute('**/hub');
    await page.route('**/hub', (r) => (r.request().method() === 'POST' ? r.abort() : r.continue()));
    await press(f.locator('#agentpick .apo', { hasText: DELTA }));
    check(`${L}: network down: plain toast`, await toastSeen(/Not changed: the hub did not answer/));
    check(`${L}: network down: list stays open`, (await isOpen()) && !(await view()).busy);
    await page.unroute('**/hub');
    const before = posts.length;
    await press(f.locator('#agentpick .apo', { hasText: DELTA }));
    await f.waitForSelector('#agentpick', { state: 'detached', timeout: 5000 }).catch(() => {}); await sleep(400);
    check(`${L}: the same press works once the hub is back`, posts.length === before + 1 && /Your agent: \| fake-delta qa watch/.test(await pillText()), await pillText());

    // back to the report's default
    await openPick(); await loaded();
    await press(f.locator('#agentpick .apd'));
    await f.waitForSelector('#agentpick', { state: 'detached', timeout: 5000 }).catch(() => {});
    await f.waitForFunction(() => /Agent Session/.test(document.querySelector('#ownerbar .ol').textContent), null, { timeout: 5000 }).catch(() => {}); await sleep(300);
    st = await mine();
    check(`${L}: "Use the report's default" goes back to the report's session`, /Agent Session \| fake-alpha report kit \| · working/.test(await pillText()) && !st.mine && st.owner === ALPHA, `${await pillText()} ${JSON.stringify(st)}`);

    // the session list cannot load: a fix-it line, and Enter does nothing
    await page.route('**/agents*', (r) => r.abort());
    await openPick(); await sleep(500); v = await view();
    check(`${L}: sessions cannot load: fix-it line, no rows`, v.rows.length === 0 && /^Can’t load the sessions\. Check that the hub is still running, then open this list again\.$/.test(v.notes.join()), v.notes.join());
    const n0 = posts.length;
    if (touch) await f.locator('#agentpick .apq').tap();
    await page.keyboard.press('Enter'); await sleep(200);
    check(`${L}: sessions cannot load: Enter changes nothing`, posts.length === n0 && (await isOpen()));
    await page.screenshot({ path: path.join(SHOTS, `picker-${label}-loadfail.png`) });
    await page.keyboard.press('Escape'); await page.unroute('**/agents*');

    // first use: no sessions at all
    fs.writeFileSync(agents, '[]');
    await openPick(); await f.waitForFunction(() => /No agent sessions|fake-alpha/.test(document.querySelector('#agentpick .apl').textContent), null, { timeout: 5000 }).catch(() => {}); v = await view();
    check(`${L}: no live sessions: the report's own (stopped) session is still listed`, v.rows.length === 1 && v.rows[0].name === ALPHA && v.rows[0].state === 'stopped' && v.groups.join() === 'Current', JSON.stringify(v.rows) + v.groups.join());
    await page.keyboard.press('Escape'); await sleep(100);
    if (await isOpen()) await press(pill());
    fs.writeFileSync(agents, JSON.stringify(AGENTS));

    // a report opened on its own (cold link, not inside the hub): icon links there, no pill, no errors
    const solo = await ctx.newPage(); const soloErrs = []; solo.on('pageerror', (e) => soloErrs.push(e.message));
    await solo.goto(`${BASE}r/${idEmoji}/`);
    const soloLinks = await links(solo);
    check(`${L}: report opened alone links its own emoji icon`, soloLinks.includes(`icon|image/svg+xml|${BASE}r/${idEmoji}/favicon.svg`) && !soloErrs.length, soloLinks.join(' , ') + soloErrs.join());
    await solo.close();

    check(`${L}: no page errors`, !errs.length, errs.join(' | '));
    await browser.close();
  } finally { hub.stop(); await sleep(200); fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(sd, { recursive: true, force: true }); }
}

// a crash in one size is a FAIL row, and the other sizes still run
const crashed = (label) => (e) => check(`${label}: run finished`, false, String(e && e.message).split('\n')[0]);
await run('1440-light', { width: 1440, height: 900 }, 'light', false).catch(crashed('1440-light'));
await run('2400-dark', { width: 2400, height: 1200 }, 'dark', false).catch(crashed('2400-dark'));
await run('390-touch', { width: 390, height: 844 }, 'light', true).catch(crashed('390-touch'));
console.log(results.join('\n'));
console.log(`shots: ${SHOTS}`);
process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
