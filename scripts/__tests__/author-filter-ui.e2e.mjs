// Real-browser check of the author filter in the comments column. Not part of `node --test` (needs Playwright).
//   PLAYWRIGHT=<path to playwright> node scripts/__tests__/author-filter-ui.e2e.mjs [shotDir]     (ONLY=1440|2400|390 to run one)
// What it proves, with real clicks / taps (page.evaluate only READS state):
//   - the status chips are ONE row (Open, Unread, Resolved, All), no Updates chip, also at the 300 px column;
//   - above them, one avatar per author of this report: me and a teammate (GitHub faces from the people cache), Claude
//     (the orange spark); the name shows on hover; a click filters, several can be on, "All" clears;
//   - the chip counts, the cards, the stepper, Resolve all and Collapse all follow the selected authors
//     (a thread counts for an author who started it or replied in it);
//   - the choice is remembered per report; a click on a hidden note's anchor clears it.
// Scratch store + hub on a free port (hub-proc.mjs); a seeded people cache (no gh, no network); fake names only,
// REPORT_DELIVER_ALLOW names a fake session. Runs 1440 light, 2400 dark and 390 touch.
// Each check is tagged A<n> = the row in ledgers/authorfilter.md.
import fs from 'node:fs';
import os from 'node:os';
import './tmp-clean.mjs'; // removes this run's temp dirs on exit
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { startHub } from './hub-proc.mjs';

