// Real-browser speed check of the hub (not part of `node --test`: needs Playwright).
//   PLAYWRIGHT=<path to the playwright package> node scripts/__tests__/speed-ui.e2e.mjs [shotDir]
// A scratch store with 30 reports + a hub child process on a free port. Real clicks, taps and typing at 1440 light,
// 2400 dark and 390 touch. Every time is measured INSIDE the page, from the user's press/keystroke to the first
// painted frame that shows the result (so Playwright's own round trips are not counted).
// The user's goals: tab switch < 100 ms, comment save < 50 ms, search keystroke < 50 ms, hub.json < 30 ms.
// A time only counts when the 1-minute load is under 8 (before AND after the burst). Above that the timing line is
// printed as SKIP with the load, never as a FAIL; the behaviour checks (right tab, right result, saved comment,
// fresh data after a change) always run.
//   SPEED_KIT=<scripts dir>   measure another copy of the kit (e.g. a `git archive` of an older commit) with this file
//   ONLY=1440|2400|390        one size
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
const here = path.dirname(fileURLToPath(import.meta.url));
const S = process.env.SPEED_KIT ? path.resolve(process.env.SPEED_KIT) : path.join(here, '..');
const SHOTS = process.argv[2] || path.join(os.tmpdir(), 'speed-shots');
fs.mkdirSync(SHOTS, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const GOAL = { tabCached: 100, tabFirst: 100, comment: 50, search: 50, hubJson: 30, view: 100 };
const LOAD_MAX = Number(process.env.SPEED_LOAD_MAX || 8);
const load1 = () => os.loadavg()[0];
const median = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
const results = [], timings = [];
const check = (name, ok, extra = '') => results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' - ' + extra : ''}`);
// one timing line: counted (PASS/FAIL against the goal) only on a quiet machine, else SKIP with the load
const timed = (label, what, goal, list, l0) => {
  const l = Math.max(l0, load1()), med = median(list), row = { size: label, what, median: +med.toFixed(1), all: list.map((x) => +x.toFixed(1)), goal, load: +l.toFixed(1), counted: l < LOAD_MAX };
  timings.push(row);
  const txt = `${label} ${what}: median ${med.toFixed(1)} ms of ${list.length} (goal < ${goal} ms) [load ${l.toFixed(1)}]`;
  if (!row.counted) results.push(`SKIP ${txt} - not counted: load ${l.toFixed(1)} is over ${LOAD_MAX}`);
  else results.push(`${med < goal ? 'PASS' : 'FAIL'} ${txt}`);
};

// ---------- a scratch store: 30 reports in 4 folders, each with its own search word and plain lines to select ----------
const { addReport } = await import(path.join(S, 'hub.mjs'));
const { applyToFile } = await import(path.join(S, 'comments-store.mjs'));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'speed-ui-'));
const FAKE = 'fake-speed-lane (no such session)';
// The scratch hub can never reach a real agent session: its HOME is an empty temp folder (no ~/.claude sessions)
// and its PATH has no `claude` (every folder that holds one is dropped; node comes from a temp folder).
// This test also never tags, sends or edits with an agent.
const safeBin = path.join(dir, '.bin'), safeHome = path.join(dir, '.home');
fs.mkdirSync(safeBin); fs.mkdirSync(safeHome);
fs.symlinkSync(process.execPath, path.join(safeBin, 'node'));
const safePath = [safeBin, ...String(process.env.PATH || '').split(path.delimiter).filter((p) => p && !fs.existsSync(path.join(p, 'claude')))].join(path.delimiter);
const env = { ...process.env, HOME: safeHome, PATH: safePath, REPORT_HUB_DIR: dir, REPORT_TZ: 'UTC', REPORT_NO_AUTOSTART: '1', REPORT_TEAM_SYNC: 'off', REPORT_TEAM_GH: 'off', REPORT_TEAM_AGENTS: 'off', REPORT_DELIVER_ALLOW: FAKE };
Object.assign(process.env, { REPORT_TZ: 'UTC', REPORT_TEAM_GH: 'off', REPORT_DELIVER_ALLOW: FAKE });
const demo = fs.readFileSync(path.join(S, '../examples/demo-report.md'), 'utf8');
const NOTES = ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot', 'golf', 'hotel'];
// each report's own search word: 9 digits, at least 3 edits apart from every other report's word and from no
// letters (so no sound-alike), so the smart search (prefix, one typo, looser typos when nothing matches) never finds
// another report by it, and a report that loses its word is found by nothing (as perf.test did numbatzz -> quokkaxx)
const tag = (i) => [i % 10, Math.floor(i / 10), (i % 10 + 3 * Math.floor(i / 10) + 7) % 10].join('').repeat(3);
const mdOf = (i, extra = '') => demo.replace(/^# .*/m, `# Report ${i}`) + `\n\n## Speed notes\n\nThe search word of this report is quokka${i}x, tag ${tag(i)}.\n\n${NOTES.map((w) => `Speed note ${w} stays plain text.`).join('\n\n')}\n${extra}`;
// report 28 is the LONG one (about 60,000 characters, 3 decisions): the Highlights / Decisions list views are timed on it
const BIG = 28, bigLine = (k) => `Big paragraph ${k} talks about river${k} and stone${k} in plain words for the reader.`;
const bigExtra = '\n## Long part\n\n' + Array.from({ length: 600 }, (_, k) => bigLine(k) + (k % 60 === 59 ? `\n\n## Long part ${k}\n` : '')).join('\n\n') + '\n' +
  [1, 2, 3].map((d) => `\n## Speed decision ${d}\n\n\`\`\`decision\n{"id":"speed-d${d}","question":"Speed question ${d}: ship it now?","options":[{"id":"yes","label":"Yes"},{"id":"no","label":"No"}],"recommended":"yes","why":"It is ready."}\n\`\`\`\n`).join('');
