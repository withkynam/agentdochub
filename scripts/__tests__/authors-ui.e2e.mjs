// Real-browser check of the author colour system (templates/report/authors.js + authors.css). Not part of `node --test`.
//   PLAYWRIGHT=<path to playwright> node scripts/__tests__/authors-ui.e2e.mjs [shotDir]     (ONLY=1440|2400|390 to run one)
// Real clicks / taps only: page.evaluate only READS state, with one marked exception (A11 registers a fake agent kind in
// the page, which is the thing under test: "one registry entry, zero other edits"). Temp store + scratch hub on a free
// port (hub-proc.mjs); the hub sees a FAKE agent list and REPORT_DELIVER_ALLOW names a fake session only.
// Runs 1440 light, 2400 dark and 390 touch. Each check is tagged A<n> = the row in ledgers/colors.md.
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
const SHOTS = process.argv[2] || path.join(os.tmpdir(), 'authors-shots');
fs.mkdirSync(SHOTS, { recursive: true });
const results = [];
const check = (name, ok, extra = '') => { results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' - ' + extra : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const DEC = '```decision\n{"question":"Roll out to everyone now?","options":["Yes, today","Wait one week"],"recommended":"Wait one week","why":"One more week of data costs little."}\n```';
const A = `# Colours plan\n\nIntro line one.\n\n## TL;DR\n\nUpdated 10:00. All good.\n\n## Risks\n\n- Disk may fill up.\n- Tests are slow.\n\n## Choice\n\n${DEC}\n\n## Timeline\n\nShip on Friday. We Move the folders first.\n`;
const B = A.replace('Updated 10:00. All good.', 'Updated 10:30. Still good.');
const LANE = 'fake-lane-colors', SID = 'sid-colors-0001';
// the colours the user asked for (computed values)
const ORANGE = 'rgb(217, 119, 87)', CODEX = 'rgb(14, 154, 167)', FAKE = 'rgb(18, 52, 86)';
const MATES = ['rgb(46, 159, 107)', 'rgb(217, 72, 139)', 'rgb(59, 130, 214)'];
const HUB_YELLOW = 'rgb(199, 154, 43)';

async function run(label, viewport, scheme, touch) {
  const PURPLE = scheme === 'dark' ? 'rgb(124, 92, 255)' : 'rgb(123, 92, 240)', YELLOW = scheme === 'dark' ? 'rgb(194, 147, 55)' : 'rgb(217, 166, 64)';
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'au-ui-'));
  const env = { ...process.env, REPORT_HUB_DIR: dir, REPORT_TZ: 'UTC', REPORT_DELIVER_ALLOW: LANE, REPORT_AGENT_SESSION: '', CLAUDE_SESSION_NAME: '',
    // a fixed fake "me": without it the writer comes from the machine (git config, gh, $USER) and differs per host
    REPORT_GIT_NAME: 'Tess Ter', REPORT_GIT_EMAIL: 'tess.ter@example.com' };
  // the setup below writes comments IN this process (applyToFile), so the fake "me" must be in our own env too
  process.env.REPORT_GIT_NAME = env.REPORT_GIT_NAME; process.env.REPORT_GIT_EMAIL = env.REPORT_GIT_EMAIL;
  const cli = (...a) => execFileSync('node', [path.join(S, 'hub.mjs'), ...a], { env, encoding: 'utf8' });
  const f = path.join(dir, 'r.md');
  fs.writeFileSync(f, A);
  const id = cli('add', f, '--author', LANE).match(/^added (\S+)/)[1];
  const cf = path.join(dir, 'reports', id, 'comments.json');
  const { hubOp } = await import(path.join(S, 'hub-store.mjs'));
  hubOp({ op: 'owner', id, owner: LANE, ownerSessionId: SID }, dir);
  // setup data (not user actions): a plain thread of mine, one of mine with a Claude reply, a teammate's, one of mine with a Codex reply
  const { applyToFile, load, save } = await import(path.join(S, 'comments-store.mjs'));
  const add = (quote, headingId, text) => { const d = applyToFile(cf, { op: 'add', anchor: { quote, headingId }, text }); return d.threads[d.threads.length - 1].id; };
  const plainId = add('Intro line one', '', 'Just a note of mine.');
  const repliedId = add('Ship on Friday', 'timeline', 'Which Friday?');
  const mateId = add('Tests are slow', 'risks', 'How slow?');
  const d0 = load(cf); d0.threads.find((t) => t.id === mateId).messages[0].by = { name: 'Mai Tran', email: 'mai.tran@example.com' }; save(cf, d0);
  const codexId = add('Disk may fill up', 'risks', 'How full?');
  // what the agents do AFTER the page is open (so it is unread, as in real use): a Claude reply, a Codex reply, and a
  // report update that leaves one update note (Claude's) on TL;DR
  const agentsAct = () => {
    execFileSync('node', [path.join(S, 'comments.mjs'), 'reply', cf, repliedId, 'This Friday, the 11th.', '--agent-session', LANE], { env });
    execFileSync('node', [path.join(S, 'comments.mjs'), 'reply', cf, codexId, 'About 80 percent.', '--agent-session', LANE], { env: { ...env, REPORT_AGENT_APP: 'codex' } });
    fs.writeFileSync(f, B);
    cli('update', id, f, '--agent-session', LANE, '--note', 'TL;DR: the time moved to 10:30');
  };
  const agents = path.join(dir, 'agents.json');
  fs.writeFileSync(agents, JSON.stringify([{ name: LANE, sessionId: SID, status: 'idle' }]));
  const hp = await startHub(S, env, { args: ['--agents-file', agents] }), BASE = hp.base;
  const browser = await chromium.launch();
  let step = '';
  try {
    const ctx = await browser.newContext({ viewport, colorScheme: scheme, ...(touch ? { hasTouch: true, isMobile: true } : {}) });
    const page = await ctx.newPage();
    const errs = []; page.on('pageerror', (e) => errs.push(e.message));
    const shot = (n) => page.screenshot({ path: path.join(SHOTS, `authors-${label}-${n}.png`) });
    const act = async (loc) => { step = String(loc); await loc.scrollIntoViewIfNeeded({ timeout: 5000 }).catch(() => {}); return touch ? loc.tap({ timeout: 8000 }) : loc.click({ timeout: 8000 }); };
    const until = async (fn, arg, ms = 10000) => { const t0 = Date.now(); for (;;) { let v = null; try { v = await page.evaluate(fn, arg); } catch {} if (v) return v; if (Date.now() - t0 > ms) return null; await sleep(200); } };
    const sheet = async (open) => { if (!touch) return; const isOpen = await page.evaluate(() => document.querySelector('aside.margin').classList.contains('open')); if (isOpen !== open) { await act(page.locator(open ? '#cmtBtn' : '#closeSheet')); await sleep(500); } };
    // READ: the colours of one thread, wherever they show (anchor, card, dot, collapsed row, tag, avatars)
    const look = (tid) => page.evaluate((t) => {
      const cs = (e, p) => (e ? getComputedStyle(e, p) : null), mk = document.querySelector(`main.doc mark.cm[data-t="${t}"]`), c = document.querySelector(`#threads .th[data-t="${t}"]`);
      const glyph = (st) => (st && /data:image\/svg\+xml/.test(st.backgroundImage) ? decodeURIComponent(st.backgroundImage) : '');
      const o = { mark: null, card: null };
      if (mk) { const s = cs(mk), a = cs(mk, '::after'); o.mark = { kind: mk.dataset.kind || '', kv: mk.dataset.kv || '', ak: mk.dataset.ak || '', line: s.borderBottomColor, bg: s.backgroundColor, glyph: glyph(a), title: mk.title }; }
      if (c) { const s = cs(c), q = c.querySelector('.q'), dot = cs(c.querySelector('.thh'), '::after'), cd = c.querySelector('.cdot'), ut = c.querySelector('.utag');
        o.card = { kind: c.dataset.kind || '', ak: c.dataset.ak || '', cls: c.className, bar: s.borderLeftColor, barW: s.borderLeftWidth, quote: q ? cs(q).borderLeftColor : '', dot: dot && dot.content !== 'none' ? dot.backgroundColor : '', cdot: cd ? cs(cd).backgroundColor : '', tag: ut ? cs(ut).color : '',
          avs: [...c.querySelectorAll('.msg .av')].map((a) => ({ kind: a.dataset.kind || '', label: a.getAttribute('aria-label') || '', bg: cs(a).backgroundColor, glyph: glyph(cs(a)), txt: a.textContent.trim() })) }; }
      return o; }, tid);

    // ---------- the report page ----------
    await page.goto(`${BASE}r/${id}/`);
    await until(() => document.querySelectorAll('main.doc mark.cm').length >= 4 && document.querySelectorAll('#threads .th').length >= 4, null, 15000);
    agentsAct();
    await until(() => document.querySelectorAll('#threads .th.unread').length >= 3 && !!document.querySelector('#threads .th.upd'), null, 20000);
    const noteId = await page.evaluate(() => (document.querySelector('#threads .th.upd') || { dataset: {} }).dataset.t || '');
    await sheet(true);
    const reg = await page.evaluate(() => ({ style: !!document.getElementById('author-kinds'), api: !!(window.Authors && window.Authors === window.__authors), kinds: window.Authors ? window.Authors.kinds().join(',') : '' }));
    check(`A1 ${label}: the registry is loaded: one generated style block, window.Authors, the five kinds`, reg.style && reg.api && reg.kinds === 'you,teammate,claude,codex,decision', JSON.stringify(reg));

    const plain = await look(plainId);
    check(`A2 ${label}: a human thread is purple: anchor underline, anchor tint, quote bar and my avatar; no agent mark`,
      plain.mark.kind === 'you' && plain.mark.line === PURPLE && plain.mark.bg !== 'rgba(0, 0, 0, 0)' && !plain.mark.glyph && plain.card.kind === 'you' && plain.card.quote === PURPLE && !/unread/.test(plain.card.cls) && plain.card.avs[0].kind === 'you' && plain.card.avs[0].bg === PURPLE, JSON.stringify(plain));
    const rep = await look(repliedId);
    check(`A3 ${label}: my thread with an unread Claude reply: the side bar stays purple (4 px), the unread dot is Claude orange`,
      rep.card.kind === 'you' && rep.card.ak === 'claude' && /unread/.test(rep.card.cls) && rep.card.bar === PURPLE && rep.card.barW === '4px' && rep.card.dot === ORANGE, JSON.stringify(rep.card));
    check(`A4 ${label}: its anchor stays purple and carries Claude's orange spark; Claude's avatar is the spark on a soft disc`,
      rep.mark.line === PURPLE && /#D97757/i.test(rep.mark.glyph) && (rep.mark.glyph.match(/<path/g) || []).length === 8 && rep.card.avs[1].kind === 'claude' && rep.card.avs[1].label === 'Claude' && /#D97757/i.test(rep.card.avs[1].glyph) && rep.card.avs[1].txt === '', JSON.stringify({ mark: rep.mark, av: rep.card.avs[1] }));
    const mate = await look(mateId);
    check(`A5 ${label}: a teammate's thread has their own palette colour (anchor, quote bar, avatar), not purple or orange`,
      mate.mark.kind === 'teammate' && /^[0-2]$/.test(mate.mark.kv) && MATES.includes(mate.mark.line) && mate.card.quote === mate.mark.line && mate.card.avs[0].bg === mate.mark.line, JSON.stringify(mate));
    const note = await look(noteId);
    check(`A6 ${label}: a Claude update note (open card) is orange everywhere: anchor, side bar, unread dot, quote bar, UPDATE tag`,
      !!noteId && note.mark.kind === 'claude' && note.mark.line === ORANGE && note.card.kind === 'claude' && /unread/.test(note.card.cls) && note.card.bar === ORANGE && note.card.dot === ORANGE && note.card.quote === ORANGE && note.card.tag === ORANGE, JSON.stringify(note));
    const cx = await look(codexId);
    check(`A7 ${label}: a Codex reply takes Codex's registry colour and mark: avatar "Codex", anchor mark and unread dot`,
      cx.card.kind === 'you' && cx.card.ak === 'codex' && cx.card.dot === CODEX && cx.card.avs[1].kind === 'codex' && cx.card.avs[1].label === 'Codex' && /#0E9AA7/i.test(cx.card.avs[1].glyph) && />Cx</.test(cx.card.avs[1].glyph) && /#0E9AA7/i.test(cx.mark.glyph) && /Codex replied/.test(cx.mark.title), JSON.stringify(cx));
    await page.locator(`#threads .th[data-t="${noteId}"]`).scrollIntoViewIfNeeded().catch(() => {});
    await sleep(300); await shot('1-open-cards');

    // ---------- collapse the Claude note by a real click: the collapsed row must stay orange (the reported bug) ----------
    await act(page.locator(`#threads .th[data-t="${noteId}"] .clb`));
    await until((t) => !!document.querySelector(`#threads .th.collapsed[data-t="${t}"]`), noteId);
    const col = await look(noteId);
    check(`A8 ${label}: the same note COLLAPSED: the row's dot and its side edge are Claude orange, not the purple accent`,
      /collapsed/.test(col.card.cls) && /unread/.test(col.card.cls) && col.card.kind === 'claude' && col.card.cdot === ORANGE && col.card.bar === ORANGE && col.card.cdot !== PURPLE, JSON.stringify(col.card));
    await act(page.locator(`#threads .th[data-t="${repliedId}"] .clb`));
    await until((t) => !!document.querySelector(`#threads .th.collapsed[data-t="${t}"]`), repliedId);
    const col2 = await look(repliedId);
    check(`A9 ${label}: my thread collapsed: purple side edge, orange dot (the unread reply is Claude's)`, col2.card.bar === PURPLE && col2.card.cdot === ORANGE, JSON.stringify(col2.card));
    await page.locator(`#threads .th[data-t="${noteId}"]`).scrollIntoViewIfNeeded().catch(() => {});
    await sleep(300); await shot('2-collapsed');
    // every kind collapsed side by side (for the eye), then all open again
    await act(page.locator('.callx .cab', { hasText: 'Collapse all' }));
    await until(() => document.querySelectorAll('#threads .th:not(.collapsed)').length === 0 && document.querySelectorAll('#threads .th.collapsed').length >= 5);
    const allCol = await page.evaluate(() => [...document.querySelectorAll('#threads .th.collapsed.unread')].map((c) => ({ kind: c.dataset.kind, ak: c.dataset.ak || '', bar: getComputedStyle(c).borderLeftColor, dot: getComputedStyle(c.querySelector('.cdot')).backgroundColor })));
    check(`A9b ${label}: Collapse all: every unread row's dot is its agent's colour and its edge its author's; none is the plain accent by default`,
      allCol.length === 3 && allCol.every((c) => (c.ak === 'claude' ? c.dot === ORANGE : c.ak === 'codex' ? c.dot === CODEX : false) && (c.kind === 'claude' ? c.bar === ORANGE : c.bar === PURPLE)), JSON.stringify(allCol));
    await page.evaluate(() => scrollTo(0, 0)).catch(() => {}); await sleep(400); await shot('2b-all-collapsed');
    await act(page.locator('.callx .cab', { hasText: 'Expand all' }));
    await until((t) => !!document.querySelector(`#threads .th[data-t="${t}"]:not(.collapsed)`), noteId);

    // ---------- a decision: the card in the report, then its row in the Decisions list ----------
    await sheet(false);
    const dec = await page.evaluate(() => { const d = document.querySelector('figure.decision'); return d ? { kind: d.dataset.kind || '', bar: getComputedStyle(d).borderLeftColor } : null; });
    check(`A10 ${label}: a decision card is yellow (its own kind), not purple or orange`, !!dec && dec.kind === 'decision' && dec.bar === YELLOW, JSON.stringify(dec));
    await act(page.locator('#needBtn'));
    const drow = await until(() => { const r = document.querySelector('#hlview .drow'), d = r && r.querySelector('.ddot'); return d ? { kind: r.dataset.kind || '', dot: getComputedStyle(d).backgroundColor } : null; });
    check(`A10b ${label}: its row in the Decisions list has the same yellow dot`, !!drow && drow.kind === 'decision' && drow.dot === YELLOW, JSON.stringify(drow));
    await shot('3-decisions');
    await act(page.locator('#repBtn'));
    await until(() => !document.documentElement.classList.contains('hlv'));

    // ---------- a new agent = ONE registry entry: register "fakebot" (the thing under test), then its reply arrives live ----------
    await page.evaluate(() => window.Authors.add('fakebot', { label: 'Fakebot', agent: true, color: '#123456', mark: { text: 'Fb' } }));
    execFileSync('node', [path.join(S, 'comments.mjs'), 'reply', cf, plainId, 'Fakebot was here.', '--agent-session', LANE], { env: { ...env, REPORT_AGENT_APP: 'fakebot' } });
    await until((t) => { const c = document.querySelector(`#threads .th[data-t="${t}"]`); return c && c.dataset.ak === 'fakebot'; }, plainId, 15000);
    await sheet(true);
    const fk = await look(plainId);
    check(`A11 ${label}: a kind added with one registry entry colours its reply with no other edit: avatar "Fakebot", its mark, its unread dot`,
      !!fk.card && fk.card.ak === 'fakebot' && fk.card.dot === FAKE && fk.card.bar === PURPLE && fk.card.avs.some((a) => a.kind === 'fakebot' && a.label === 'Fakebot' && /#123456/.test(a.glyph) && />Fb</.test(a.glyph)) && /#123456/.test(fk.mark.glyph), JSON.stringify(fk));
    await page.locator(`#threads .th[data-t="${plainId}"]`).scrollIntoViewIfNeeded().catch(() => {});
    await sleep(300); await shot('4-new-agent');
    await sheet(false);

    // ---------- a comment written by real clicks is mine: purple ----------
    const para = page.locator('#doc p', { hasText: 'We Move the folders' }).first();
    await para.scrollIntoViewIfNeeded();
    const bb = await para.evaluate((el, w) => { const tn = [...el.childNodes].find((n) => n.nodeType === 3 && n.nodeValue.includes(w)); const r = document.createRange(), i = tn.nodeValue.indexOf(w); r.setStart(tn, i); r.setEnd(tn, i + w.length); const b = r.getBoundingClientRect(), o = el.getBoundingClientRect(); return { x: b.left - o.left + b.width / 2, y: b.top - o.top + b.height / 2 }; }, 'folders');
    step = 'select "folders"'; await para.dblclick({ position: bb }); await sleep(500);
    await act(page.locator('#selbar #cbtn').or(page.locator('#cbtn:visible')).first()); await sleep(600);
    step = 'type the comment'; await page.locator('#composer textarea').fill('Why these folders?');
    await act(page.locator('#composer .btn.pri').first());
    const mineNew = await until(() => { const m = [...document.querySelectorAll('main.doc mark.cm')].find((x) => x.textContent === 'folders'); return m ? { kind: m.dataset.kind || '', line: getComputedStyle(m).borderBottomColor } : null; });
    check(`A12 ${label}: a comment I write by selecting text is purple at once`, !!mineNew && mineNew.kind === 'you' && mineNew.line === PURPLE, JSON.stringify(mineNew));
    await sleep(400); await shot('5-my-comment');
    const stale = await page.evaluate(() => document.querySelectorAll('.hc-claude,.by-o').length);
    check(`A13 ${label}: no element carries the old ad-hoc author classes`, stale === 0, String(stale));

    // ---------- the hub Inbox: a Claude reply row is orange, a decision row is yellow ----------
    await page.goto(BASE);
    await page.waitForSelector('#inboxSlot .row.ny', { timeout: 10000 });
    if (touch) { const side = await page.evaluate(() => { const r = document.querySelector('#inboxSlot .row.ny').getBoundingClientRect(); return r.width > 0 && r.left >= 0 && r.right <= innerWidth; }); if (!side) { const mb = page.locator('#menuBtn:visible, #sideBtn:visible, #navBtn:visible').first(); if (await mb.count()) { await act(mb); await sleep(400); } } }
    await act(page.locator('#inboxSlot .row.ny'));
    const inbox = await until(() => { const rows = [...document.querySelectorAll('#needs .nyr')]; if (rows.length < 2) return null; return { style: !!document.getElementById('author-kinds'), rows: rows.map((r) => { const k = r.querySelector('.k'); return { type: r.dataset.kind, kind: k.dataset.kind || '', bg: getComputedStyle(k).backgroundColor, tx: r.querySelector('.tx').textContent.slice(0, 40) }; }) }; }, null, 12000);
    const rr = inbox ? inbox.rows.filter((r) => r.type === 'reply') : [], dr = inbox ? inbox.rows.filter((r) => r.type === 'decision') : [];
    const by = (re) => rr.find((r) => re.test(r.tx)) || {};
    check(`A14 ${label}: hub Inbox: Claude's reply row has an orange badge, Codex's its own colour, the decision row a yellow one (the row's item type is unchanged)`,
      !!inbox && inbox.style && by(/This Friday/).kind === 'claude' && by(/This Friday/).bg === ORANGE && by(/80 percent/).kind === 'codex' && by(/80 percent/).bg === CODEX && dr.length === 1 && dr[0].kind === 'decision' && dr[0].bg === HUB_YELLOW, JSON.stringify(inbox));
    await sleep(300); await shot('6-inbox');
    check(`A15 ${label}: no page errors`, !errs.length, errs.join(' | '));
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