const require = createRequire(import.meta.url);
let chromium; try { ({ chromium } = require(process.env.PLAYWRIGHT || 'playwright')); } catch { console.error('Playwright not found: set PLAYWRIGHT=<path to the playwright package>'); process.exit(2); }
const here = path.dirname(fileURLToPath(import.meta.url)), S = path.join(here, '..');
const SHOTS = process.argv[2] || path.join(os.tmpdir(), 'author-filter-shots');
fs.mkdirSync(SHOTS, { recursive: true });
const results = [];
const check = (name, ok, extra = '') => { results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' - ' + extra : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const FAKE = 'authorfilter-fake-agent';
const face = (c) => 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" fill="${c}"/><circle cx="20" cy="16" r="8" fill="#fff"/></svg>`);
const A = '# Rollout plan\n\nIntro line one.\n\n## TL;DR\n\nUpdated 10:00. All good.\n\n## Risks\n\n- Disk may fill up.\n- Tests are slow.\n\n## Old stuff\n\nThis part will be removed later on, it is long enough.\n\n## Timeline\n\nShip on Friday.\n';
const B = '# Rollout plan\n\nIntro line one.\n\n## TL;DR\n\nUpdated 10:30. All good.\n\n## Risks\n\n- Disk may fill up.\n- Tests are slow.\n- Memory is tight.\n\n## New findings\n\nSomething brand new here.\n\n## Timeline\n\nShip on Friday.\n';
const ME = 'me', MATE = 'h:alice-mate', CL = 'agent:claude';

async function run(label, viewport, scheme, touch) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'af-ui-'));
  const gcfg = path.join(dir, 'gitconfig');
  fs.writeFileSync(gcfg, '[user]\n\tname = Tess Ter\n\temail = tess@example.test\n');
  // fake names only: nothing here can be delivered to (or named after) a real session
  const env = { ...process.env, REPORT_HUB_DIR: dir, REPORT_TZ: 'UTC', REPORT_NO_AUTOSTART: '1', REPORT_TEAM_SYNC: 'off', REPORT_TEAM_GH: 'off', REPORT_TEAM_AGENTS: 'off', REPORT_DELIVER_ALLOW: FAKE, REPORT_AGENT_SESSION: '', CLAUDE_SESSION_NAME: '', GIT_CONFIG_GLOBAL: gcfg, GIT_CONFIG_NOSYSTEM: '1' };
  Object.assign(process.env, { GIT_CONFIG_GLOBAL: gcfg, GIT_CONFIG_NOSYSTEM: '1' }); // the comments this process seeds are signed by the same git user the hub calls "me"
  const cli = (...a) => execFileSync('node', [path.join(S, 'hub.mjs'), ...a], { env, encoding: 'utf8' });
  const f = path.join(dir, 'r.md'); fs.writeFileSync(f, A);
  const id = cli('add', f, '--author', FAKE).match(/^added (\S+)/m)[1];
  fs.writeFileSync(f, B);
  cli('update', id, f, '--agent-session', FAKE); // three update notes by Claude (TL;DR, Risks, New findings)
  const f2 = path.join(dir, 'other.md'); fs.writeFileSync(f2, '# Other plan\n\nA second report with one line.\n');
  const id2 = cli('add', f2, '--author', FAKE).match(/^added (\S+)/m)[1];
  // the people cache people.mjs writes after `gh api user` (fresh, so it is never refreshed: no gh call)
  fs.writeFileSync(path.join(dir, '.hub-people.json'), JSON.stringify({ at: new Date().toISOString(), meLogin: 'tester-me', me: { login: 'tester-me', name: 'Tess Ter', avatar: face('#6c5ce7') }, people: [{ login: 'tester-me', name: 'Tess Ter', email: 'tess@example.test', avatar: face('#6c5ce7') }, { login: 'alice-mate', name: 'Alice Ng', email: 'alice@example.test', avatar: face('#2a9d8f') }] }));
  // setup data (not user actions): T1 mine + a Claude reply; T2 Alice's + my reply; T3 Alice's alone; T4 mine, resolved
  const { applyToFile, load, save } = await import(path.join(S, 'comments-store.mjs'));
  const cf = path.join(dir, 'reports', id, 'comments.json');
  const add = (quote, headingId, text) => { const before = new Set(load(cf).threads.map((t) => t.id)); return applyToFile(cf, { op: 'add', anchor: { quote, headingId }, text, author: 'you' }).threads.find((t) => !before.has(t.id)).id; };
  const T1 = add('Ship on Friday', 'timeline', 'Which Friday?');
  const T2 = add('Tests are slow', 'risks', 'How slow?');
  const T3 = add('Disk may fill up', 'risks', 'Seen it twice.');
  const T4 = add('Intro line one', '', 'Old question.');
  applyToFile(cf, { op: 'reply', threadId: T2, text: 'About ten minutes.', author: 'you' });
  applyToFile(cf, { op: 'resolve', threadId: T4 });
  applyToFile(path.join(dir, 'reports', id2, 'comments.json'), { op: 'add', anchor: { quote: 'one line' }, text: 'Only me here.', author: 'you' });
  const doc0 = load(cf);
  for (const t of doc0.threads) if (t.id === T2 || t.id === T3) t.messages[0].by = { name: 'Alice Ng', email: 'alice@example.test' };
  save(cf, doc0);
  const reply = (tid, text) => execFileSync('node', [path.join(S, 'comments.mjs'), 'reply', cf, tid, text, '--agent-session', FAKE], { env });
  reply(T1, 'This Friday, the 11th.');
  const NOTES = load(cf).threads.filter((t) => t.kind === 'update').map((t) => t.id);
  const statusOf = () => Object.fromEntries(load(cf).threads.map((t) => [t.id, t.status]));
  const hp = await startHub(S, env), BASE = hp.base;
  const shot = async (page, n) => (await sleep(500) /* cards that leave slide out first */, page.screenshot({ path: path.join(SHOTS, `authors-${label}-${n}.png`) }));
  const browser = await chromium.launch();
  let step = ''; // the last click / tap target, named when a run stops early
  try {
    const ctx = await browser.newContext({ viewport, colorScheme: scheme, ...(touch ? { hasTouch: true, isMobile: true } : {}) });
    const page = await ctx.newPage(); page.setDefaultTimeout(8000);
    const errs = []; page.on('pageerror', (e) => errs.push(e.message));
    page.on('dialog', (d) => { errs.push(`browser dialog: ${d.message()}`); d.dismiss().catch(() => {}); });
    const ev = (fn, arg) => page.evaluate(fn, arg); // READS only
    const until = async (fn, arg, ms = 8000) => { const t0 = Date.now(); for (;;) { let v = null; try { v = await ev(fn, arg); } catch {} if (v) return v; if (Date.now() - t0 > ms) return null; await sleep(150); } };
    const act = async (sel, opt) => { const loc = page.locator(sel, opt); step = sel; await loc.scrollIntoViewIfNeeded({ timeout: 4000 }).catch(() => {}); return touch ? loc.tap({ timeout: 8000 }) : loc.click({ timeout: 8000 }); };
    const av = (k) => `#cauthors button[data-login="${k}"]`;
    const openSheet = async () => { if (!touch) return; if (!(await ev(() => document.querySelector('aside.margin').classList.contains('open')))) { await act('#cmtBtn'); await until(() => document.querySelector('aside.margin').classList.contains('open')); await sleep(400); } };
    const grid = () => ev(() => [...document.querySelectorAll('#cauthors button')].map((b) => { const im = b.querySelector('img'), inn = b.querySelector('.in'); return { k: b.dataset.login, kind: b.getAttribute('data-kind') /* stamped by the author colour registry */, on: b.getAttribute('aria-pressed') === 'true', cls: b.className, title: b.title, label: b.getAttribute('aria-label'), img: !!(im && im.complete && im.naturalWidth > 0), txt: b.textContent.trim(), spark: inn ? /data:image\/svg\+xml/.test(getComputedStyle(inn).backgroundImage) : false, w: Math.round(b.getBoundingClientRect().width), h: Math.round(b.getBoundingClientRect().height) }; }));
    const chips = () => ev(() => Object.fromEntries([...document.querySelectorAll('#cfilter .chip')].filter((b) => !b.hidden).map((b) => [b.dataset.f, +b.querySelector('b').textContent])));
    const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    const cards = () => ev(() => [...document.querySelectorAll('#threads .th[data-t]')].map((c) => ({ id: c.dataset.t, upd: c.classList.contains('upd'), col: c.classList.contains('collapsed'), act: c.classList.contains('act') })));
    const same = (list, ids) => eq(list.map((c) => c.id).sort(), [...ids].sort());
    const view = () => ev(() => ({ pos: document.querySelector('#cpos').textContent.trim(), who: (document.querySelector('#cauthors .pwho') || {}).textContent || '', on: [...document.querySelectorAll('#cauthors button[aria-pressed="true"]')].map((b) => b.dataset.login), empty: (document.querySelector('#threads .empty') || {}).textContent || '' }));
    const pressed = (keys) => until((ks) => JSON.stringify([...document.querySelectorAll('#cauthors button[aria-pressed="true"]')].map((b) => b.dataset.login)) === JSON.stringify(ks), keys);
    const row = () => ev(() => { const col = document.querySelector('.mhead').getBoundingClientRect(), cs = [...document.querySelectorAll('#cfilter .chip')].filter((b) => !b.hidden), tops = [...new Set(cs.map((b) => Math.round(b.getBoundingClientRect().top)))], f = document.querySelector('#cfilter').getBoundingClientRect(), g = document.querySelector('#cauthors').getBoundingClientRect();
      return { keys: cs.map((b) => b.dataset.f), rows: tops.length, inside: f.left >= col.left - 1 && f.right <= Math.min(innerWidth, col.right) + 1 && g.left >= col.left - 1 && g.right <= Math.min(innerWidth, col.right) + 1, cut: cs.filter((b) => b.scrollWidth > b.clientWidth + 1).map((b) => b.dataset.f), above: g.bottom <= f.top + 1, colW: Math.round(document.querySelector('aside.margin').getBoundingClientRect().width), side: document.documentElement.scrollWidth <= innerWidth + 1, text: cs.map((b) => b.textContent.trim()).join(' | ') }; });

    await page.goto(`${BASE}r/${id}/`);
    await openSheet();
    await until(() => document.querySelectorAll('#cauthors .pav').length === 3 && document.querySelectorAll('#cauthors .pav img').length === 2 && [...document.querySelectorAll('#cauthors .pav img')].every((i) => i.complete && i.naturalWidth > 0));
    // ---- A1: the avatar grid: All, me, the teammate, Claude; names on hover ----
    const g0 = await grid();
    check(`A1 ${label}: the grid shows All, me, my teammate and Claude, in that order, with "All" on`, eq(g0.map((b) => b.k), ['', ME, MATE, CL]) && g0[0].on && g0.slice(1).every((b) => !b.on) && g0[0].txt === 'All', JSON.stringify(g0.map((b) => [b.k, b.on])));
    check(`A2 ${label}: me and the teammate show their GitHub face; Claude shows the orange spark (no letter)`, g0[1].img && g0[2].img && /pav-agent/.test(g0[3].cls) && g0[3].kind === 'claude' && g0[1].kind === 'you' && g0[2].kind === 'teammate' && g0[3].spark && !g0[3].img && g0[3].txt === '', JSON.stringify(g0.slice(1).map((b) => [b.img, b.spark, b.txt])));
    check(`A3 ${label}: hover text says who: name, @login (or the agent session), and how many threads`, g0[1].title === 'Tess Ter (@tester-me) (you) · 3 threads' && g0[2].title === 'Alice Ng (@alice-mate) · 2 threads' && g0[3].title === `Claude · ${FAKE} · 4 threads`, g0.slice(1).map((b) => b.title).join(' / '));
    check(`A4 ${label}: avatars are ${touch ? '40' : '28'} px discs (the shared people grid size)`, g0.slice(1).every((b) => b.w === (touch ? 40 : 28) && b.h === b.w), JSON.stringify(g0.map((b) => [b.w, b.h])));
    // ---- A5: one chip row, no Updates chip, the grid above it ----
    const r0 = await row(), c0 = await chips();
    check(`A5 ${label}: the chips are one row: Open, Unread, Resolved, All (no Updates chip), inside the column, the avatars above them`, eq(r0.keys, ['open', 'unread', 'resolved', 'all']) && r0.rows === 1 && r0.inside && r0.above && !r0.cut.length && r0.side, JSON.stringify(r0));
    check(`A6 ${label}: with nobody selected the chips count everyone's threads (Open 6, Unread 0, Resolved 1, All 7)`, eq(c0, { open: 6, unread: 0, resolved: 1, all: 7 }), JSON.stringify(c0));
    if (!touch) { await page.locator(av(CL)).hover(); await sleep(250); }
    await shot(page, '1-all');
    // a Claude reply arrives live on my thread: it is unread
    reply(T1, 'Confirmed with the team.');
    const live = await until(() => document.querySelector('#cfilter .chip[data-f="unread"] b').textContent === '1');
    check(`A7 ${label}: a live Claude reply makes my thread unread (Unread 1)`, !!live, JSON.stringify(await chips()));

    // ---- A8: filter by me ----
    await act(av(ME));
    await pressed([ME]);
    const c1 = await chips(), k1 = await cards(), v1 = await view();
    check(`A8 ${label}: click my avatar -> only threads I started or replied in: Open 2, Unread 1, Resolved 1, All 3; "All" goes off; the line says "You"`, eq(c1, { open: 2, unread: 1, resolved: 1, all: 3 }) && same(k1, [T1, T2]) && v1.who === 'You' && eq(v1.on, [ME]), JSON.stringify({ c1, k1: k1.map((c) => c.id), v1 }));
    // ---- A9: the stepper follows the filter ----
    const p0 = v1.pos;
    await act('#cnext'); const p1 = await until(() => document.querySelector('#cpos').textContent.trim() === '2 / 2' && document.querySelector('#cpos').textContent.trim());
    const a1 = (await cards()).find((c) => c.act);
    await act('#cnext'); const p2 = await until(() => document.querySelector('#cpos').textContent.trim() === '1 / 2' && document.querySelector('#cpos').textContent.trim());
    const a2 = (await cards()).find((c) => c.act);
    check(`A9 ${label}: the stepper counts and walks only my threads (1 / 2 -> 2 / 2 -> wraps to 1 / 2), never a hidden one`, p0 === '1 / 2' && p1 === '2 / 2' && p2 === '1 / 2' && !!a1 && !!a2 && a1.id !== a2.id && [T1, T2].includes(a1.id) && [T1, T2].includes(a2.id), `${p0} ${p1} ${p2} ${a1 && a1.id} ${a2 && a2.id}`);
    await openSheet();
    await shot(page, '2-me');
    // ---- A10: me + Claude (multi-select) ----
    await act(av(CL));
    await pressed([ME, CL]);
    const c2 = await chips(), k2 = await cards(), v2 = await view();
    check(`A10 ${label}: add Claude -> threads by me OR Claude: Open 5, Resolved 1, All 6; the line says "You + Claude"; stepper 1 / 5`, c2.open === 5 && c2.resolved === 1 && c2.all === 6 && same(k2, [T1, T2, ...NOTES]) && v2.who === 'You + Claude' && v2.pos === '1 / 5', JSON.stringify({ c2, n: k2.length, v2 }));
    await shot(page, '3-me-claude');
    // ---- A11: Claude only: the update notes are here ----
    await act(av(ME));
    await pressed([CL]);
    const c3 = await chips(), k3 = await cards(), v3 = await view();
    check(`A11 ${label}: Claude alone -> my thread Claude replied in plus the 3 update notes: Open 4, Resolved 0, All 4; stepper 1 / 4`, c3.open === 4 && c3.resolved === 0 && c3.all === 4 && same(k3, [T1, ...NOTES]) && k3.filter((c) => c.upd).length === 3 && v3.who === 'Claude' && v3.pos === '1 / 4', JSON.stringify({ c3, n: k3.length, v3 }));
    await openSheet();
    await shot(page, '4-claude');
    // ---- A12: Collapse all works on the filtered threads only ----
    await act('.callx .cab:not(.rball):not([hidden])');
    await until(() => document.querySelectorAll('#threads .th.collapsed').length === 4);
    await act(av(''));
    await pressed(['']);
    const k4 = await cards();
    check(`A12 ${label}: Collapse all under the Claude filter collapses those 4 threads; back on All the other 2 are still open cards`, k4.length === 6 && same(k4.filter((c) => c.col), [T1, ...NOTES]) && same(k4.filter((c) => !c.col), [T2, T3]), JSON.stringify(k4.map((c) => [c.id, c.col])));
    await openSheet();
    await shot(page, '5-collapsed-all');
    await act(av(CL));
    await pressed([CL]);
    const btn = await ev(() => (document.querySelector('.callx .cab:not(.rball):not([hidden])') || {}).textContent);
    await act('.callx .cab:not(.rball):not([hidden])');
    const exp = await until(() => document.querySelectorAll('#threads .th[data-t]').length === 4 && !document.querySelector('#threads .th.collapsed'));
    check(`A13 ${label}: under the Claude filter the button reads "Expand all" and opens those threads again`, btn === 'Expand all' && !!exp, String(btn));
    // ---- A14: Resolve all works on the filtered threads only, with one Undo ----
    const bar = await until(() => { const b = document.querySelector('.callx .rball'); return b && !b.hidden && /all 4 comments/.test(b.getAttribute('aria-label') || '') && b.getAttribute('aria-label'); });
    await act('.callx .rball');
    const ask = await until(() => { const l = document.querySelector('.mhead .iui-line'); return l && /Resolve 4 comments\?/.test(l.textContent) && l.textContent; });
    await act('.mhead .iui-line .iui-ok');
    const done = await until(() => document.querySelector('#cfilter .chip[data-f="open"] b').textContent === '0' && /4 resolved/.test((document.querySelector('#iui-toast') || {}).textContent || '') && (document.querySelector('#threads .empty') || {}).textContent);
    const st1 = statusOf();
    check(`A14 ${label}: Resolve all under the Claude filter is labelled for 4, asks "Resolve 4 comments?", and resolves exactly those; the teammate's 2 threads stay open`, !!bar && !!ask && !!done && [T1, ...NOTES].every((t) => st1[t] === 'resolved') && st1[T2] === 'open' && st1[T3] === 'open', `${bar} / ${ask} / ${JSON.stringify(st1)}`);
    check(`A15 ${label}: the empty list says whose comments are missing and how to get back`, /No open comments by this author\. Press All to see everyone’s\./.test(String(done)), String(done));
    await shot(page, '6-resolved-claude');
    await act('#iui-toast .iui-undo');
    const back = await until(() => document.querySelector('#cfilter .chip[data-f="open"] b').textContent === '4');
    const st2 = statusOf();
    check(`A16 ${label}: Undo reopens exactly those 4`, !!back && [T1, ...NOTES, T2, T3].every((t) => st2[t] === 'open') && st2[T4] === 'resolved', JSON.stringify(st2));

    // ---- A17: remembered per report ----
    await page.reload();
    await openSheet();
    const kept = await pressed([CL]);
    const c5 = await chips();
    check(`A17 ${label}: after a reload the Claude filter is still on (All 4)`, !!kept && c5.all === 4, JSON.stringify(c5));
    await page.goto(`${BASE}r/${id2}/`);
    await openSheet();
    await until(() => document.querySelectorAll('#cauthors .pav').length === 1);
    const g2 = await grid();
    check(`A18 ${label}: another report has its own choice: only my avatar there, "All" on`, eq(g2.map((b) => [b.k, b.on]), [['', true], [ME, false]]), JSON.stringify(g2.map((b) => [b.k, b.on])));
    await page.goto(`${BASE}r/${id}/`);
    await openSheet();
    check(`A19 ${label}: back on the first report the Claude filter is still on`, !!(await pressed([CL])));

    // ---- A20: the teammate alone; an empty Unread list explains itself ----
    await act(av(CL));
    await pressed(['']);
    await act(av(MATE));
    await pressed([MATE]);
    const c6 = await chips(), k6 = await cards();
    check(`A20 ${label}: the teammate alone -> her 2 threads (one I replied in): Open 2, Unread 0, Resolved 0, All 2`, eq(c6, { open: 2, unread: 0, resolved: 0, all: 2 }) && same(k6, [T2, T3]), JSON.stringify({ c6, k6: k6.map((c) => c.id) }));
    await act('#cfilter .chip[data-f="unread"]');
    const e1 = await until(() => (document.querySelector('#threads .empty') || {}).textContent);
    check(`A21 ${label}: Unread for the teammate is empty and says so ("No unread comments by this author…")`, /No unread comments by this author\./.test(String(e1)) && (await view()).pos === '0 / 0', String(e1));
    await act('#cfilter .chip[data-f="open"]');
    await until(() => document.querySelectorAll('#threads .th[data-t]').length === 2);
    await openSheet();
    await shot(page, '7-teammate');
    // ---- A22: keyboard (desktop): Enter on an avatar toggles it and the focus stays on it ----
    if (!touch) {
      await page.locator(av(ME)).focus(); await page.keyboard.press('Enter');
      const kb = await pressed([ME, MATE]); // read in grid order
      const foc = await ev(() => document.activeElement && document.activeElement.dataset.login);
      await page.keyboard.press('Enter');
      const kb2 = await pressed([MATE]);
      check(`A22 ${label}: keyboard: Enter on my avatar adds me, Enter again removes me; the focus stays on that avatar`, !!kb && !!kb2 && foc === ME && (await ev(() => document.activeElement && document.activeElement.dataset.login)) === ME, String(foc));
    }
    // ---- A23: a hidden update note keeps its anchor in the report; a click on it clears the author filter and shows the note ----
    const bgn = await ev(() => [...new Set([...document.querySelectorAll('main.doc mark.cm.bgn')].map((m) => m.dataset.t))].length);
    if (touch) { await act('#closeSheet'); await sleep(400); }
    await act('main.doc mark.cm.bgn', { hasText: 'New findings' });
    const shown = await until(() => { const a = document.querySelector('#threads .th.upd.act'); return a && /Added this section/.test(a.textContent) && document.querySelector('#cauthors .pall').getAttribute('aria-pressed') === 'true'; });
    await sleep(700);
    const sheetCls = await ev(() => document.querySelector('aside.margin').className);
    check(`A23 ${label}: under the teammate filter Claude's 3 notes keep a quiet anchor; clicking one shows its card and switches back to All${touch ? ' (the sheet opens on it)' : ''}`, bgn === 3 && !!shown && (!touch || /\bopen\b/.test(sheetCls)), `bgn ${bgn} / ${sheetCls}`);
    // ---- A24 (desktop): the narrowest column (300 px): still one chip row, nothing cut, nothing outside ----
    if (!touch) {
      // drag the column's left edge far to the right (the page may still be scrolling to the note: read the grip again each try)
      let r1 = await row();
      for (let i = 0; i < 4 && r1.colW > 302; i++) {
        await sleep(600);
        const gb = await page.locator('#cgrip').boundingBox(), y = Math.min(viewport.height - 40, Math.max(120, gb.y + 200));
        await page.mouse.move(gb.x + gb.width / 2, y); await page.mouse.down(); await page.mouse.move(gb.x + 900, y, { steps: 8 }); await page.mouse.up();
        await sleep(400);
        r1 = await row();
      }
      check(`A24 ${label}: at the 300 px column the four chips are still one row, uncut, inside the column`, r1.colW <= 302 && r1.rows === 1 && r1.inside && !r1.cut.length && r1.side, JSON.stringify(r1));
      await shot(page, '8-narrow-300');
    } else {
      const r1 = await row();
      check(`A24 ${label}: on the phone sheet the four chips are one row, uncut, no sideways scroll`, r1.rows === 1 && r1.inside && !r1.cut.length && r1.side, JSON.stringify(r1));
      await shot(page, '8-sheet');
    }
    check(`A25 ${label}: no page errors, no browser dialogs`, !errs.length, errs.join(' | '));
  } catch (e) {
    check(`${label}: run completed`, false, `${String(e && e.message).split('\n')[0]} (at ${step})`);
  } finally {
    await browser.close(); hp.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const RUNS = [['1440', { width: 1440, height: 900 }, 'light', false], ['2400', { width: 2400, height: 1300 }, 'dark', false], ['390', { width: 390, height: 844 }, 'dark', true]];
for (const [label, vp, scheme, touch] of RUNS) { if (process.env.ONLY && process.env.ONLY !== label) continue; await run(`${label} ${scheme}${touch ? ' touch' : ''}`, vp, scheme, touch); }
console.log(results.join('\n'));
const failed = results.filter((r) => r.startsWith('FAIL')).length;
console.log(`\n${results.length - failed}/${results.length} passed; screenshots: ${SHOTS}`);
process.exit(failed ? 1 : 0);