const ids = [];
for (let i = 0; i < 30; i++) {
  const f = path.join(dir, `r${i}.md`); fs.writeFileSync(f, mdOf(i, i === BIG ? bigExtra : ''));
  const id = addReport(dir, f, { folder: `F${i % 4}`, author: FAKE }); ids.push(id);
  // every report has comment history (12 threads, 3 messages each): the open counts in hub.json are real work
  const cf = path.join(dir, 'reports', id, 'comments.json');
  for (let t = 0; t < 12; t++) { const d = applyToFile(cf, { op: 'add', author: 'you', text: `seed ${t}`, anchor: { quote: t % 2 ? 'Numbers look good so far' : 'The canary started on Monday' } }); const tid = d.threads[d.threads.length - 1].id; applyToFile(cf, { op: 'reply', threadId: tid, author: 'you', text: `seed reply ${t}a` }); applyToFile(cf, { op: 'reply', threadId: tid, author: 'you', text: `seed reply ${t}b` }); if (t >= 2) applyToFile(cf, { op: 'resolve', threadId: tid }); }
}
// the long report: 20 more open threads on its paragraphs, 6 threads whose text is gone or reworded (the slow fuzzy
// search), 10 highlights (2 of them on commented text), 1 comment inside a decision
{
  const { applyToFile: hl } = await import(path.join(S, 'highlights-store.mjs'));
  const d = path.join(dir, 'reports', ids[BIG]), cf = path.join(d, 'comments.json'), hf = path.join(d, 'highlights.json');
  for (let k = 0; k < 20; k++) applyToFile(cf, { op: 'add', author: 'you', text: `big note ${k}`, anchor: { quote: `river${k * 29} and stone${k * 29} in plain words` } });
  for (let k = 0; k < 3; k++) applyToFile(cf, { op: 'add', author: 'you', text: `lost note ${k}`, anchor: { quote: `This sentence about otter${k} was removed from the report long ago` } });
  for (let k = 0; k < 3; k++) applyToFile(cf, { op: 'add', author: 'you', text: `reworded note ${k}`, anchor: { quote: `Big paragraph ${400 + k} talks about the river${400 + k} and stone${400 + k} in plain word` } });
  applyToFile(cf, { op: 'add', author: 'you', text: 'on a decision', anchor: { quote: 'Speed question 2: ship it now?' } });
  const COL = ['yellow', 'green', 'blue', 'pink', 'purple'];
  for (let k = 0; k < 10; k++) hl(hf, { op: 'add', color: COL[k % 5], anchor: { quote: k < 2 ? `river${k * 29} and stone${k * 29}` : `Big paragraph ${k * 53 + 7} talks about` } });
}
const cli = (...a) => execFileSync('node', [path.join(S, 'hub.mjs'), ...a], { env, encoding: 'utf8' });
const hub = await startHub(S, env);
const BASE = hub.base;
const J = (p, o) => fetch(BASE + p, o).then((r) => r.json());

