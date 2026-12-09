// Real-browser check of update notes + anchor colours by author. Not part of `node --test` (needs Playwright).
//   PLAYWRIGHT=<path to playwright> node scripts/__tests__/update-notes-ui.e2e.mjs [shotDir]     (ONLY=1440|2400|390 to run one)
// Real clicks / taps only (page.evaluate only READS state). Temp store + scratch hub on a free port (hub-proc.mjs).
// The hub sees a FAKE agent list (--agents-file) and REPORT_DELIVER_ALLOW names a fake session only, so no real agent
// session is ever reached. Runs 1440 light, 2400 dark and 390 touch. Each check is tagged R<n> = the row in ledgers/agentnotes.md.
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
const SHOTS = process.argv[2] || path.join(os.tmpdir(), 'update-notes-shots');
fs.mkdirSync(SHOTS, { recursive: true });
const results = [];
const check = (name, ok, extra = '') => { results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' - ' + extra : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const A = '# Rollout plan\n\nIntro line one.\n\n## TL;DR\n\nUpdated 10:00. All good.\n\n## Risks\n\n- Disk may fill up.\n- Tests are slow.\n\n## Old stuff\n\nThis part will be removed later on, it is long enough.\n\n## Timeline\n\nShip on Friday.\n';
const B = '# Rollout plan\n\nIntro line one.\n\n## TL;DR\n\nUpdated 10:30. All good.\n\n## Risks\n\n- Disk may fill up.\n- Tests are slow.\n- Memory is tight.\n\n## New findings\n\nSomething brand new here.\n\n## Timeline\n\nShip on Friday.\n';
// One fixed "you" for this test process (it writes the setup comments), the CLI and the hub. Without it "you" is
// whatever the machine has: on a cloud VM the hub learns a GitHub identity after the setup comment was written by
// "no git user", so my own comment turned into a teammate's (pink, not yellow) once /team/me answered.
process.env.REPORT_GIT_NAME = 'Test Reader'; process.env.REPORT_GIT_EMAIL = 'test.reader@example.com';
const OLD = 'fake-lane-notes', NEW = 'fake-lane-renamed', SID = 'sid-notes-0001';

async function run(label, viewport, scheme, touch) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'un-ui-'));
  // its own git user ("me"): a machine without one (a cloud sandbox, HOME=temp) signed my comments as nobody, and the
  // page then showed them as a teammate's. Set for this process (it seeds comments) and for the hub (via env below).
  const gcfg = path.join(dir, 'gitconfig'); fs.writeFileSync(gcfg, '[user]\n\tname = Tess Ter\n\temail = tess@example.test\n');
  Object.assign(process.env, { GIT_CONFIG_GLOBAL: gcfg, GIT_CONFIG_NOSYSTEM: '1' });
  // fake names only: nothing here can be delivered to (or named after) a real session
  const env = { ...process.env, REPORT_HUB_DIR: dir, REPORT_TZ: 'UTC', REPORT_DELIVER_ALLOW: OLD, REPORT_AGENT_SESSION: '', CLAUDE_SESSION_NAME: '' };
  const cli = (...a) => execFileSync('node', [path.join(S, 'hub.mjs'), ...a], { env, encoding: 'utf8' });
  const f = path.join(dir, 'r.md');
  fs.writeFileSync(f, A);
  const id = cli('add', f, '--author', OLD).match(/^added (\S+)/)[1];
  const rd = path.join(dir, 'reports', id), cf = path.join(rd, 'comments.json');
  const { hubOp } = await import(path.join(S, 'hub-store.mjs'));
  hubOp({ op: 'owner', id, owner: OLD, ownerSessionId: SID }, dir);
  // setup data (not user actions): my comment with a Claude reply, and a teammate's comment
  const { applyToFile, load, save } = await import(path.join(S, 'comments-store.mjs'));
  const mine = applyToFile(cf, { op: 'add', anchor: { quote: 'Ship on Friday', headingId: 'timeline' }, text: 'Which Friday?' }).threads[0];
  execFileSync('node', [path.join(S, 'comments.mjs'), 'reply', cf, mine.id, 'This Friday, the 11th.', '--agent-session', OLD], { env });
  applyToFile(cf, { op: 'add', anchor: { quote: 'Tests are slow', headingId: 'risks' }, text: 'How slow?' });
  const doc0 = load(cf); doc0.threads[1].messages[0].by = { name: 'Mai Tran', email: 'mai.tran@example.com' }; save(cf, doc0);
  const mateId = doc0.threads[1].id;
  const agents = path.join(dir, 'agents.json');
  fs.writeFileSync(agents, JSON.stringify([{ name: OLD, sessionId: SID, status: 'idle' }]));
  const hp = await startHub(S, env, { args: ['--agents-file', agents] }), BASE = hp.base;
  const shot = (page, n) => page.screenshot({ path: path.join(SHOTS, `notes-${label}-${n}.png`) });
  const browser = await chromium.launch();
  let step = ''; // the last click / tap target, named when a run stops early
  try {
    const ctx = await browser.newContext({ viewport, colorScheme: scheme, ...(touch ? { hasTouch: true, isMobile: true } : {}) });
    const page = await ctx.newPage();
    const errs = []; page.on('pageerror', (e) => errs.push(e.message));
    const frameOf = async () => { for (let i = 0; i < 100; i++) { const fr = page.frames().find((x) => x.url().includes(`/r/${id}/`)); if (fr) { try { await fr.waitForSelector('main.doc', { timeout: 2000 }); return fr; } catch {} } await sleep(100); } throw new Error('report frame not found'); };
    // READ state in the report frame (the frame reloads on a live update: retry on a fresh one)
    const ev = async (fn, arg) => { let last; for (let i = 0; i < 6; i++) { try { return await (await frameOf()).evaluate(fn, arg); } catch (e) { last = e; await sleep(300); } } throw last; };
    const until = async (fn, arg, ms = 10000) => { const t0 = Date.now(); for (;;) { let v = null; try { v = await ev(fn, arg); } catch {} if (v) return v; if (Date.now() - t0 > ms) return null; await sleep(200); } };
    const act = async (loc) => { step = String(loc); await loc.scrollIntoViewIfNeeded({ timeout: 5000 }).catch(() => {}); return touch ? loc.tap({ timeout: 8000 }) : loc.click({ timeout: 8000 }); };
    const L = async (sel, opt) => (await frameOf()).locator(sel, opt);
    const marks = () => ev(() => [...document.querySelectorAll('main.doc mark.cm')].map((m) => ({ text: m.textContent, cls: m.className, kind: m.dataset.kind || '', title: m.title, bg: getComputedStyle(m).backgroundColor, c: ((a) => (a.content === '""' && /data:image\/svg\+xml/.test(a.backgroundImage) ? 'spark' : a.content))(getComputedStyle(m, '::after')) }))); // Claude's marker = the orange spark glyph (no letter)
    const chips = () => ev(() => Object.fromEntries([...document.querySelectorAll('#cfilter .chip')].map((b) => [b.dataset.f, b.hidden ? 'hidden' : b.querySelector('b').textContent])));
    const cards = () => ev(() => [...document.querySelectorAll('#threads .th')].map((c) => ({ upd: c.classList.contains('upd'), res: c.classList.contains('res'), act: c.classList.contains('act'), text: c.textContent })));
    const threadsNow = () => load(cf).threads;

    await page.goto(BASE + '#' + id);
    await until(() => document.querySelectorAll('main.doc mark.cm').length >= 2);
    // ---- R1: before any update: no Updates chip; my comment yellow (+C once Claude replied); a teammate's in their own colour ----
    const c0 = await chips(), m0 = await marks();
    const my0 = m0.find((m) => m.text.includes('Ship on Friday')), mate0 = m0.find((m) => m.text.includes('Tests are slow'));
    check(`R1 ${label}: no update yet -> no Updates chip; Open 2`, c0.updates === undefined && c0.open === '2', JSON.stringify(c0));
    check(`R2 ${label}: my comment has my own (purple) anchor, with Claude's orange spark because Claude replied; hover says who and which session`, !!my0 && my0.kind === 'you' && /\bcc\b/.test(my0.cls) && my0.c === 'spark' && my0.title === `You · Claude replied · ${OLD}`, JSON.stringify(my0));
    check(`R3 ${label}: a teammate's comment has its own colour and their name on hover`, !!mate0 && mate0.kind === 'teammate' && mate0.title === 'Mai Tran' && mate0.bg !== my0.bg && mate0.c !== '"C"', JSON.stringify(mate0));
    await shot(page, '1-before');

    // ---- R4: the agent updates the report (CLI, with one --note): notes arrive live ----
    fs.writeFileSync(f, B);
    const out = cli('update', id, f, '--agent-session', OLD, '--note', 'Risks: memory risk added after the load test');
    check(`R4 ${label}: hub.mjs update reports the notes it wrote`, /update notes: 1 added, 2 changed, 1 removed \(1 in your words\)/.test(out), out.split('\n').slice(1, 3).join(' / '));
    const live = await until(() => { const b = document.querySelector('#cfilter .chip[data-f="open"]'), a = document.querySelector('#cauthors button[data-login="agent:claude"]'); return b && a && b.querySelector('b').textContent === '5' && /· 4 threads$/.test(a.title) && document.querySelectorAll('main.doc mark.cm[data-kind="claude"]').length >= 3; }, null, 15000);
    check(`R5 ${label}: the 3 notes appear on their own (no reload): Open 5, and Claude's avatar in the author filter counts 4 threads`, !!live);
    const c1 = await chips();
    const top = await ev(() => ({ jump: document.querySelector('#ccount').textContent, /* topbar lane: the "Comments n" segment left the column; the top-bar Comments count is the same number */ fab: (document.querySelector('#cfab b') || {}).textContent }));
    check(`R6 ${label}: notes are real comments: open and unread until seen (Open 5, Unread 3, Comments 5)`, c1.open === '5' && c1.unread === '3' && c1.updates === undefined && top.jump === '5' && top.fab === '5', JSON.stringify({ c1, top }));
    const m1 = await marks(), pur = m1.filter((m) => m.kind === 'claude');
    check(`R7 ${label}: each added / changed section heading has an orange Claude anchor with the orange spark, and "Claude · session" on hover`,
      pur.map((m) => m.text).join('|') === 'TL;DR|Risks|New findings' && pur.every((m) => m.c === 'spark' && m.title === `Claude · ${OLD} · update note` && m.bg !== my0.bg && m.bg !== mate0.bg), JSON.stringify(pur));
    const my1 = m1.find((m) => m.text.includes('Ship on Friday'));
    check(`R8 ${label}: my own anchor is unchanged by the update`, !!my1 && my1.bg === my0.bg && my1.kind === 'you', JSON.stringify(my1));
    if (!touch) await (await L('mark.cm[data-kind="claude"]', { hasText: 'Risks' })).hover().catch(() => {});
    await sleep(300);
    await shot(page, '2-anchors');

    // ---- R9: click a purple anchor -> its card opens in Open, a normal card with an "Update" tag, and it is seen ----
    await act(await L('mark.cm[data-kind="claude"]', { hasText: 'New findings' }));
    if (touch) await until(() => document.querySelector('aside.margin').classList.contains('open') || null, null, 3000);
    const opened = await until(() => { const a = document.querySelector('#threads .th.upd.act'); return a && /Added this section/.test(a.textContent) && a.querySelector('.utag') && a.querySelector('.rin textarea') && a.querySelector('.xpb') && a.querySelector('.clb') && document.querySelector('#cfilter .chip[data-f="unread"] b').textContent === '2'; });
    check(`R9 ${label}: clicking a purple anchor opens its card: "Update" tag, reply box, Expand + Collapse; seen -> Unread 2`, !!opened);
    // the notes are Claude's: the Claude avatar of the author filter shows them (with my thread Claude replied in)
    await act(await L('#cauthors button[data-login="agent:claude"]'));
    await until(() => !!document.querySelector('#cauthors button[data-login="agent:claude"][aria-pressed="true"]') && document.querySelectorAll('#threads .th.upd').length === 3 && document.querySelectorAll('#threads .th[data-t]').length === 4);
    const k1 = (await cards()).filter((c) => c.upd);
    const txt = k1.map((c) => c.text).join(' || ');
    check(`R10 ${label}: three note cards: Changed (the diff in its own words), Changed (the agent's words, then the diff) + Removed, Added (its first line); each with the time`,
      k1.length === 3 && k1.every((c) => c.upd) && /Changed: "Updated 10:00\. All good\." → "Updated 10:30\. All good\." \(\d\d:\d\d\)/.test(txt) && /Changed: memory risk added after the load test · added "Memory is tight\." \(\d\d:\d\d\)/.test(txt) && /Removed section 'Old stuff' \(\d\d:\d\d\)/.test(txt) && /Added this section: "Something brand new here\." \(\d\d:\d\d\)/.test(txt), txt.slice(0, 300));
    const who = await ev(() => [...document.querySelectorAll('#threads .th.upd .who.claude')].map((w) => w.textContent));
    check(`R11 ${label}: every note is signed "Claude · <session>"`, who.length === 4 && who.every((w) => w.replace(/\s+/g, ' ').includes('Claude ·') && w.includes('fake-lane-notes')), who.join(' | '));
    const bar0 = await ev(() => { const b = document.querySelector('.callx .rball'), c = [...document.querySelectorAll('.callx .cab:not(.rball)')].find((x) => !x.hidden), p = document.querySelector('#cpos'); if (!b || b.hidden || !c) return null; const rb = b.getBoundingClientRect(), rc = c.getBoundingClientRect(), rp = p.getBoundingClientRect(); return { sameRow: Math.abs((rb.top + rb.bottom) / 2 - (rc.top + rc.bottom) / 2) < 3 && Math.abs((rb.top + rb.bottom) / 2 - (rp.top + rp.bottom) / 2) < 6, leftOf: rb.right <= rc.left + 1, label: b.getAttribute('aria-label'), dot: getComputedStyle(c, '::before').content, noBar: !document.querySelector('#updbar') }; });
    check(`R12 ${label}: "Resolve all" is a text button in the stepper row, left of "Collapse all" with a dot between; no separate bar`, !!bar0 && bar0.sameRow && bar0.leftOf && bar0.label === 'Resolve all 4 comments' /* authorfilter: under the Claude filter = 3 notes + my thread Claude replied in */ && /·/.test(bar0.dot) && bar0.noBar, JSON.stringify(bar0));
    // ---- R13: Show removed text ----
    const rmt = await L('.th.upd .rmt');
    await act(rmt);
    const rm = await until(() => { const b = document.querySelector('.th.upd .rmt'), x = document.querySelector('.th.upd .rmtext'); return b && x && !x.hidden && b.getAttribute('aria-expanded') === 'true' && b.textContent === 'Hide removed text' && x.textContent; });
    check(`R13 ${label}: "Show removed text" shows the old section text`, !!rm && /Old stuff/.test(rm) && /This part will be removed later on/.test(rm), String(rm).slice(0, 80));
    await sleep(300);
    await shot(page, '3-updates');
    // inside the comments column (its header's box), not just inside the window
    const fit = await ev(() => { const w = innerWidth, col = document.querySelector('.mhead').getBoundingClientRect(); const bad = [...document.querySelectorAll('.callx .rball,.callx,#cauthors,#cfilter .chip,#cfilter')].filter((e) => { const r = e.getBoundingClientRect(); return !(r.width > 0 && r.left >= col.left - 1 && r.right <= Math.min(w, col.right) + 1); }).map((e) => e.id || e.className); const cards = [...document.querySelectorAll('.th.upd')].every((e) => { const r = e.getBoundingClientRect(); return r.left >= -1 && r.right <= w + 1; }); return { ok: !bad.length && cards && document.documentElement.scrollWidth <= w + 1, bad }; });
    check(`R14 ${label}: the chip row and the Resolve all bar stay inside the comments column; cards fit the screen (no sideways scroll)`, !!fit && fit.ok, JSON.stringify(fit));

    // ---- R23: reply on a note = a follow-up to the note's agent session (a fake one: queued in this store's inbox) ----
    const rk = await L('.th.upd', { hasText: 'memory risk added' });
    const fu = await ev(() => { const c = [...document.querySelectorAll('.th.upd')].find((x) => /memory risk added/.test(x.textContent)); return c && (c.querySelector('.fuline') || {}).textContent; });
    await act(rk.locator('.rlink'));
    await until(() => { const c = [...document.querySelectorAll('.th.upd')].find((x) => /memory risk added/.test(x.textContent)); return c && document.activeElement === c.querySelector('.rin textarea'); }, null, 4000);
    await page.keyboard.type('Why is memory tight?');
    await act(rk.locator('.rin .btn.pri'));
    const riskId = threadsNow().find((t) => t.kind === 'update' && t.anchor.headingId === 'risks').id;
    const sent = await until(() => [...document.querySelectorAll('.th.upd')].some((x) => /Why is memory tight\?/.test(x.textContent)) || null);
    let inboxTxt = ''; for (let i = 0; i < 40 && !inboxTxt.includes(riskId); i++) { await sleep(250); inboxTxt = fs.existsSync(path.join(dir, 'inbox')) ? fs.readdirSync(path.join(dir, 'inbox')).filter((x) => x.endsWith('.jsonl')).map((x) => fs.readFileSync(path.join(dir, 'inbox', x), 'utf8')).join('\n') : ''; }
    check(`R23 ${label}: replying on a note says "Replying to Claude · ${OLD}" and goes to that (fake) session as a follow-up`, !!sent && /Replying to Claude/.test(fu || '') && inboxTxt.includes(riskId) && /follow-up/.test(inboxTxt) && /Why is memory tight|memory/.test(inboxTxt), `${fu} / ${inboxTxt.slice(0, 160)}`);
    await sleep(300);
    await shot(page, '3b-reply');

    // ---- R15: resolve one note in one click ----
    await act((await L('.th.upd', { hasText: 'Updated 10:30' })).locator('button[title="Resolve"]'));
    const openN = (n) => until((x) => document.querySelector('#cfilter .chip[data-f="open"] b').textContent === String(x), n);
    const one = await until(() => document.querySelector('#cfilter .chip[data-f="open"] b').textContent === '3' && document.querySelectorAll('#threads .th.upd').length === 2);
    const tl = threadsNow().find((t) => t.kind === 'update' && t.anchor.headingId === 'tl-dr');
    check(`R15 ${label}: one click resolves a note (2 notes left, Open 3 under the Claude filter, saved as resolved)`, !!one && tl.status === 'resolved');
    // ---- R16: Resolve all (shared inline confirm) resolves what the Claude filter shows, Undo, again ----
    await act(await L('.callx .rball'));
    const ask = await until(() => { const l = document.querySelector('.mhead .iui-line'); return l && /Resolve 3 comments\?/.test(l.textContent) && l.querySelector('.iui-ok') && l.querySelector('.iui-cancel') && document.querySelector('#cfilter .chip[data-f="open"] b').textContent === '3' && l.textContent; });
    await shot(page, '3c-ask');
    await act(await L('.mhead .iui-line .iui-ok'));
    const all0 = await until(() => document.querySelector('#cfilter .chip[data-f="open"] b').textContent === '0' && /No open comments by this author\./.test(document.querySelector('#threads').textContent) && document.querySelector('.callx .rball').hidden);
    const toast = await ev(() => { const x = document.querySelector('#iui-toast.on'); return x ? x.textContent : ''; });
    const logOps = fs.readFileSync(cf.replace(/\.json$/, '.log.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l).op.op);
    check(`R16 ${label}: Resolve all asks "Resolve 3 comments?" (2 notes + my thread Claude replied in), clears the list in one saved step, then "3 resolved · Undo"; the button hides`, !!ask && !!all0 && /^3 resolved/.test(toast) && /Undo/.test(toast) && logOps.filter((o) => o === 'resolve-many').length === 1 && threadsNow().filter((t) => t.kind === 'update').every((t) => t.status === 'resolved'), `${ask} / ${toast} / ${logOps.slice(-3).join(',')}`);
    await shot(page, '3d-toast');
    await act(await L('#iui-toast .iui-undo'));
    const undone = await until(() => document.querySelector('#cfilter .chip[data-f="open"] b').textContent === '3' && document.querySelectorAll('#threads .th.upd').length === 2);
    check(`R17 ${label}: Undo brings back exactly the 3 threads it resolved (the note resolved by hand stays resolved)`, !!undone && threadsNow().find((t) => t.anchor.headingId === 'tl-dr' && t.kind === 'update').status === 'resolved' && threadsNow().filter((t) => t.kind !== 'update').every((t) => t.status === 'open'));
    await act(await L('.callx .rball'));
    await act(await L('.mhead .iui-line .iui-ok'));
    await openN(0);
    await sleep(touch ? 400 : 200);
    await shot(page, '4-resolved-all');
    // ---- R18: back to everyone (the "All" avatar pill), then the All chip: the resolved notes next to the 2 comments;
    //      the teammate's comment was never touched; Reopen brings back mine (resolved with the Claude filter) ----
    await act(await L('#cauthors .pall'));
    await until(() => document.querySelector('#cauthors .pall').getAttribute('aria-pressed') === 'true');
    await act(await L('#cfilter .chip[data-f="all"]'));
    const allv = await until(() => document.querySelectorAll('#threads .th.upd.res').length === 3 && document.querySelectorAll('#threads .th:not(.upd)').length === 2);
    const st0 = threadsNow().filter((t) => t.kind !== 'update').map((t) => t.status).join();
    await act((await L('.th:not(.upd)', { hasText: 'Which Friday?' })).locator('button[title="Reopen"]'));
    await openN(2);
    const c2 = await chips();
    const st = threadsNow().filter((t) => t.kind !== 'update').map((t) => t.status).join();
    check(`R18 ${label}: All lists the 3 resolved notes next to the 2 comments; the teammate's stayed open, and Reopen brings mine back (Open 2)`, !!allv && st0 === 'resolved,open' && c2.open === '2' && c2.updates === undefined && st === 'open,open', JSON.stringify(c2) + ' ' + st0 + ' -> ' + st);

    // ---- R24: Resolve all in Open: ask, Cancel, ask again, Resolve, Undo ----
    await act(await L('#cfilter .chip[data-f="open"]'));
    await until(() => { const b = document.querySelector('.callx .rball'); return b && !b.hidden && b.getAttribute('aria-label') === 'Resolve all 2 comments'; });
    await act(await L('.callx .rball'));
    const ask2 = await until(() => { const l = document.querySelector('.mhead .iui-line'); return l && /Resolve 2 comments\?/.test(l.textContent); });
    await act(await L('.mhead .iui-line .iui-cancel'));
    const cancelled = await until(() => !document.querySelector('.mhead .iui-line') && !!document.querySelector('#cpos') && !document.querySelector('.callx .rball').hidden) && threadsNow().filter((t) => t.status === 'open').length === 2;
    // Esc cancels too (the shared confirm's keyboard rule); on a phone there is no keyboard, so only on desktop
    let escOk = true;
    if (!touch) { await act(await L('.callx .rball')); await until(() => !!document.querySelector('.mhead .iui-line')); await page.keyboard.press('Escape'); escOk = !!(await until(() => !document.querySelector('.mhead .iui-line'))) && threadsNow().filter((t) => t.status === 'open').length === 2; }
    await act(await L('.callx .rball'));
    await act(await L('.mhead .iui-line .iui-ok'));
    const none = await until(() => document.querySelector('#cfilter .chip[data-f="open"] b').textContent === '0' && !!document.querySelector('#iui-toast.on')) && threadsNow().every((t) => t.status === 'resolved');
    const toast2 = await ev(() => { const x = document.querySelector('#iui-toast.on'); return x ? x.textContent : ''; });
    const hid = await ev(() => document.querySelector('.callx .rball').hidden);
    await shot(page, '4b-resolved-open');
    await act(await L('#iui-toast .iui-undo'));
    const back = await until(() => document.querySelector('#cfilter .chip[data-f="open"] b').textContent === '2') && threadsNow().filter((t) => t.kind !== 'update').every((t) => t.status === 'open');
    check(`R24 ${label}: Resolve all in Open asks "Resolve 2 comments?"; Cancel${touch ? '' : ' and Esc'} keep them; Resolve clears them and hides the button; "2 resolved · Undo" brings both back`, !!ask2 && !!cancelled && escOk && !!none && hid && /^2 resolved/.test(toast2) && !!back, toast2);

    // ---- R19: a note alone is never "needs you" and never sent; the note I replied in went, as a follow-up ----
    const ny = await (await fetch(BASE + 'needs-you?scope=all')).json();
    const hub = await (await fetch(BASE + 'hub.json')).json();
    const noteIds = threadsNow().filter((t) => t.kind === 'update' && t.id !== riskId).map((t) => t.id);
    const ref = execFileSync('node', [path.join(S, 'hub.mjs'), 'ref', id], { env, encoding: 'utf8' });
    check(`R19 ${label}: unreplied notes are not in the Inbox, not in the agent's reference, never queued; open count = 2 comments`,
      ny.items.every((i) => !(i.target && noteIds.includes(i.target.id))) && hub.reports.find((r) => r.id === id).open === 2 && noteIds.every((n) => !ref.includes('#' + n) && !inboxTxt.includes(n)), `${ny.items.map((i) => i.kind).join()} / open ${hub.reports.find((r) => r.id === id).open}`);
    // ---- R20: the same update again adds nothing ----
    const before = fs.readFileSync(cf, 'utf8');
    const out2 = cli('update', id, f, '--agent-session', OLD, '--note', 'Risks: memory risk added after the load test');
    check(`R20 ${label}: running the identical update again adds no note`, fs.readFileSync(cf, 'utf8') === before && !/update notes: \d/.test(out2), out2.split('\n').slice(1).join(' / '));

    // ---- R21: the session is renamed: the anchor and the card show its current name ----
    // the update above re-rendered the report, so the page reloads its frame (on a phone the comments sheet closes):
    // wait for that, open the sheet again like a user would, and make sure All is the filter
    await sleep(1500);
    await until(() => document.querySelectorAll('main.doc mark.cm').length >= 2);
    if (touch && !(await ev(() => document.querySelector('aside.margin').classList.contains('open')))) { await act(await L('#cfab')); await until(() => document.querySelector('aside.margin').classList.contains('open')); await sleep(350); }
    if (!(await ev(() => !!document.querySelector('#cfilter .chip[data-f="all"].on')))) await act(await L('#cfilter .chip[data-f="all"]'));
    await until(() => document.querySelectorAll('#threads .th.upd.res').length === 3);
    await act((await L('.th.upd', { hasText: 'Added this section' })).locator('button[title="Reopen"]'));
    await until(() => document.querySelector('#cfilter .chip[data-f="open"] b').textContent === '3'); // my 2 comments + the reopened note
    fs.writeFileSync(agents, JSON.stringify([{ name: NEW, sessionId: SID, status: 'idle' }]));
    await page.reload();
    const ren = await until(() => { const m = document.querySelector('main.doc mark.cm[data-kind="claude"]'), w = document.querySelector('#threads .th.upd:not(.res) .who.claude'); return m && w && /fake-lane-renamed/.test(m.title) && /fake-lane-renamed/.test(w.textContent) && { title: m.title, who: w.textContent, was: w.title }; }, null, 12000);
    check(`R21 ${label}: after a rename the hover and the card show the session's current name ("was ${OLD}" on the card)`, !!ren && ren.title === `Claude · ${NEW} · update note` && ren.was.includes(`was ${OLD}`), JSON.stringify(ren));
    await sleep(300);
    await shot(page, '5-renamed');
    check(`R22 ${label}: no page errors`, !errs.length, errs.join(' | '));
  } catch (e) {
    check(`${label}: run completed`, false, `${String(e && e.message).split('\n')[0]} (at ${step})`);
  } finally { await browser.close().catch(() => {}); hp.stop(); await sleep(200); }
}

const ONLY = process.env.ONLY || '';
if (!ONLY || ONLY === '1440') await run('1440-light', { width: 1440, height: 900 }, 'light', false);
if (!ONLY || ONLY === '2400') await run('2400-dark', { width: 2400, height: 1300 }, 'dark', false);
if (!ONLY || ONLY === '390') await run('390-touch', { width: 390, height: 844 }, 'light', true);
console.log(results.join('\n'));
console.log(`${results.filter((r) => r.startsWith('PASS')).length} passed, ${results.filter((r) => r.startsWith('FAIL')).length} failed`);
process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
