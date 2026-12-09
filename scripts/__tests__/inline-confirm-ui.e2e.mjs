// Real-browser check of the shared inline question card (templates/inline-ui.js: InlineUI.confirm / card):
// the question on top, one right-aligned [Cancel] [answer] row under it, the same in every place; in a list it sits
// right under the row it is about, and that row gets a red outline.
//   PLAYWRIGHT=<path to playwright> node scripts/__tests__/inline-confirm-ui.e2e.mjs [shotDir]
// Temp store + hub on a free port. 1440 light, 2400 dark, 390 touch. Real clicks, taps and keys.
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
const SHOTS = process.argv[2] || path.join(os.tmpdir(), 'inline-confirm-shots');
fs.mkdirSync(SHOTS, { recursive: true });
const { startHub } = await import('./hub-proc.mjs');
const results = [];
const check = (name, ok, extra = '') => { results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' - ' + extra : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const RED = 'rgb(217, 45, 32)';

async function seed() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inline-confirm-'));
  const env = { ...process.env, REPORT_HUB_DIR: dir, REPORT_TZ: 'UTC', REPORT_NO_AUTOSTART: '1', REPORT_TEAM_GH: 'off', REPORT_TEAM_SYNC: 'off', REPORT_TEAM_AGENTS: 'off', REPORT_MACHINE_ID: 'm0' };
  const cli = (...a) => execFileSync('node', [path.join(S, 'hub.mjs'), ...a], { env, encoding: 'utf8' });
  const add = (name, md, ...a) => { const f = path.join(dir, name); fs.writeFileSync(f, md); return cli('add', f, ...a).match(/^added (\S+)/m)[1]; };
  // the reported case: two empty folders next to each other, the one above closed or open
  cli('folder', 'add', 'New folder 2'); cli('folder', 'add', 'New folder');
  cli('folder', 'add', 'Ideas/Deep/Deeper/A very long folder name that will not fit the row');
  const ids = { loose: add('l.md', '# Loose notes with a rather long title for a narrow sidebar\n\nHi.\n'), idea: add('i.md', '# Idea one\n\nHi.\n', '--folder', 'Ideas'), old: add('o.md', '# Old one\n\nHi.\n'),
    talk: add('t.md', '# Talk\n\nFirst point to discuss here.\n\nSecond point to discuss here.\n\nThird point to discuss here.\n') };
  cli('archive', ids.old);
  const { applyToFile: addComment } = await import(path.join(S, 'comments-store.mjs'));
  const cfile = path.join(dir, 'reports', ids.talk, 'comments.json');
  addComment(cfile, { op: 'add', anchor: { quote: 'First point to discuss here.' }, text: 'A thread with replies', author: 'you' });
  const t1 = JSON.parse(fs.readFileSync(cfile, 'utf8')); const tid = (t1.threads || t1)[0].id;
  addComment(cfile, { op: 'reply', threadId: tid, text: 'First reply', author: 'you' });
  addComment(cfile, { op: 'reply', threadId: tid, text: 'Second reply', author: 'you' });
  addComment(cfile, { op: 'add', anchor: { quote: 'Second point to discuss here.' }, text: 'A lone comment', author: 'you' });
  addComment(cfile, { op: 'add', anchor: { quote: 'Third point to discuss here.' }, text: 'One more comment', author: 'you' });
  return { dir, env, ids, cfile };
}
const hub = (st) => JSON.parse(fs.readFileSync(path.join(st.dir, 'hub.json'), 'utf8'));
const fold = (st, name) => hub(st).folders.find((f) => f.name === name);
const rep = (st, id) => hub(st).reports.find((r) => r.id === id);
const threads = (st) => { const j = JSON.parse(fs.readFileSync(st.cfile, 'utf8')); return j.threads || j; };

