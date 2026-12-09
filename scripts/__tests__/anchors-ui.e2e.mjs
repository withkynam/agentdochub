// Real-browser check of the anchors lane: highlights that lost their place after an agent's update, and the
// `hub.mjs update` pre-flight that refuses to detach them. Not part of `node --test`.
//   PLAYWRIGHT=<path to playwright> node scripts/__tests__/anchors-ui.e2e.mjs [shotDir]      (ONLY=1440|2400|390 to run one)
// Real clicks, taps and mouse drags (page.evaluate only READS positions / state, never acts for the user).
// The report is updated with the real CLI (hub.mjs update), as an agent would.
// Temp store + scratch hub on a free port; no agent session is ever reached (deliveries are limited to a fake name).
// Each check is tagged R<n> = the row in ledgers/anchors.md.
import fs from 'node:fs';
import os from 'node:os';
import './tmp-clean.mjs'; // removes this run's temp dirs on exit
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
let chromium; try { ({ chromium } = require(process.env.PLAYWRIGHT || 'playwright')); } catch { console.error('Playwright not found: set PLAYWRIGHT=<path to the playwright package>'); process.exit(2); }
const here = path.dirname(fileURLToPath(import.meta.url)), S = path.join(here, '..');
const SHOTS = process.argv[2] || path.join(os.tmpdir(), 'anchors-shots');
fs.mkdirSync(SHOTS, { recursive: true });
const { startHub } = await import('./hub-proc.mjs');
const { applyToFile: applyHl, load: loadHl } = await import(path.join(S, 'highlights-store.mjs'));
const results = [];
const check = (name, ok, extra = '') => { results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' - ' + extra : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const FAKE = 'fake-anchors-lane (no such session)';

const MD = `# Launch tracker

\`\`\`tldr
The canary is live. Two risks are open.
\`\`\`

## Rollout

The canary started on Monday. Numbers look good so far.

## Risks

Payment is slow on old phones.

The fix ships on Friday after review.

The old dashboard will be switched off in March.

## Costs

The bill stays under forty dollars a month.
`;
// what the agent writes next: one sentence reworded (moves), two removed (detach), one new paragraph
const MD2 = MD.replace('Numbers look good so far.', 'Numbers look quite good so far.')
  .replace('The fix ships on Friday after review.', 'We will decide the date next week.')
  .replace('The old dashboard will be switched off in March.\n\n', '');
const Q = { moved: 'Numbers look good so far', fix: 'The fix ships on Friday after review', dash: 'The old dashboard will be switched off in March', bill: 'The bill stays under forty dollars' };
const WHY = 'the release date is not decided yet';

function store() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ancui-')), src = fs.mkdtempSync(path.join(os.tmpdir(), 'ancui-src-'));
  fs.writeFileSync(path.join(src, 'report.md'), MD);
  fs.writeFileSync(path.join(src, 'report2.md'), MD2);
  const env = { ...process.env, REPORT_HUB_DIR: dir, REPORT_TZ: 'UTC', REPORT_NO_AUTOSTART: '1', REPORT_TEAM_SYNC: 'off', REPORT_TEAM_GH: 'off', REPORT_TEAM_AGENTS: 'off', REPORT_DELIVER_ALLOW: FAKE };
  const add = spawnSync('node', [path.join(S, 'hub.mjs'), 'add', path.join(src, 'report.md'), '--author', FAKE], { env, encoding: 'utf8' });
  const id = (add.stdout.match(/^added (\S+)/m) || [])[1];
  if (!id) throw new Error(`hub.mjs add failed: ${add.stderr}`);
  return { dir, src, env, id };
}