// ---------- in-page stopwatches ----------
// hub page: tab switch (press on the tab -> the report's frame is shown, has its title, and painted one frame) and
// search (each input event -> the result list was rebuilt and painted)
const HUB_WATCH = () => {
  window.__sp = {
    armTab(id) {
      this.tab = new Promise((ok) => {
        let t0 = null, done = false;
        const down = () => { t0 = performance.now(); document.removeEventListener('pointerdown', down, true); tick(); };
        document.addEventListener('pointerdown', down, true);
        const tick = () => {
          if (done) return;
          if (performance.now() - t0 > 15000) { done = true; return ok({ timeout: true }); }
          const f = [...document.querySelectorAll('iframe.rf')].find((x) => x.dataset.id === id && !x.hidden);
          let d = null; try { d = f && f.contentDocument; } catch (e) {}
          const h = d && d.querySelector('main.doc h1');
          if (h && f.contentWindow.location.pathname.indexOf('/r/' + id + '/') >= 0) {
            done = true;
            const title = h.textContent, w = f.contentWindow;
            return w.requestAnimationFrame(() => {
              const shown = performance.now() - t0;
              const fin = () => (d.readyState === 'complete' ? ok({ shown, complete: performance.now() - t0, title, on: (document.querySelector('.tab.on') || {}).dataset && document.querySelector('.tab.on').dataset.id }) : setTimeout(fin, 4));
              fin();
            });
          }
          setTimeout(tick, 2);
        };
      });
    },
    armSearch() {
      const q = document.querySelector('#q'), res = document.querySelector('#results'), out = (this.keys = []);
      let t0 = null;
      q.addEventListener('input', () => { t0 = performance.now(); }, true);
      new MutationObserver(() => { if (t0 == null) return; const s = t0; t0 = null; requestAnimationFrame(() => out.push(performance.now() - s)); }).observe(res, { childList: true });
    },
  };
};
// report page: comment save (press on Comment / Reply -> the new message is in the thread column and painted)
const armSave = (text) => {
  window.__sv = new Promise((ok) => {
    let t0 = null;
    const dn = (e) => { if (e.target.closest && e.target.closest('.rin .btn.pri')) { t0 = performance.now(); document.removeEventListener('pointerdown', dn, true); look(); } };
    document.addEventListener('pointerdown', dn, true);
    const th = document.querySelector('#threads');
    const has = () => [...th.querySelectorAll('.msg')].some((m) => m.textContent.indexOf(text) >= 0);
    const mo = new MutationObserver(() => look());
    const look = () => { if (t0 == null || !has()) return; mo.disconnect(); const dom = performance.now() - t0; requestAnimationFrame(() => ok({ ms: performance.now() - t0, dom })); };
    mo.observe(th, { childList: true, subtree: true });
    setTimeout(() => ok({ timeout: true }), 15000);
  });
};