// everything the layout rules need, measured in the page (frame = the page or the report's frame)
const geo = (frame, sel) => frame.evaluate((sel) => {
  const l = document.querySelector(sel); if (!l) return null;
  const r = (e) => { if (!e) return null; const b = e.getBoundingClientRect(); return { l: b.left, r: b.right, t: b.top, b: b.bottom, w: b.width, h: b.height }; };
  const q = l.querySelector('.iui-q'), dt = l.querySelector('.iui-d'), acts = l.querySelector('.iui-acts'), ok = l.querySelector('.iui-ok'), no = l.querySelector('.iui-cancel'), cs = getComputedStyle(l), prev = l.previousElementSibling;
  const kids = [...l.querySelectorAll('*')].filter((e) => { const b = e.getBoundingClientRect(), o = l.getBoundingClientRect(); return b.width && (b.left < o.left - 0.5 || b.right > o.right + 0.5); }).map((e) => e.className);
  return { line: r(l), q: r(q), d: r(dt), acts: r(acts), ok: r(ok), no: r(no), order: [...acts.children].map((b) => b.textContent), padL: parseFloat(cs.paddingLeft) + parseFloat(cs.borderLeftWidth), padR: parseFloat(cs.paddingRight) + parseFloat(cs.borderRightWidth),
    qWeight: +getComputedStyle(q).fontWeight, qSize: parseFloat(getComputedStyle(q).fontSize), dSize: dt ? parseFloat(getComputedStyle(dt).fontSize) : 0, dOp: dt ? +getComputedStyle(dt).opacity : 0,
    okBg: getComputedStyle(ok).backgroundColor, noBg: getComputedStyle(no).backgroundColor, okRadius: getComputedStyle(ok).borderRadius, noRadius: getComputedStyle(no).borderRadius, okFont: getComputedStyle(ok).fontSize, noFont: getComputedStyle(no).fontSize,
    scrollW: l.scrollWidth, clientW: l.clientWidth, vw: innerWidth, out: kids, focus: document.activeElement === no ? 'cancel' : document.activeElement === ok ? 'ok' : 'other', text: l.textContent,
    prev: prev ? { cls: prev.className, text: (prev.querySelector('.lbl') || prev).textContent, outline: getComputedStyle(prev).outlineColor, style: getComputedStyle(prev).outlineStyle, box: r(prev), shown: prev.getBoundingClientRect().height > 0 } : null };
}, sel);
// the layout rules, the same for every place the card appears. Returns '' when all hold, else what broke.
function layoutBad(g, { danger = true, buttonH, focus = 'cancel' } = {}) {
  if (!g) return 'no card';
  const bad = [], near = (a, b, e = 1) => Math.abs(a - b) <= e;
  if (!(g.q.b <= g.acts.t + 0.5)) bad.push('question is not above the buttons');
  if (g.d && !(g.q.b <= g.d.t + 0.5 && g.d.b <= g.acts.t + 0.5)) bad.push('detail is not between the question and the buttons');
  if (!(g.q.w >= g.line.w - g.padL - g.padR - 1)) bad.push(`question is not full width (${g.q.w} of ${g.line.w})`);
  if (!(g.qWeight >= 600)) bad.push(`question is not bold (${g.qWeight})`);
  if (g.d && !(g.dSize < g.qSize && g.dOp < 1)) bad.push('detail is not smaller and muted');
  if (g.order.join('|') !== ['Cancel', g.order[1]].join('|') || g.order.length !== 2) bad.push(`button order ${g.order.join(',')}`);
  if (!near(g.ok.h, g.no.h, 0.5)) bad.push(`button heights differ (${g.no.h} / ${g.ok.h})`);
  if (g.okRadius !== g.noRadius || g.okFont !== g.noFont) bad.push('button shapes differ');
  const oneRow = near(g.ok.t, g.no.t, 0.5);
  if (g.line.w - g.padL - g.padR >= 200) { // room for one row: Cancel left of the answer, the row ends at the right edge
    if (!oneRow) bad.push('buttons are not on one row');
    else { if (!(g.no.r <= g.ok.l + 0.5)) bad.push('Cancel is not left of the answer'); if (!near(g.ok.r, g.line.r - g.padR, 1.5)) bad.push(`buttons are not right-aligned (${g.ok.r} vs ${g.line.r - g.padR})`); }
  } else if (!oneRow && !(g.no.b <= g.ok.t + 0.5 && near(g.no.w, g.ok.w, 1))) bad.push('stacked buttons are not Cancel over the answer, same width');
  if (danger && g.okBg !== 'rgb(217, 45, 32)') bad.push(`answer is not red (${g.okBg})`);
  if (!danger && g.okBg === 'rgb(217, 45, 32)') bad.push('a safe answer is red');
  if (g.out.length) bad.push(`overflows its card: ${g.out.join(',')}`);
  if (g.scrollW > g.clientW + 1) bad.push(`card scrolls sideways (${g.scrollW} > ${g.clientW})`);
  if (g.line.l < -0.5 || g.line.r > g.vw + 0.5) bad.push('card leaves the window');
  if (buttonH && !near(g.ok.h, buttonH, 0.5)) bad.push(`button height ${g.ok.h}, wanted ${buttonH}`);
  if (g.focus !== focus) bad.push(`focus is on ${g.focus}, wanted ${focus}`); // a destructive question starts on Cancel
  return bad.join('; ');
}