async function run(label, viewport, scheme) {
  const L = label, phone = viewport.width < 900;
  const st = store();
  const rdir = path.join(st.dir, 'reports', st.id), hf = path.join(rdir, 'highlights.json');
  const hub = (...a) => spawnSync('node', [path.join(S, 'hub.mjs'), ...a], { env: st.env, encoding: 'utf8' });
  const A = (quote, headingId) => ({ headingId, quote, prefix: '', suffix: '' });
  // three highlights the reader made earlier (the fourth is made below, with the mouse)
  const ids = { moved: applyHl(hf, { op: 'add', anchor: A(Q.moved, 'rollout'), color: 'yellow' }).id, fix: applyHl(hf, { op: 'add', anchor: A(Q.fix, 'risks'), color: 'pink' }).id, dash: applyHl(hf, { op: 'add', anchor: A(Q.dash, 'risks'), color: 'green' }).id };
  const hl = (id) => loadHl(hf).highlights.find((x) => x.id === id);
  const h = await startHub(S, st.env);
  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext({ viewport, colorScheme: scheme, hasTouch: phone, isMobile: phone });
    const page = await ctx.newPage(); page.setDefaultTimeout(8000);
    const errs = []; page.on('pageerror', (e) => errs.push(e.message));
    page.on('dialog', (d) => { errs.push(`browser dialog: ${d.message()}`); d.dismiss().catch(() => {}); });
    let popups = 0; ctx.on('page', () => { popups++; });
    const url = `${h.base}r/${st.id}/`;
    const open = async () => { await page.goto(url); await page.waitForSelector('main.doc h2'); await page.waitForSelector('#hlBtn'); await sleep(400); };
    const act = (loc) => (phone ? loc.tap() : loc.click());
    const shot = (n) => page.screenshot({ path: path.join(SHOTS, `${L}-${n}.png`) });
    const count = () => page.textContent('#hlBtn b').then((t) => +t);
    const marks = () => page.evaluate(() => [...document.querySelectorAll('main.doc mark.hlt')].map((m) => ({ id: m.dataset.h, text: m.textContent })));
    const inView = () => page.evaluate(() => document.documentElement.classList.contains('hlv'));
    // the Highlights button sits in the top bar at every width
    const showHl = async () => { if (await inView()) return; await act(page.locator('#hlBtn')); await sleep(300); };
    const lost = () => page.evaluate(() => { const b = document.querySelector('#hlview .hlost'); if (!b) return null; const r = b.getBoundingClientRect(), chips = document.querySelector('#hlview .hlf').getBoundingClientRect();
      return { head: b.querySelector('.hlosth .sn').textContent, sub: b.querySelector('.hlosth .sc').textContent, aboveChips: r.bottom <= chips.top + 1, right: r.right, rows: [...b.querySelectorAll('.hrow.lost')].map((row) => ({ id: row.dataset.h, text: row.querySelector('.hq').textContent, ctx: row.querySelector('.hctx').textContent,
        btns: [...row.querySelectorAll('.btn')].map((x) => { const q = x.getBoundingClientRect(); return { t: x.textContent, dis: x.disabled, h: Math.round(q.height), op: +getComputedStyle(x).opacity, r: q.right, vis: q.width > 0 && q.height > 0 }; }) })) }; });
    const rows = () => page.evaluate(() => [...document.querySelectorAll('#hlview .hrow:not(.lost)')].map((row) => ({ id: row.dataset.h, text: row.querySelector('.hq').textContent, jumpOff: row.querySelector('.hjp').disabled })));
    const chipAll = () => page.textContent('#hlview .hlf .chip[data-c="all"] b').then((t) => +t);
    // real mouse drag over a piece of text (positions read from the page, then the mouse does the selecting)
    const drag = async (text) => {
      const pos = () => page.evaluate((text) => { const w = document.createTreeWalker(document.querySelector('main.doc'), NodeFilter.SHOW_TEXT); let n;
        while ((n = w.nextNode())) { const i = n.nodeValue.indexOf(text); if (i >= 0) { n.parentNode.scrollIntoView({ block: 'center' }); const g = document.createRange(); g.setStart(n, i); g.setEnd(n, i + text.length); const b = g.getBoundingClientRect(); return { x1: b.left + 1, x2: b.right - 1, y: b.top + b.height / 2 }; } } return null; }, text);
      if (!(await pos())) throw new Error(`text not found: ${text}`);
      await sleep(200);
      const r = await pos();
      await page.mouse.move(r.x1, r.y); await page.mouse.down(); await page.mouse.move(r.x2, r.y, { steps: 8 }); await page.mouse.up();
      await sleep(300);
    };

    // ---- before the agent's update ----
    await open();
    check(`${L} R1: three highlights are marked in the report and counted`, (await count()) === 3 && (await marks()).length === 3, `count ${await count()}, marks ${(await marks()).length}`);
    // the reader makes one more, by hand: select the sentence, press Highlight
    await drag(Q.bill);
    await act(page.locator('#hlbar .hlab')); await sleep(400);
    const billId = ((await marks()).find((m) => m.text === Q.bill) || {}).id;
    check(`${L} R2: a highlight made with a real selection is saved and counted (4)`, !!billId && (await count()) === 4 && !!hl(billId), `count ${await count()}`);
    await shot('1-before');

    // ---- the agent updates the report: refused first ----
    const html0 = fs.readFileSync(path.join(rdir, 'report.html'), 'utf8');
    const no = hub('update', st.id, path.join(st.src, 'report2.md'));
    check(`${L} R3: update is refused and lists the 2 highlights it would detach, with their section`, no.status === 2 && /would detach 2 highlights/.test(no.stderr) && no.stderr.includes(`highlight #${ids.fix} '${Q.fix}' in Risks`) && no.stderr.includes(`highlight #${ids.dash} '${Q.dash}' in Risks`) && /--allow-detach "<why>"/.test(no.stderr) && !no.stderr.includes(Q.moved), no.stderr.trim());
    await page.reload(); await page.waitForSelector('#hlBtn'); await sleep(400);
    check(`${L} R4: after the refusal nothing changed: same page, 4 highlights in place`, fs.readFileSync(path.join(rdir, 'report.html'), 'utf8') === html0 && (await count()) === 4 && (await marks()).length === 4 && !hl(ids.fix).detached);

    // ---- allowed, with the reason ----
    const yes = hub('update', st.id, path.join(st.src, 'report2.md'), '--allow-detach', WHY);
    check(`${L} R5: with --allow-detach "<why>" the update goes through and says what happened`, yes.status === 0 && yes.stdout.includes(`detach allowed (2 highlights): ${WHY}`) && /highlights: re-anchored [01], detached 2/.test(yes.stdout) /* 0 when the running hub re-rendered first */, (yes.stdout + yes.stderr).trim());
    check(`${L} R6: the store marks the two as detached with the reason; the reworded one moved`, !!hl(ids.fix).detached && hl(ids.fix).detachWhy === WHY && !!hl(ids.dash).detached && /quite good/.test(hl(ids.moved).anchor.quote) && hl(ids.moved).origQuote === Q.moved && !hl(billId).detached);
    await page.reload(); await page.waitForSelector('#hlBtn'); await sleep(500);
    const m2 = await marks();
    check(`${L} R7: the Highlights count only counts placed ones (2); the reworded one is marked on its new words`, (await count()) === 2 && m2.length === 2 && m2.some((m) => m.id === ids.moved && /Numbers look quite good so far/.test(m.text)) && m2.some((m) => m.id === billId), `count ${await count()} ${JSON.stringify(m2)}`);

    // ---- the reason is in that section's update note (the Claude avatar of the author filter in the comments column) ----
    if (phone) { await page.locator('#cmtBtn').tap(); await sleep(350); }
    await act(page.locator('#cauthors button[data-login="agent:claude"]')); await sleep(350);
    const notes = await page.evaluate(() => [...document.querySelectorAll('#threads .th')].map((c) => c.textContent.replace(/\s+/g, ' ')));
    const risk = notes.find((t) => t.includes('Detached 2 highlights here.')) || '';
    check(`${L} R27: the Risks update note carries "Detached 2 highlights here. Reason: ..."`, yes.stdout.includes('(added to 1 update note)') && risk.includes(`Detached 2 highlights here. Reason: ${WHY}`) && notes.filter((t) => t.includes('Detached')).length === 1, `${notes.length} notes | ${risk.slice(0, 200)}`);
    await shot('2b-update-note');
    await act(page.locator('#cauthors .pall')); await sleep(350); // back to everyone's comments
    if (phone) { await page.locator('#closeSheet').tap(); await sleep(300); }

    // ---- the Highlights view: the lost ones, apart, at the top ----
    await showHl();
    let lo = await lost();
    check(`${L} R8: "2 highlights lost their place" sits at the top, above the colour chips`, !!lo && lo.head === '2 highlights lost their place' && lo.sub === 'Re-attach or remove' && lo.aboveChips && lo.rows.length === 2, JSON.stringify(lo && { head: lo.head, above: lo.aboveChips, n: lo.rows.length }));
    const rFix = lo.rows.find((r) => r.id === ids.fix), rDash = lo.rows.find((r) => r.id === ids.dash);
    check(`${L} R9: each lost row shows its old text and the agent's reason`, !!rFix && !!rDash && rFix.text === Q.fix && rDash.text === Q.dash && rFix.ctx.includes('Its text changed or was removed.') && rFix.ctx.includes(`Reason given: ${WHY}`), JSON.stringify(rFix));
    const minH = phone ? 40 : 32;
    check(`${L} R10: a lost row has Jump (disabled), Re-attach and Remove, all shown without hover and big enough (${minH} px)`, rFix.btns.map((b) => b.t).join(',') === 'Jump,Re-attach,Remove' && rFix.btns[0].dis && !rFix.btns[1].dis && !rFix.btns[2].dis && rFix.btns.every((b) => b.vis && b.h >= minH && b.r <= viewport.width) && rFix.btns[1].op === 1 && rFix.btns[2].op === 1 && rFix.btns[0].op < 1, JSON.stringify(rFix.btns));
    const normal = await rows();
    check(`${L} R11: the list below holds only the 2 placed highlights; the "All" chip says 2`, normal.length === 2 && normal.every((r) => !r.jumpOff) && normal.some((r) => r.id === ids.moved && /quite good/.test(r.text)) && (await chipAll()) === 2, JSON.stringify(normal));
    await shot('2-lost-list');
    // the disabled Jump does nothing (a real click on it)
    const jb = page.locator(`#hlview .hrow.lost[data-h="${ids.fix}"] .hjp`);
    await (phone ? jb.tap({ force: true }) : jb.click({ force: true })); await sleep(250);
    check(`${L} R12: Jump on a lost highlight does nothing`, await inView());

    // ---- Remove, with Undo ----
    await act(page.locator(`#hlview .hrow.lost[data-h="${ids.dash}"] .hrm`)); await sleep(350);
    lo = await lost();
    const toast = await page.textContent('#hltoast').catch(() => '');
    check(`${L} R13: Remove takes the lost highlight off the list and offers Undo`, !!lo && lo.head === '1 highlight lost its place' && lo.rows.length === 1 && /Highlight removed/.test(toast) && /Undo/.test(toast) && !!hl(ids.dash).deleted, `${lo && lo.head} | ${toast}`);
    await shot('3-removed-undo');
    await act(page.locator('#hltoast .btn')); await sleep(400);
    lo = await lost();
    check(`${L} R14: Undo brings it back, still as lost (not as a normal highlight)`, !!lo && lo.head === '2 highlights lost their place' && !hl(ids.dash).deleted && !!hl(ids.dash).detached && (await count()) === 2, lo && lo.head);
    await act(page.locator(`#hlview .hrow.lost[data-h="${ids.dash}"] .hrm`)); await sleep(350);
    check(`${L} R15: removed again, it stays removed; the count is still 2`, (await lost()).rows.length === 1 && !!hl(ids.dash).deleted && (await count()) === 2);

    // ---- Re-attach: Cancel first, then for real ----
    const ra = page.locator(`#hlview .hrow.lost[data-h="${ids.fix}"] .hra`);
    await act(ra); await sleep(300);
    const barText = await page.textContent('#rabar .ram').catch(() => '');
    check(`${L} R16: Re-attach shows the report again and a bar that asks for the new text`, !(await inView()) && barText.includes('Select the new text for') && barText.includes('The fix ships on Friday after review'.slice(0, 20)) && (await page.locator('main.doc h2').first().isVisible()), barText);
    await act(page.locator('#rabar .btn:not(.pri)')); await sleep(300);
    check(`${L} R17: Cancel goes back to the Highlights view; the highlight is still lost`, (await inView()) && (await page.locator('#rabar').count()) === 0 && (await lost()).rows.length === 1 && !!hl(ids.fix).detached);
    await act(ra); await sleep(300);
    await act(page.locator('#rabar .btn.pri')); await sleep(200);
    const errText = await page.textContent('#rabar .ram').catch(() => '');
    check(`${L} R18: "Attach here" with nothing selected explains what to do (nothing is saved)`, /Select some text in the report first/.test(errText) && !!hl(ids.fix).detached, errText);
    const NEW = 'We will decide the date next week';
    await drag(NEW);
    const ask = await page.textContent('#rabar .ram').catch(() => '');
    await shot('4-reattach-bar');
    const barBox = await page.evaluate(() => { const r = document.querySelector('#rabar').getBoundingClientRect(); return { l: r.left, r: r.right, b: r.bottom }; });
    check(`${L} R19: after a real selection the bar offers to attach to those words, and fits the screen`, ask.includes('Attach to') && ask.includes(NEW.slice(0, 20)) && barBox.l >= 0 && barBox.r <= viewport.width && barBox.b <= viewport.height, `${ask} ${JSON.stringify(barBox)}`);
    await act(page.locator('#rabar .btn.pri')); await sleep(600);
    const m3 = await marks(), back = hl(ids.fix);
    const flashSeen = await page.evaluate((id) => { const m = document.querySelector(`main.doc mark.hlt[data-h="${id}"]`); if (!m) return false; const r = m.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; }, ids.fix);
    check(`${L} R20: the highlight is back in the report on the new words, in view, and counted (3)`, m3.some((m) => m.id === ids.fix && m.text === NEW) && flashSeen && (await count()) === 3 && (await page.locator('#rabar').count()) === 0, `count ${await count()} ${JSON.stringify(m3)}`);
    check(`${L} R21: the store has the new anchor, keeps the old words, and no "detached" mark`, back.anchor.quote === NEW && back.origQuote === Q.fix && !back.detached && !back.detachWhy && back.color === 'pink', JSON.stringify(back));
    await shot('5-reattached');

    // ---- the view after: nothing lost, Jump works on the re-attached one ----
    await showHl();
    const after = await rows();
    check(`${L} R22: the lost group is gone; the re-attached one is a normal row (3 rows, "All" 3)`, (await lost()) === null && after.length === 3 && after.some((r) => r.id === ids.fix && r.text === NEW && !r.jumpOff) && (await chipAll()) === 3, JSON.stringify(after));
    await shot('6-list-after');
    const row = page.locator(`#hlview .hrow[data-h="${ids.fix}"]`);
    if (!phone) await row.hover();
    await act(row.locator('.hjp')); await sleep(400);
    check(`${L} R23: Jump on it goes to its place in the report`, !(await inView()) && (await page.evaluate((id) => { const m = document.querySelector(`main.doc mark.hlt[data-h="${id}"]`); if (!m) return false; const r = m.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; }, ids.fix)));

    // ---- a second update that keeps everything needs no flag; reload keeps the state ----
    const again = hub('update', st.id);
    await page.reload(); await page.waitForSelector('#hlBtn'); await sleep(500);
    check(`${L} R24: a later update that removes nothing passes without the flag; reload keeps 3 placed, 0 lost`, again.status === 0 && !/detached [1-9]/.test(again.stdout) && (await count()) === 3 && (await marks()).length === 3, (again.stdout + again.stderr).trim());

    // ---- every row has Jump + Remove, shown without hover; Remove works on a normal row, with Undo ----
    await showHl();
    await page.mouse.move(2, 2); await sleep(250);
    const vis = await page.evaluate(() => [...document.querySelectorAll('#hlview .hrow:not(.lost)')].map((row) => [...row.querySelectorAll('.btn')].map((b) => ({ t: b.textContent, op: +getComputedStyle(b).opacity, w: b.getBoundingClientRect().width }))));
    check(`${L} R28: every normal row shows Jump and Remove side by side, without hover`, vis.length === 3 && vis.every((b) => b.map((x) => x.t).join(',') === 'Jump,Remove' && b.every((x) => x.op === 1 && x.w > 20)), JSON.stringify(vis));
    await shot('7-rows-jump-remove');
    await act(page.locator(`#hlview .hrow[data-h="${billId}"] .hrm`)); await sleep(350);
    const t2 = await page.textContent('#hltoast').catch(() => '');
    check(`${L} R29: Remove on a normal row takes it off the list and the count (2), with Undo`, (await rows()).length === 2 && (await count()) === 2 && /Highlight removed/.test(t2) && !!hl(billId).deleted, t2);
    await act(page.locator('#hltoast .btn')); await sleep(400);
    check(`${L} R30: Undo brings the normal row back (3)`, (await rows()).length === 3 && (await count()) === 3 && !hl(billId).deleted);

    // ---- row text: a click does not jump; a partial drag selects words and shows the selection toolbar ----
    const hq = page.locator(`#hlview .hrow[data-h="${billId}"] .hq`);
    await act(hq); await sleep(350);
    check(`${L} R33: a click on a row's text does not jump (still in the list)`, await inView());
    const part = 'stays under';
    const rp = await page.evaluate(({ id, part }) => { const n = document.querySelector(`#hlview .hrow[data-h="${id}"] .hq`).firstChild, i = n.nodeValue.indexOf(part), g = document.createRange(); g.setStart(n, i); g.setEnd(n, i + part.length); const b = g.getBoundingClientRect(); return { x1: b.left + 1, x2: b.right - 1, y: b.top + b.height / 2 }; }, { id: billId, part });
    await page.mouse.move(rp.x1, rp.y); await page.mouse.down(); await page.mouse.move(rp.x2, rp.y, { steps: 8 }); await page.mouse.up(); await sleep(400);
    const selState = await page.evaluate(() => { const b = document.querySelector('#selbar'), r = b && b.getBoundingClientRect(); return { sel: String(getSelection()), bar: !!b && getComputedStyle(b).display !== 'none' && r.width > 0, l: r ? r.left : -1, rgt: r ? r.right : -1, btns: b ? [...b.querySelectorAll('button')].filter((x) => x.getBoundingClientRect().width > 0).map((x) => x.textContent.trim()).filter(Boolean) : [] }; });
    check(`${L} R34: dragging over part of a row's text selects just those words, shows the toolbar (Comment, Edit, Highlight), and stays in the list`, selState.sel.trim() === part && selState.bar && ['Comment', 'Edit', 'Highlight'].every((b) => selState.btns.includes(b)) && selState.l >= 0 && selState.rgt <= viewport.width && (await inView()), JSON.stringify(selState));
    await shot('7b-row-partial-select');
    // Highlight from that toolbar: the same words get a highlight in the report (a new row); then it is removed again
    await act(page.locator('#hlbar .hlab')); await sleep(450);
    const partHl = loadHl(hf).highlights.find((x) => !x.deleted && x.anchor.quote === part);
    check(`${L} R35: Highlight on a row selection highlights those words in the report (4 rows, count 4)`, !!partHl && partHl.anchor.headingId === 'costs' && (await rows()).length === 4 && (await count()) === 4 && (await inView()), JSON.stringify(partHl || null));
    if (partHl) { await act(page.locator(`#hlview .hrow[data-h="${partHl.id}"] .hrm`)); await sleep(350); }
    check(`${L} R36: its Remove takes it off again (3)`, (await rows()).length === 3 && (await count()) === 3);

    // ---- a highlight whose text is simply not in this version (the store never marked it): shown as LOST ----
    const strayId = applyHl(hf, { op: 'add', anchor: A('A sentence that this version of the report does not have', 'costs'), color: 'blue' }).id;
    await page.reload(); await page.waitForSelector('#hlBtn'); await sleep(500);
    await showHl();
    const lo2 = await lost(), stray = lo2 && lo2.rows.find((r) => r.id === strayId);
    check(`${L} R31: a highlight not found in this version is listed as lost: Re-attach + Remove, Jump disabled, not counted`, !!stray && lo2.head === '1 highlight lost its place' && stray.btns.map((b) => b.t).join(',') === 'Jump,Re-attach,Remove' && stray.btns[0].dis && !hl(strayId).detached && (await count()) === 3 && (await chipAll()) === 3 && (await rows()).every((r) => r.id !== strayId) && !(await page.textContent('#hlview')).includes('not found in this version'), JSON.stringify(lo2));
    await shot('8-not-found-is-lost');
    await act(page.locator(`#hlview .hrow.lost[data-h="${strayId}"] .hrm`)); await sleep(350);
    check(`${L} R32: Remove clears it; no lost group is left`, (await lost()) === null && !!hl(strayId).deleted && (await count()) === 3);

    const noSide = await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
    check(`${L} R25: no sideways scroll`, noSide);
    check(`${L} R26: never a new tab, a browser dialog or a page error`, popups === 0 && ctx.pages().length === 1 && !errs.length, `tabs ${ctx.pages().length} | ${errs.join(' | ')}`);
  } catch (e) {
    const pg = browser.contexts()[0] && browser.contexts()[0].pages()[0];
    if (pg) await pg.screenshot({ path: path.join(SHOTS, `${label}-FAIL.png`) }).catch(() => {});
    throw e;
  } finally { await browser.close(); h.stop(); }
}

const ALL = [['1440-light', { width: 1440, height: 900 }, 'light'], ['2400-dark', { width: 2400, height: 1300 }, 'dark'], ['390-touch', { width: 390, height: 844 }, 'dark']];
for (const [label, vp, scheme] of ALL.filter(([l]) => !process.env.ONLY || l.startsWith(process.env.ONLY))) {
  try { await run(label, vp, scheme); } catch (e) { check(`${label}: run finished`, false, String(e.message).split('\n')[0]); }
}
console.log(results.join('\n'));
console.log(`shots: ${SHOTS}`);
process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