async function run(label, viewport, scheme) {
  const phone = viewport.width < 600, L = label;
  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext({ viewport, colorScheme: scheme, hasTouch: phone, isMobile: phone });
    const page = await ctx.newPage(); page.setDefaultTimeout(15000);
    const errs = []; page.on('pageerror', (e) => errs.push(e.message));
    const act = (loc) => (phone ? loc.tap() : loc.click());
    const shot = (n) => page.screenshot({ path: path.join(SHOTS, `speed-${L}-${n}.png`) });
    const frameOf = async (rid) => { for (let i = 0; i < 150; i++) { const fr = page.frames().find((x) => x.url().includes(`/r/${rid}/`)); if (fr) { try { await fr.waitForSelector('main.doc', { timeout: 2000 }); return fr; } catch {} } await sleep(100); } throw new Error('report frame not found'); };
    await page.goto(BASE);
    await page.waitForSelector('iframe.rf:not([hidden])');
    await page.waitForFunction(() => { const f = document.querySelector('iframe.rf:not([hidden])'); return f && f.contentDocument && f.contentDocument.readyState === 'complete' && f.contentDocument.querySelector('main.doc h1'); });
    await page.evaluate(HUB_WATCH);
    const drawer = async () => { if (phone && !(await page.evaluate(() => document.querySelector('#side').classList.contains('show')))) { await page.locator('#sideBtn').tap(); await sleep(350); } };

    // R1 the hub shows every report
    await drawer();
    const tabs = await page.$$eval('#list .tab[data-id]', (ts) => ts.map((t) => t.dataset.id));
    check(`${L} R1: the sidebar lists all 30 reports`, new Set(tabs).size === 30, `tabs=${new Set(tabs).size}`);
    await shot('01-hub');

    // R2 first visit of a tab (not preloaded: the quiet preloader only takes the next few in sidebar order)
    const switchTo = async (id) => {
      await drawer();
      await page.evaluate((id) => window.__sp.armTab(id), id);
      await act(page.locator(`#list .tab[data-id="${id}"]`).first()); // scrolls it into view; retries if the sidebar redraws
      return page.evaluate(() => window.__sp.tab);
    };
    const titleOf = (id) => `Report ${ids.indexOf(id)}`;
    const far = tabs.slice(-5), first = [], firstDone = [];
    let l0 = load1(), okTitles = true;
    for (const id of far) { const r = await switchTo(id); if (r.timeout || r.title !== titleOf(id) || r.on !== id) okTitles = false; else { first.push(r.shown); firstDone.push(r.complete); } await sleep(250); }
    check(`${L} R2: a click on 5 tabs never opened before shows the right report each time`, okTitles && first.length === 5);
    if (first.length) { timed(L, 'tab switch, first visit (press -> report painted)', GOAL.tabFirst, first, l0); timings.push({ size: L, what: 'tab switch, first visit, fully loaded (charts drawn)', median: +median(firstDone).toFixed(1), all: firstDone.map((x) => +x.toFixed(1)), goal: null, load: +Math.max(l0, load1()).toFixed(1), counted: Math.max(l0, load1()) < LOAD_MAX }); }
    // R3 back to tabs already open (the 5 just visited are kept alive)
    const cached = []; l0 = load1(); okTitles = true;
    for (const id of far) { const r = await switchTo(id); if (r.timeout || r.title !== titleOf(id) || r.on !== id) okTitles = false; else cached.push(r.shown); await sleep(120); }
    check(`${L} R3: switching back to 5 open tabs shows the right report each time`, okTitles && cached.length === 5);
    if (cached.length) timed(L, 'tab switch, open tab (press -> report painted)', GOAL.tabCached, cached, l0);
    await shot('02-tab-switched');
    const hiddenReady = (id) => page.evaluate((id) => { const f = [...document.querySelectorAll('iframe.rf')].find((x) => x.dataset.id === id); let d = null; try { d = f && f.contentDocument; } catch (e) {} return !!(f && f.hidden && d && d.readyState === 'complete' && d.querySelector('main.doc h1')); }, id);
    const waitHidden = async (id, ms) => { for (const t0 = Date.now(); Date.now() - t0 < ms;) { if (await hiddenReady(id)) return true; await sleep(100); } return false; };
    // R3b (mouse only) resting the pointer on a tab loads it in the background, so the click finds it ready
    if (!phone) {
      const mid = tabs.slice(8, 13), warmed = [], hov = []; l0 = load1(); okTitles = true;
      for (const id of mid) {
        await page.locator(`#list .tab[data-id="${id}"]`).first().hover();
        warmed.push(await waitHidden(id, 4000));
        await page.evaluate((id) => window.__sp.armTab(id), id);
        await page.locator(`#list .tab[data-id="${id}"]`).first().click();
        const r = await page.evaluate(() => window.__sp.tab);
        if (r.timeout || r.title !== titleOf(id) || r.on !== id) okTitles = false; else hov.push(r.shown);
        await sleep(150);
      }
      check(`${L} R3b: resting the pointer on a tab loads that report in the background (5 of 5)`, warmed.every(Boolean), JSON.stringify(warmed));
      check(`${L} R3c: the click after it shows the right report each time`, okTitles && hov.length === 5);
      if (hov.length) timed(L, 'tab switch, first visit after the pointer rested on the tab', GOAL.tabFirst, hov, l0);
      const kept = await page.evaluate(() => document.querySelectorAll('iframe.rf').length);
      check(`${L} R3d: the page keeps at most 6 reports alive (no pile-up from hovering)`, kept <= 6, `frames=${kept}`);
    }
    // R3e the quiet preloader: a few seconds after a switch, the tab below the open one is loaded in the background
    {
      const pre = [], got = []; l0 = load1(); okTitles = true;
      let cur = tabs[14];
      await switchTo(cur);
      for (let k = 0; k < 3; k++) {
        const next = tabs[tabs.indexOf(cur) + 1];
        if (phone) { await page.locator('#scrim').tap({ position: { x: 370, y: 400 } }).catch(() => {}); }
        got.push(await waitHidden(next, 15000));
        const r = await switchTo(next);
        if (r.timeout || r.title !== titleOf(next) || r.on !== next) okTitles = false; else pre.push(r.shown);
        cur = next;
      }
      check(`${L} R3e: the tab below the open one is preloaded while you read (3 of 3)`, got.every(Boolean), JSON.stringify(got));
      check(`${L} R3f: a click on a preloaded tab shows the right report`, okTitles && pre.length === 3);
      if (pre.length) timed(L, 'tab switch, preloaded neighbour (press -> report painted)', GOAL.tabFirst, pre, l0);
      // R3g a tab kept in the background shows a comment that arrived while it was hidden
      const back = tabs[tabs.indexOf(cur) - 1], note = `arrived while hidden ${L}`;
      await J(`r/${back}/comments`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'add', author: 'you', text: note, anchor: { quote: 'Speed note hotel' } }) });
      await sleep(1800); // the hub notices the change (it looks every 0.6 s) and tells the page
      const rb = await switchTo(back), frb = await frameOf(back);
      const seenNote = await frb.waitForFunction((t) => [...document.querySelectorAll('#threads .th')].some((c) => c.textContent.indexOf(t) >= 0), note, { timeout: 5000 }).then(() => true).catch(() => false);
      check(`${L} R3g: a kept tab shows a comment that arrived while it was hidden`, !rb.timeout && rb.title === titleOf(back) && seenNote);
    }

    // R4 search: type a word one key at a time; every key repaints the result list
    await drawer();
    await page.evaluate(() => window.__sp.armSearch());
    await act(page.locator('#q'));
    const n = { '1440': 17, '2400': 23, '390': 5 }[L] ?? 9, word = tag(n);
    l0 = load1();
    await page.keyboard.type(word, { delay: 130 });
    await page.waitForFunction((k) => window.__sp.keys.length >= k, word.length, { timeout: 8000 }).catch(() => {});
    const keys = await page.evaluate(() => window.__sp.keys);
    const res = await page.$$eval('#results .res', (rs) => rs.map((r) => r.querySelector('b').textContent));
    check(`${L} R4: every keystroke repainted the results (${keys.length}/${word.length})`, keys.length === word.length);
    check(`${L} R5: the full word finds exactly its report`, res.length === 1 && res[0] === `Report ${n}`, JSON.stringify(res));
    if (keys.length) timed(L, 'search keystroke (key -> results painted)', GOAL.search, keys, l0);
    await shot('03-search');
    // R6 the result opens its report; R7 Escape brings the list back
    await page.evaluate((id) => window.__sp.armTab(id), ids[n]);
    await act(page.locator('#results .res').first());
    const viaSearch = await page.evaluate(() => window.__sp.tab);
    check(`${L} R6: a click on the result opens that report`, !viaSearch.timeout && viaSearch.title === `Report ${n}`, JSON.stringify(viaSearch));
    await drawer();
    await act(page.locator('#q')); await page.keyboard.press('Escape'); await sleep(200);
    check(`${L} R7: Escape clears the search and shows the report list again`, await page.evaluate(() => document.querySelector('#results').hidden && !document.querySelector('#list').hidden && document.querySelector('#q').value === ''));
    if (phone) { await page.locator('#scrim').tap({ position: { x: 370, y: 400 } }).catch(() => {}); await sleep(300); }

    // R8 comment save, 5 times. Desktop: select text with the mouse -> Comment -> type -> Comment.
    // Phone: open the comments sheet, tap a thread, type a reply, tap Reply (text selection there is a long-press).
    const rid = ids[n], fr = await frameOf(rid);
    const before = (await J(`r/${rid}/comments`)).threads.length, saves = [], doms = [];
    const openBefore = (await J('hub.json')).reports.find((r) => r.id === rid).open;
    l0 = load1();
    if (!phone) {
      for (const w of NOTES.slice(0, 5)) {
        const text = `Speed note ${w}`, body = `speed ${L} ${w}`;
        const box = async () => fr.evaluate((text) => { const w = document.createTreeWalker(document.querySelector('main.doc'), NodeFilter.SHOW_TEXT); let nd; while ((nd = w.nextNode())) { const i = nd.nodeValue.indexOf(text); if (i >= 0) { nd.parentNode.scrollIntoView({ block: 'center' }); const g = document.createRange(); g.setStart(nd, i); g.setEnd(nd, i + text.length); const b = g.getBoundingClientRect(); return { x1: b.left + 1, x2: b.right - 1, y: b.top + b.height / 2 }; } } return null; }, text);
        await box(); await sleep(200);
        const b = await box(), off = await (await fr.frameElement()).boundingBox();
        await page.mouse.move(off.x + b.x1, off.y + b.y); await page.mouse.down(); await page.mouse.move(off.x + b.x2, off.y + b.y, { steps: 6 }); await page.mouse.up();
        await fr.locator('#selbar #cbtn').click();
        await fr.locator('#composer textarea').click();
        await page.keyboard.type(body);
        await fr.evaluate(armSave, body);
        await fr.locator('#composer .rin .btn.pri').click();
        const r = await fr.evaluate(() => window.__sv);
        if (!r.timeout) { saves.push(r.ms); doms.push(r.dom); }
        await sleep(250);
      }
    } else {
      await fr.locator('#cfab').tap(); await sleep(450);
      const tid = await fr.evaluate(() => document.querySelector('#threads .th:not(.collapsed)').dataset.t);
      await shot('04a-comments-sheet');
      if (process.env.SPEED_DEBUG) console.log('DEBUG ' + JSON.stringify(await fr.evaluate((tid) => { const b = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return [Math.round(r.top), Math.round(r.bottom)]; }; const c = document.querySelector(`#threads .th[data-t="${tid}"]`); return { ih: innerHeight, margin: b(document.querySelector('#margin')), cls: document.querySelector('#margin').className, card: b(c), ta: b(c.querySelector(':scope > .rin textarea')), act: c.className }; }, tid)) + ' frame ' + JSON.stringify(await (await fr.frameElement()).boundingBox()));
      for (const w of NOTES.slice(0, 5)) {
        const body = `speed ${L} ${w}`;
        const card = fr.locator(`#threads .th[data-t="${tid}"]`);
        // a closed thread shows a "Reply…" line: a tap on it opens the thread and puts the cursor in the reply box
        if (await card.locator(':scope > .rlink').isVisible().catch(() => false)) { await card.locator(':scope > .rlink').tap(); await sleep(300); }
        else await card.locator(':scope > .rin textarea').tap();
        await page.keyboard.type(body);
        await fr.evaluate(armSave, body);
        await card.locator(':scope > .rin .btn.pri').tap();
        const r = await fr.evaluate(() => window.__sv);
        if (!r.timeout) { saves.push(r.ms); doms.push(r.dom); }
        await sleep(250);
      }
    }
    check(`${L} R8: 5 ${phone ? 'replies' : 'comments'} typed and saved, each one shown in the thread column`, saves.length === 5, `shown=${saves.length}`);
    if (saves.length) timed(L, `comment save (press -> ${phone ? 'reply' : 'comment'} painted)`, GOAL.comment, saves, l0);
    await shot('04-comment-saved');
    // R9 the server has them (not only the page), and the sidebar count in hub.json followed at once
    const after = await J(`r/${rid}/comments`);
    const texts = after.threads.flatMap((t) => t.messages.map((m) => m.text)).filter((t) => t.startsWith(`speed ${L} `));
    check(`${L} R9: all 5 are stored on the hub`, texts.length === 5 && (phone ? after.threads.length === before : after.threads.length === before + 5), `stored=${texts.length} threads ${before}->${after.threads.length}`);
    const openAfter = (await J('hub.json')).reports.find((r) => r.id === rid).open;
    check(`${L} R10: hub.json's open count for that report is fresh right after the save`, openAfter === openBefore + (phone ? 0 : 5), `${openBefore}->${openAfter}`);
    // R11 they survive a reload
    await page.reload(); const fr2 = await frameOf(rid);
    await fr2.waitForFunction(() => document.querySelectorAll('#threads .th').length > 0, null, { timeout: 8000 }).catch(() => {});
    if (phone) { await fr2.locator('#cfab').tap(); await sleep(400); }
    const shownAfter = await fr2.evaluate((p) => { const all = [...document.querySelectorAll('#threads .th')].map((c) => c.textContent).join(' '); return ['alpha', 'bravo', 'charlie', 'delta', 'echo'].filter((w) => all.indexOf(p + w) >= 0).length; }, `speed ${L} `);
    check(`${L} R11: after a reload the saved ${phone ? 'replies are' : 'comments are'} still there`, phone ? shownAfter >= 1 : shownAfter === 5, `visible=${shownAfter}`);
    await shot('05-after-reload');

    // ---------- V rows: Highlights / Decisions list views on the long report (top-bar buttons, real presses) ----------
    {
      const big = ids[BIG];
      await page.evaluate(HUB_WATCH); // the page was reloaded in R11
      await switchTo(big);
      if (phone) { await page.locator('#scrim').tap({ position: { x: 370, y: 400 } }).catch(() => {}); await sleep(300); }
      const fb = await frameOf(big);
      await fb.waitForFunction(() => document.querySelectorAll('mark.cm').length >= 20 && document.querySelectorAll('mark.hlt').length >= 10, null, { timeout: 15000 }).catch(() => {});
      await sleep(1500); // the page's idle work (it looks up every thread's text once) is done
      // the words each thread / highlight covers (one thread may be several <mark> pieces when it crosses a
      // highlight; how many pieces depends on which was drawn first, the words do not)
      const marksNow = () => fb.evaluate(() => { const words = (sel, key) => { const by = {}; document.querySelectorAll(sel).forEach((m) => { const k = m.getAttribute(key); if (!m.parentNode.closest(sel + `[${key}="${k}"]`)) by[k] = (by[k] || '') + m.textContent; }); return Object.keys(by).sort().map((k) => k + ':' + by[k]).join('|'); }; return { cm: words('main.doc mark.cm', 'data-t'), hl: words('main.doc mark.hlt', 'data-h'), n: document.querySelectorAll('main.doc mark.cm').length, cards: document.querySelectorAll('#threads .th').length }; });
      const m0 = await marksNow();
      check(`${L} V1: the long report shows its comments and highlights in the text (22+ comment marks, 10 highlights)`, m0.n >= 22 && m0.hl.split('|').length === 10, `comment marks=${m0.n} highlights=${m0.hl.split('|').length}`);
      // stopwatch in the hub page: press on a view button -> the list (or the report again) is on screen and painted
      await page.evaluate(() => {
        window.__vw = (want) => new Promise((ok) => {
          let t0 = null;
          const dn = () => { t0 = performance.now(); document.removeEventListener('pointerdown', dn, true); tick(); };
          document.addEventListener('pointerdown', dn, true);
          const tick = () => {
            const d = document.querySelector('iframe.rf:not([hidden])').contentDocument, on = d.documentElement.classList.contains('hlv');
            const rows = d.querySelectorAll('#hlview .hrow').length, head = ((d.querySelector('#hlview h2') || {}).textContent || '').toLowerCase();
            if (want === 'report' ? !on : on && head === want && rows > 0) return d.defaultView.requestAnimationFrame(() => { const ms = performance.now() - t0; setTimeout(() => ok({ ms, rows }), 0); });
            if (performance.now() - t0 > 20000) return ok({ timeout: true });
            setTimeout(tick, 1);
          };
        });
      });
      const press = async (sel, want) => { const p = page.evaluate((w) => window.__vw(w), want); await act(page.locator(sel)); const r = await p; await sleep(250); return r; };
      const toHl = [], toDec = [], back = []; l0 = load1(); let rowsOk = true, firstHl = null;
      for (let k = 0; k < 5; k++) {
        let r = await press('#hubHl', 'highlights'); if (r.timeout || r.rows !== 10) rowsOk = false; else { toHl.push(r.ms); if (k === 0) firstHl = r.ms; }
        if (k === 0) {
          const v = await fb.evaluate(() => ({ withCm: [...document.querySelectorAll('#hlview .hrow .hctx')].filter((x) => /💬 comment/.test(x.textContent)).length, lost: [...document.querySelectorAll('#hlview .hrow .hctx')].filter((x) => /not found/.test(x.textContent)).length, cards: document.querySelectorAll('#threads .th').length, first: (document.querySelector('#hlview .hrow .hq') || {}).textContent }));
          check(`${L} V2: the Highlights list has 10 rows in report order; the 2 on commented text say so; the comments column keeps only those threads`, v.withCm === 2 && v.lost === 0 && v.cards === 2 && /river0 and stone0/.test(v.first), JSON.stringify(v));
          await shot('06-highlights-list');
        }
        r = await press('#hubDec', 'decisions'); if (r.timeout || r.rows !== 4) rowsOk = false; else toDec.push(r.ms); // 3 long-part decisions + the demo's own
        if (k === 0) {
          const v = await fb.evaluate(() => ({ q: [...document.querySelectorAll('#hlview .hrow')].map((x) => x.textContent).join(' '), cards: document.querySelectorAll('#threads .th').length }));
          check(`${L} V3: the Decisions list has the questions; the comments column keeps the 1 thread written on a decision`, /Speed question 1/.test(v.q) && /Speed question 3/.test(v.q) && v.cards === 1, `cards=${v.cards}`);
          await shot('07-decisions-list');
        }
        r = await press('#hubDec', 'report'); if (r.timeout) rowsOk = false; else back.push(r.ms);
      }
      check(`${L} V4: 5 rounds Highlights -> Decisions -> report: every list had its rows (10 and 4)`, rowsOk && toHl.length === 5 && toDec.length === 5 && back.length === 5);
      if (toHl.length) timed(L, 'open the Highlights list, long report (press -> list painted)', GOAL.view, toHl, l0);
      if (firstHl != null) timings.push({ size: L, what: 'open the Highlights list, very first time', median: +firstHl.toFixed(1), all: [+firstHl.toFixed(1)], goal: GOAL.view, load: +Math.max(l0, load1()).toFixed(1), counted: Math.max(l0, load1()) < LOAD_MAX });
      if (toDec.length) timed(L, 'Highlights list -> Decisions list (press -> list painted)', GOAL.view, toDec, l0);
      if (back.length) timed(L, 'list view -> back to the report (press -> report painted)', GOAL.view, back, l0);
      // V5 after all that switching the report text carries exactly the same comment marks and highlights as before
      const m1 = await marksNow();
      check(`${L} V5: back in the report, every comment mark and highlight is where it was (same threads, same words)`, m1.cm === m0.cm && m1.hl === m0.hl && m1.cards === m0.cards, `marks ${m0.n}->${m1.n} cards ${m0.cards}->${m1.cards}`);
      // V6 Jump from the list lands on that highlight in the report
      await press('#hubHl', 'highlights');
      await act(fb.locator('#hlview .hrow .hjp').nth(4));
      const jumped = await fb.waitForFunction(() => { if (document.documentElement.classList.contains('hlv')) return false; const f = document.querySelector('main.doc mark.hlt.flash'); if (!f) return false; const r = f.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight ? f.textContent : false; }, null, { timeout: 5000 }).then((h) => h.jsonValue()).catch(() => '');
      check(`${L} V6: Jump on a row goes back to the report with that highlight on screen`, /^Big paragraph \d+ talks about$/.test(jumped), String(jumped));
      await shot('08-jumped-to-highlight');
      // V7 a new comment made after the switching still lands on the right words (the kept text model is current)
      if (!phone) {
        const text = 'river300 and stone300', body = `after views ${L}`;
        const box = () => fb.evaluate((text) => { const w = document.createTreeWalker(document.querySelector('main.doc'), NodeFilter.SHOW_TEXT); let nd; while ((nd = w.nextNode())) { const i = nd.nodeValue.indexOf(text); if (i >= 0) { nd.parentNode.scrollIntoView({ block: 'center' }); const g = document.createRange(); g.setStart(nd, i); g.setEnd(nd, i + text.length); const b = g.getBoundingClientRect(); return { x1: b.left + 1, x2: b.right - 1, y: b.top + b.height / 2 }; } } return null; }, text);
        await box(); await sleep(250);
        const b = await box(), off = await (await fb.frameElement()).boundingBox();
        await page.mouse.move(off.x + b.x1, off.y + b.y); await page.mouse.down(); await page.mouse.move(off.x + b.x2, off.y + b.y, { steps: 6 }); await page.mouse.up();
        await fb.locator('#selbar #cbtn').click();
        await fb.locator('#composer textarea').click();
        await page.keyboard.type(body);
        await fb.locator('#composer .rin .btn.pri').click();
        const marked = await fb.waitForFunction((body) => { const c = [...document.querySelectorAll('#threads .th')].find((x) => x.textContent.indexOf(body) >= 0); if (!c) return false; return [...document.querySelectorAll(`main.doc mark.cm[data-t="${c.dataset.t}"]`)].map((m) => m.textContent).join(''); }, body, { timeout: 6000 }).then((h) => h.jsonValue()).catch(() => '');
        check(`${L} V7: a comment made after the switching is marked on exactly the selected words`, marked === text, String(marked));
      }
    }
    check(`${L} R12: no page error`, errs.length === 0, errs.slice(0, 2).join(' | '));
    await ctx.close();
  } finally { await browser.close(); }
}