async function run(label, viewport, scheme) {
  const st = await seed();
  const h = await startHub(S, st.env);
  const browser = await chromium.launch();
  const touch = viewport.width < 900;
  try {
    const ctx = await browser.newContext({ viewport, colorScheme: scheme, hasTouch: touch, isMobile: touch });
    const page = await ctx.newPage(); page.setDefaultTimeout(8000);
    const errs = []; page.on('pageerror', (e) => errs.push(e.message));
    page.on('dialog', (dl) => { errs.push(`browser dialog: ${dl.message()}`); dl.dismiss().catch(() => {}); });
    await page.goto(h.base); await page.waitForSelector(`#list .tab[data-id="${st.ids.loose}"]`);
    const L = label, tab = (id) => `#list .tab[data-id="${id}"]`, frow = (name) => `#list .fold[data-fid="${fold(st, name).id}"]>.folder`;
    const press = (sel) => (touch ? page.tap(sel) : page.click(sel));
    const openSide = async () => { if (touch && !(await page.$eval('#side', (s) => s.classList.contains('show')))) { await press('#sideBtn'); await sleep(400); } };
    // the row's menu: the ⋯ button on a touch screen, a right click with a mouse
    const menuItem = async (sel, text) => {
      await openSide(); await page.locator(sel).scrollIntoViewIfNeeded();
      if (touch && (await page.isVisible(`${sel} .more`).catch(() => false))) await page.tap(`${sel} .more`); else await page.click(`${sel} .lbl`, { button: 'right' });
      await press(`.menu .mi:has-text("${text}")`); await page.waitForSelector('#list .iui-line', { timeout: 4000 }).catch(() => {});
    };
    const shot = async (name) => { const f = path.join(SHOTS, `${L}-${name}.png`); await page.screenshot({ path: f }); return f; };
    const sideShot = async (name) => { const f = path.join(SHOTS, `${L}-${name}.png`); await page.locator('#side').screenshot({ path: f }).catch(() => page.screenshot({ path: f })); return f; };
    const inSide = async (g) => { const s = await page.$eval('#side', (e) => { const b = e.getBoundingClientRect(); return { l: b.left, r: b.right }; }); return g && g.line.l >= s.l - 0.5 && g.line.r <= s.r + 0.5; };
    const compact = touch ? 36 : 28, full = touch ? 40 : 32;

    // ---- A. the reported case: delete "New folder" while "New folder 2" sits right above it ----
    const fNew = fold(st, 'New folder'), fTwo = fold(st, 'New folder 2');
    await menuItem(frow('New folder'), 'Delete folder');
    let g = await geo(page, '#list .iui-line');
    const where = await page.evaluate(([a, b]) => { const l = document.querySelector('#list .iui-line'), fa = document.querySelector(`.fold[data-fid="${a}"]`), fb = document.querySelector(`.fold[data-fid="${b}"]`);
      const vis = (e) => !!e && e.getBoundingClientRect().height > 0;
      return { parentIsItsFold: !!l && l.parentElement === fa, inOther: !!l && fb.contains(l), cards: document.querySelectorAll('.iui-line').length, ownHint: vis(fa.querySelector(':scope>.kids .empty')), otherHint: vis(fb.querySelector(':scope>.kids .empty')), marked: document.querySelectorAll('.iui-target').length, otherMarked: fb.querySelector(':scope>.folder').classList.contains('iui-target') }; }, [fNew.id, fTwo.id]);
    check(`${L}: folder Delete - the question names the folder, bold, with the note under it`, !!g && /^Delete "New folder"\? Its reports and subfolders move up one level\.CancelDelete$/.test(g.text), g && g.text);
    check(`${L}: folder Delete - the question sits right under ITS row ("New folder"), not under "New folder 2"`, !!g && g.prev && g.prev.text === 'New folder' && /\bfolder\b/.test(g.prev.cls) && where.parentIsItsFold && !where.inOther && where.cards === 1 && Math.abs(g.prev.box.b - g.line.t) <= 8, JSON.stringify({ prev: g && g.prev && g.prev.text, where }));
    check(`${L}: folder Delete - that row stays visible and gets the red outline; no other row is marked`, !!g && g.prev.shown && g.prev.outline === RED && g.prev.style === 'solid' && where.marked === 1 && !where.otherMarked, JSON.stringify(g && g.prev));
    check(`${L}: folder Delete - its "Drop reports here" hint is hidden while asking; the other folder's hint stays`, !where.ownHint && where.otherHint, JSON.stringify(where));
    check(`${L}: folder Delete - layout: text on top, [Cancel] [Delete] in one right-aligned row, same height, red Delete, compact`, !layoutBad(g, { buttonH: g && g.line.w <= 300 ? compact : full }), layoutBad(g, { buttonH: g && g.line.w <= 300 ? compact : full }));
    check(`${L}: folder Delete - the card stays inside the sidebar`, await inSide(g), JSON.stringify(g && g.line));
    await sideShot('01-folder-delete'); await shot('01b-folder-delete-page');
    // Esc: closes, focus goes back to the row, the outline and the hint come back as they were
    await page.keyboard.press('Escape'); await sleep(150);
    const afterEsc = await page.evaluate((a) => { const fa = document.querySelector(`.fold[data-fid="${a}"]`), row = fa.querySelector(':scope>.folder'); return { card: !!document.querySelector('.iui-line'), focus: document.activeElement === row, marked: document.querySelectorAll('.iui-target').length, hint: fa.querySelector(':scope>.kids .empty').getBoundingClientRect().height > 0 }; }, fNew.id);
    check(`${L}: folder Delete - Esc closes it, focus returns to the row, outline gone, hint back`, !afterEsc.card && afterEsc.focus && !afterEsc.marked && afterEsc.hint && !fold(st, 'New folder').deleted, JSON.stringify(afterEsc));
    await menuItem(frow('New folder'), 'Delete folder'); await press('#list .iui-line .iui-cancel'); await sleep(150);
    const afterCancel = await page.evaluate((a) => ({ card: !!document.querySelector('.iui-line'), focus: document.activeElement === document.querySelector(`.fold[data-fid="${a}"]>.folder`), marked: document.querySelectorAll('.iui-target').length }), fNew.id);
    check(`${L}: folder Delete - Cancel closes it, focus returns to the row`, !afterCancel.card && afterCancel.focus && !afterCancel.marked && !fold(st, 'New folder').deleted, JSON.stringify(afterCancel));
    // a press elsewhere cancels and does NOT pull focus back
    await menuItem(frow('New folder'), 'Delete folder'); await press(`${frow('New folder 2')} .lbl`); await sleep(200);
    check(`${L}: folder Delete - a press on another row cancels it and deletes nothing`, !(await page.$('.iui-line')) && !(await page.$('.iui-target')) && !fold(st, 'New folder').deleted);
    // the closed-folder case from the report: "New folder 2" closed above, the question still under "New folder"
    const twoClosed = await page.$eval(`.fold[data-fid="${fTwo.id}"]`, (e) => e.classList.contains('closed'));
    await menuItem(frow('New folder'), 'Delete folder');
    g = await geo(page, '#list .iui-line');
    check(`${L}: folder Delete - with "New folder 2" ${twoClosed ? 'closed' : 'toggled'} above, the question is still under "New folder"`, !!g && g.prev.text === 'New folder' && g.prev.outline === RED, g && g.prev && g.prev.text);
    await sideShot('02-folder-delete-neighbour-toggled');
    await press('#list .iui-line .iui-ok'); await page.waitForSelector('#iui-toast.on .iui-undo', { timeout: 5000 }).catch(() => {});
    check(`${L}: folder Delete - Delete removes exactly that folder, with an Undo toast`, !!fold(st, 'New folder').deleted && !fold(st, 'New folder 2').deleted && /Deleted "New folder"/.test(await page.textContent('#iui-toast').catch(() => '')));
    await press('#iui-toast .iui-undo'); await sleep(600);
    check(`${L}: folder Delete - Undo brings it back`, !fold(st, 'New folder').deleted);

    // ---- B. a report row: same card, under the row, red outline, long title ----
    await menuItem(tab(st.ids.loose), 'Delete');
    g = await geo(page, '#list .iui-line');
    check(`${L}: report Delete - the question sits under its own row, which stays visible with a red outline`, !!g && /Loose notes/.test(g.prev.text) && /\btab\b/.test(g.prev.cls) && g.prev.shown && g.prev.outline === RED && Math.abs(g.prev.box.b - g.line.t) <= 8, JSON.stringify(g && g.prev));
    check(`${L}: report Delete - same layout (long title wraps on top, buttons under it)`, !layoutBad(g), layoutBad(g));
    check(`${L}: report Delete - the card stays inside the sidebar`, await inSide(g));
    await sideShot('03-report-delete');
    await page.keyboard.press('Escape'); await sleep(150);
    check(`${L}: report Delete - Esc closes it and focus returns to the row`, !(await page.$('.iui-line')) && (await page.evaluate((s) => document.activeElement === document.querySelector(s), tab(st.ids.loose))) && !rep(st, st.ids.loose).deleted);

    // ---- C. deep nesting: a 4-deep folder with a long name ----
    const deepName = 'A very long folder name that will not fit the row';
    await menuItem(frow(deepName), 'Delete folder');
    g = await geo(page, '#list .iui-line');
    check(`${L}: nested folder Delete - under its row, red outline`, !!g && g.prev.text === deepName && g.prev.outline === RED, g && g.prev && g.prev.text);
    check(`${L}: nested folder Delete - same layout in the narrower place, nothing overflows`, !layoutBad(g) && (await inSide(g)), layoutBad(g) + ' w=' + (g && g.line.w));
    await sideShot('04-nested-folder-delete');
    await page.keyboard.press('Escape'); await sleep(150);

    // ---- D. the narrowest sidebar (drag its edge all the way in): the card adapts, never overflows ----
    if (!touch) {
      const rz = await page.locator('#sideResize').boundingBox();
      await page.mouse.move(rz.x + rz.width / 2, rz.y + 300); await page.mouse.down(); await page.mouse.move(60, rz.y + 300, { steps: 8 }); await page.mouse.up(); await sleep(250);
      const sw = await page.$eval('#side', (e) => e.getBoundingClientRect().width);
      await menuItem(frow('New folder'), 'Delete folder');
      g = await geo(page, '#list .iui-line');
      check(`${L}: narrowest sidebar (${Math.round(sw)}px) - top-level folder: same layout, compact buttons, inside the sidebar`, sw <= 201 && !layoutBad(g, { buttonH: compact }) && (await inSide(g)), layoutBad(g, { buttonH: compact }) + ' w=' + (g && g.line.w));
      await sideShot('05-narrow-folder-delete');
      await page.keyboard.press('Escape'); await sleep(150);
      await menuItem(frow(deepName), 'Delete folder');
      g = await geo(page, '#list .iui-line');
      check(`${L}: narrowest sidebar - 4-deep folder (${g ? Math.round(g.line.w) : '?'}px card): nothing overflows, buttons the same size, inside the sidebar`, !layoutBad(g, { buttonH: compact }) && (await inSide(g)), layoutBad(g, { buttonH: compact }));
      await sideShot('06-narrow-nested-folder-delete');
      await page.keyboard.press('Escape'); await sleep(150);
      await page.dblclick('#sideResize'); await sleep(250); // back to the default width
    }

    // ---- E. Archived section: the trash button on a row ----
    await openSide();
    if (await page.$('.sec.closed:has-text("Archived")')) { await press('.sec:has-text("Archived")'); await sleep(600); }
    const arow = `#list .tab[data-id="${st.ids.old}"]`, trash = `${arow} .acts .rs[title^="Delete"]`;
    await page.locator(trash).scrollIntoViewIfNeeded(); await press(trash); await page.waitForSelector('#list .iui-line', { timeout: 4000 }).catch(() => {});
    g = await geo(page, '#list .iui-line');
    check(`${L}: archived Delete - under its row ("Old one"), red outline, row and its buttons still shown`, !!g && /Old one/.test(g.prev.text) && g.prev.outline === RED && (await page.isVisible(trash)) && /^Delete "Old one"\? It is hidden, not erased\./.test(g.text), g && g.text);
    check(`${L}: archived Delete - same layout`, !layoutBad(g) && (await inSide(g)), layoutBad(g));
    const onScreen = await page.evaluate(() => { const b = document.querySelector('#list .iui-line').getBoundingClientRect(), s = document.querySelector('#list').getBoundingClientRect(); return b.top >= s.top - 1 && b.bottom <= Math.min(innerHeight, s.bottom) + 1; });
    check(`${L}: archived Delete - the question at the bottom of the list is scrolled into view`, onScreen);
    await sideShot('07-archived-delete');
    await press('#list .iui-line .iui-cancel'); await sleep(150);
    check(`${L}: archived Delete - Cancel keeps it`, !rep(st, st.ids.old).deleted && !(await page.$('.iui-line')));

    // ---- F. a safe question in a panel row (team row: replaces the row, answer not red) ----
    await openSide();
    const trow = '#list .teamrow';
    if (await page.$(trow)) {
      await page.locator(trow).scrollIntoViewIfNeeded(); await press(`${trow} a:has-text("Set up team")`); await sleep(150);
      g = await geo(page, `${trow} .iui-line`);
      check(`${L}: Set up team - same card in place of the row: short bold question, detail under it, [Cancel] [Create repo], not red`, !!g && /^Set up team sync\? Creates a PRIVATE GitHub repo/.test(g.text) && !layoutBad(g, { danger: false }) && (await inSide(g)), layoutBad(g, { danger: false }));
      await sideShot('08-team-setup');
      await page.keyboard.press('Escape'); await sleep(150);
      check(`${L}: Set up team - Esc brings the row back`, !(await page.$('.iui-line')) && (await page.isVisible(`${trow} a:has-text("Set up team")`)));
    } else check(`${L}: team row present`, false, 'no .teamrow');
    const wideHub = await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
    check(`${L}: hub - no sideways scroll`, wideHub);

    // ---- G. the report page: delete a thread, Resolve all (the same card) ----
    await page.goto(`${h.base}r/${st.ids.talk}/`); await page.waitForSelector('#threads .th, #cfab');
    const sheet = await page.evaluate(() => innerWidth <= 1100);
    // phone / narrow window: comments live in a bottom sheet, opened from the top bar
    if (sheet && !(await page.$('aside.margin.open'))) { await press((await page.isVisible('#cmtBtn')) ? '#cmtBtn' : '#cfab'); await page.waitForSelector('aside.margin.open', { timeout: 4000 }).catch(() => {}); await sleep(500); }
    const th = page.locator('#threads .th', { hasText: 'A thread with replies' });
    await th.scrollIntoViewIfNeeded(); await press(`#threads .th:has-text("A thread with replies") .msg >> nth=0 >> button[title="More"]`); await sleep(150);
    await press(`#threads .th:has-text("A thread with replies") .msg >> nth=0 >> .menu .mi:has-text("Delete")`); await sleep(250);
    g = await geo(page, '#threads .delc');
    const thMark = await th.evaluate((c) => ({ out: getComputedStyle(c).outlineColor, style: getComputedStyle(c).outlineStyle, inside: !!c.querySelector('.delc'), marked: document.querySelectorAll('.iui-target').length }));
    check(`${L}: thread Delete - the same card inside ITS thread, which gets the red outline`, !!g && /^Delete this thread\? Its 2 replies go with it\. Undo brings everything back\.CancelDelete$/.test(g.text) && thMark.inside && thMark.out === RED && thMark.style === 'solid' && thMark.marked === 1, JSON.stringify({ t: g && g.text, thMark }));
    check(`${L}: thread Delete - same layout`, !layoutBad(g), layoutBad(g));
    await shot('09-thread-delete');
    await page.keyboard.press('Escape'); await sleep(200);
    const tEsc = await th.evaluate((c) => ({ card: !!document.querySelector('.delc'), marked: document.querySelectorAll('.iui-target').length, focus: !!document.activeElement && document.activeElement.title === 'More' && c.contains(document.activeElement) }));
    check(`${L}: thread Delete - Esc closes it, outline gone, focus back on that comment's ⋯`, !tEsc.card && !tEsc.marked && tEsc.focus && threads(st).filter((t) => !t.deleted).length === 3, JSON.stringify(tEsc));
    await press(`#threads .th:has-text("A thread with replies") .msg >> nth=0 >> button[title="More"]`); await sleep(150);
    await press(`#threads .th:has-text("A thread with replies") .msg >> nth=0 >> .menu .mi:has-text("Delete")`); await sleep(250);
    await press('#threads .delc .iui-cancel'); await sleep(200);
    check(`${L}: thread Delete - Cancel closes it, nothing deleted`, !(await page.$('.delc')) && !(await page.$('.iui-target')) && threads(st).filter((t) => !t.deleted).length === 3);
    // a single comment: one bold line, no detail
    const lone = `#threads .th:has-text("A lone comment")`;
    await page.locator(lone).scrollIntoViewIfNeeded(); await press(`${lone} .msg >> nth=0 >> button[title="More"]`); await sleep(150); await press(`${lone} .msg >> nth=0 >> .menu .mi:has-text("Delete")`); await sleep(250);
    g = await geo(page, '#threads .delc');
    check(`${L}: comment Delete - one bold line ("Delete this comment?"), same buttons`, !!g && /^Delete this comment\?CancelDelete$/.test(g.text) && !g.d && !layoutBad(g), (g && g.text) + ' ' + layoutBad(g));
    await press('#threads .delc .iui-ok'); await sleep(600);
    check(`${L}: comment Delete - Delete removes it (Undo offered)`, threads(st).filter((t) => !t.deleted).length === 2 && (await page.isVisible('#hltoast button:text-is("Undo")').catch(() => false)));

    // Resolve all
    // Resolve all: the text button in the stepper row; the question takes that row's place (plain InlineUI.confirm)
    const rball = '.callx .rball', rline = '.mhead .iui-line';
    await page.locator(rball).scrollIntoViewIfNeeded().catch(() => {});
    await press(rball); await sleep(200);
    g = await geo(page, rline);
    const col = await page.evaluate(() => { const h = document.querySelector('.mhead').getBoundingClientRect(), q = document.querySelector('.mhead .iui-q'), m = document.querySelector('.mhead'); return { l: h.left, r: h.right, qColor: getComputedStyle(q).color, hostColor: getComputedStyle(m).color }; });
    check(`${L}: Resolve all (stepper row) - the same card: "Resolve 2 comments?" on top, [Cancel] [Resolve] under it, not red`, !!g && /^Resolve 2 comments\?CancelResolve$/.test(g.text) && !layoutBad(g, { danger: false }), (g && g.text) + ' ' + layoutBad(g, { danger: false }));
    check(`${L}: Resolve all (stepper row) - the question is in the page's text colour, not the header's muted one`, col.qColor !== col.hostColor, JSON.stringify(col));
    check(`${L}: Resolve all (stepper row) - the card stays inside the comments header`, !!g && g.line.l >= col.l - 1 && g.line.r <= Math.min(g.vw, col.r) + 1 && g.line.w >= 180, JSON.stringify({ line: g && g.line, col }));
    await shot('10-resolve-all');
    await page.keyboard.press('Escape'); await sleep(200);
    const rEsc = await page.evaluate((s) => ({ card: !!document.querySelector('.mhead .iui-line'), shown: !document.querySelector(s).hidden && !!document.querySelector('#cpos'), focus: document.activeElement === document.querySelector(s) }), rball);
    check(`${L}: Resolve all (stepper row) - Esc brings the row back, focus on "Resolve all", nothing resolved`, !rEsc.card && rEsc.shown && rEsc.focus && threads(st).filter((t) => !t.deleted && t.status === 'open').length === 2, JSON.stringify(rEsc));
    await press(rball); await sleep(200); await press(`${rline} .iui-cancel`); await sleep(200);
    check(`${L}: Resolve all (stepper row) - Cancel brings the row back`, !(await page.$(rline)) && (await page.isVisible(rball)));
    await press(rball); await sleep(200); await press(`${rline} .iui-ok`); await sleep(700);
    check(`${L}: Resolve all (stepper row) - Resolve resolves both, "2 resolved" with Undo`, threads(st).filter((t) => !t.deleted && t.status === 'open').length === 0 && /^2 resolved/.test(await page.textContent('#iui-toast.on').catch(() => '')));
    const wideRep = await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
    check(`${L}: report - no sideways scroll`, wideRep);
    check(`${L}: no page errors, no browser dialogs`, !errs.length, errs.join(' | '));
  } catch (e) {
    const pg = browser.contexts()[0] && browser.contexts()[0].pages()[0];
    if (pg) await pg.screenshot({ path: path.join(SHOTS, `${label}-FAIL.png`) }).catch(() => {});
    throw e;
  } finally { await browser.close(); h.stop(); }
}

for (const [label, vp, scheme] of [['1440-light', { width: 1440, height: 900 }, 'light'], ['2400-dark', { width: 2400, height: 1300 }, 'dark'], ['390-touch', { width: 390, height: 844 }, 'dark']]) {
  try { await run(label, vp, scheme); } catch (e) { check(`${label}: run finished`, false, String(e.message).split('\n')[0]); }
}
console.log(results.join('\n'));
console.log(`shots: ${SHOTS}`);
process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