const ALL = [['1440', { width: 1440, height: 900 }, 'light'], ['2400', { width: 2400, height: 1300 }, 'dark'], ['390', { width: 390, height: 844 }, 'light']];
let crashed = null;
try {
  for (const [label, vp, scheme] of ALL.filter(([l]) => !process.env.ONLY || l === process.env.ONLY)) await run(label, vp, scheme);

  // ---------- server answers (no browser): time + freshness ----------
  const fetchMs = async (p, runs = 15) => { const out = []; for (let i = 0; i < runs; i++) { const t = performance.now(); await fetch(BASE + p).then((r) => r.text()); out.push(performance.now() - t); } return out; };
  let l0 = load1();
  timed('server', 'GET hub.json, 30 reports', GOAL.hubJson, await fetchMs('hub.json'), l0);
  l0 = load1();
  timed('server', 'GET search?q=quokka', GOAL.search, await fetchMs('search?q=quokka'), l0);
  const hj = await J('hub.json');
  check('server R13: hub.json lists 30 reports with their size, version and open comment count', hj.reports.length === 30 && hj.reports.every((r) => r.size > 1000 && r.v > 0 && r.open >= 2), JSON.stringify(hj.reports.slice(0, 1).map((r) => [r.size, r.v, r.open])));
  // R14 a report rewritten by its agent is found by its new words at once, and no longer by the old ones
  const up = path.join(dir, 'r0.md'); fs.writeFileSync(up, mdOf(0, '\nA fresh line about wombatzz arrived.\n').replace(tag(0), 'numbat0x'));
  const v0 = hj.reports.find((r) => r.id === ids[0]).v;
  await sleep(1100); cli('update', ids[0], up);
  const s1 = await J('search?q=wombatzz'), s2 = await J(`search?q=${tag(0)}`), s3 = await J('search?q=numbat0x');
  check('server R14: search follows a rewritten report at once (new words found, removed words gone)', s1.length === 1 && s1[0].id === ids[0] && s2.length === 0 && s3.length === 1, `new=${s1.length} old=${s2.length} renamed=${s3.length}`);
  const v1 = (await J('hub.json')).reports.find((r) => r.id === ids[0]).v;
  check('server R15: hub.json gives that report a new version after the rewrite', v1 !== v0, `${v0}->${v1}`);
  // R16 a comment written by another process (an agent's CLI reply) shows in hub.json and in the comments at once
  const cf = path.join(dir, 'reports', ids[1], 'comments.json');
  const o0 = (await J('hub.json')).reports.find((r) => r.id === ids[1]).open;
  execFileSync('node', ['-e', `import(${JSON.stringify(path.join(S, 'comments-store.mjs'))}).then((m)=>m.applyToFile(${JSON.stringify(cf)},{op:'add',author:'you',text:'from another process',anchor:{quote:'Numbers look good so far'}}))`], { env });
  const o1 = (await J('hub.json')).reports.find((r) => r.id === ids[1]).open, c1 = await J(`r/${ids[1]}/comments`);
  check('server R16: a comment saved by another process shows in hub.json and in the comments at once', o1 === o0 + 1 && c1.threads.some((t) => t.messages[0].text === 'from another process'), `${o0}->${o1}`);
  // R17 a renamed tab and a deleted tab are in hub.json at once
  await J('hub', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'rename', id: ids[2], title: 'Renamed zebu' }) });
  await J('hub', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'delete', id: ids[3] }) });
  const hj2 = await J('hub.json'), s4 = await J('search?q=zebu'), s5 = await J(`search?q=${tag(3)}`);
  check('server R17: a rename and a delete are in hub.json and in search at once', hj2.reports.find((r) => r.id === ids[2]).title === 'Renamed zebu' && !!hj2.reports.find((r) => r.id === ids[3]).deleted && s4.length === 1 && s5.length === 0, `zebu=${s4.length} deleted found=${s5.length}`);
} catch (e) { crashed = e; }
hub.stop();

console.log(results.join('\n'));
console.log('\nTIMINGS ' + JSON.stringify({ kit: S, load: os.loadavg().map((x) => +x.toFixed(1)), timings }));
const fail = results.filter((r) => r.startsWith('FAIL')).length, skip = results.filter((r) => r.startsWith('SKIP')).length;
console.log(`\n${results.length - fail - skip} pass, ${fail} fail, ${skip} timing lines not counted (load over ${LOAD_MAX})`);
if (crashed) { console.error('CRASH ' + (crashed.stack || crashed.message)); process.exit(1); }
process.exit(fail ? 1 : 0);
