// Real-browser check: search inside a report (inline design). Real clicks, taps and keys on a 30,000-word report:
//   Search sits in the middle switch (Decisions · Highlights · Search); it opens a box INLINE at the top of the content;
//   typing filters the content below in place: report view -> snippets grouped by section with Jump;
//   Decisions / Highlights lists -> their rows; clearing the box or Esc brings everything back.
//   Also: close matches (stem, typo, accent, many words), ↑ ↓ Enter, the chip row + section filter, the jump + flash,
//   a result inside a folded block, "/" and Ctrl+F, speed per keystroke, and the hub's own button.
//   1440 light + 2400 dark + 390 touch, scratch hub on a free port.
//   PLAYWRIGHT=<path to playwright> node scripts/__tests__/search-ui.e2e.mjs [shotDir]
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
const SHOTS = process.argv[2] || path.join(os.tmpdir(), 'search-ui-shots');
fs.mkdirSync(SHOTS, { recursive: true });
const { startHub } = await import('./hub-proc.mjs');
const results = [];
const check = (name, ok, extra = '') => { results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' - ' + extra : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// the demo report + known words + two more decisions + filler up to 30,000 words (about 4,000 different words)
function bigReport() {
  let seed = 11; const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const syl = ['ta', 'ri', 'mo', 'ken', 'lu', 'sa', 've', 'do', 'pi', 'nor', 'ba', 'che', 'gra', 'ti', 'on', 'er', 'fo', 'mi', 'zu', 'hal', 'qua', 'wen'];
  const vocab = []; for (let i = 0; i < 4000; i++) { let w = ''; const n = 2 + Math.floor(rnd() * 3); for (let k = 0; k < n; k++) w += syl[Math.floor(rnd() * syl.length)]; vocab.push(w); }
  let md = fs.readFileSync(path.join(S, '..', 'examples', 'demo-report.md'), 'utf8');
  md += '\n\n## Search fixtures\n\nGiá vé đã được cập nhật cho sự kiện ở Hà Nội.\n\nThe team is running the database migration tonight.\n\nThe new pricing page ships on Friday.\n\n### Animals\n\n- A list item about the zebra crossing\n  - A nested item about the quokka enclosure\n';
  // "smart search" fixtures: both words together, near, far apart (and as "sent"), and one word only
  md += '\n## Picture notes\n\nPhoto upload is the new button.\n\nYou can upload a sharp photo from the phone.\n\nA photo was added on Monday. ' + 'Filler words go here. '.repeat(14) + 'We uploaded it for the team.\n\nThe photo is sharp.\n\nUploading works again after the fix.\n';
  md += '\n```decision\n{"question":"Ship the mobile build this week?","options":["Ship it","Hold"],"recommended":"Hold","why":"Two crashes are still open."}\n```\n';
  md += '\n```decision\n{"question":"Keep the old billing screen?","options":["Keep","Remove"],"recommended":"Remove","why":"Nobody opened it in a month."}\n```\n';
  let words = 0, sec = 0;
  while (words < 30500) { md += `\n\n## Appendix ${++sec}\n`; for (let p = 0; p < 10; p++) { const ws = []; for (let k = 0; k < 90; k++) ws.push(vocab[Math.floor(Math.pow(rnd(), 2) * vocab.length)]); words += 90; md += '\n' + ws.join(' ') + '.\n'; } }
  md += '\n\n## Last words\n\nThe very last paragraph mentions a lighthouse keeper.\n';
  return md;
}

function store() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rsrch-'));
  // scratch store only; deliveries (none are made here) could reach a fake session name only
  const env = { ...process.env, REPORT_HUB_DIR: dir, REPORT_TZ: 'UTC', REPORT_NO_AUTOSTART: '1', REPORT_TEAM_SYNC: 'off', REPORT_TEAM_GH: 'off', REPORT_TEAM_AGENTS: 'off', REPORT_DELIVER_ALLOW: 'fake-search-lane' };
  const md = path.join(dir, 'big.md'); fs.writeFileSync(md, bigReport());
  const id = execFileSync('node', [path.join(S, 'hub.mjs'), 'add', md], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).match(/^added (\S+)/m)[1];
  return { dir, env, id };
}

async function run(label, viewport, scheme) {
  const L = label, phone = viewport.width < 900;
  const st = store();
  const { applyToFile: addComment } = await import(path.join(S, 'comments-store.mjs'));
  const { applyToFile: addHl } = await import(path.join(S, 'highlights-store.mjs'));
  const rdir = path.join(st.dir, 'reports', st.id);
  addComment(path.join(rdir, 'comments.json'), { op: 'add', anchor: { quote: 'Numbers look good so far.' }, text: 'Can finance confirm the budget for this?', author: 'you' });
  addHl(path.join(rdir, 'highlights.json'), { op: 'add', anchor: { quote: 'Fix the two flaky tests' }, color: 'green' });
  addHl(path.join(rdir, 'highlights.json'), { op: 'add', anchor: { quote: 'The team is running the database migration tonight.' }, color: 'yellow' });
  addHl(path.join(rdir, 'highlights.json'), { op: 'add', anchor: { quote: 'A list item about the zebra crossing' }, color: 'blue' });
  const h = await startHub(S, st.env);
  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext({ viewport, colorScheme: scheme, hasTouch: phone, isMobile: phone });
    const page = await ctx.newPage(); page.setDefaultTimeout(10000);
    const errs = []; page.on('pageerror', (e) => errs.push(e.message));
    page.on('dialog', (d) => { errs.push(`browser dialog: ${d.message()}`); d.dismiss().catch(() => {}); });
    const shot = (name, pg = page) => pg.screenshot({ path: path.join(SHOTS, `${L}-${name}.png`) });
    const press = (loc) => (phone ? loc.tap() : loc.click()); // a real tap on the touch run, a real click otherwise

    // ================= the report page itself =================
    await page.goto(`${h.base}r/${st.id}/`); await page.waitForSelector('.dopt'); await page.waitForFunction(() => document.querySelectorAll('mark.hlt').length >= 3); await page.waitForSelector('mark.cm');
    const words = await page.evaluate(() => (document.querySelector('#doc').textContent.match(/[\p{L}\p{N}]+/gu) || []).length);
    check(`${L}: the test report is long (30,000+ words)`, words >= 30000, `${words} words`);

    // helpers that read the page
    const rows = () => page.evaluate(() => [...document.querySelectorAll('#srres .sr-r')].map((r) => ({ text: r.querySelector('.sr-s').textContent, marks: [...r.querySelectorAll('.sr-s mark')].map((m) => m.textContent), kind: r.querySelector('.sr-k').textContent, on: r.classList.contains('sr-on') })));
    const secs = () => page.evaluate(() => [...document.querySelectorAll('#srres .sr-sec')].map((s) => s.textContent));
    const isOpen = () => page.evaluate(() => { const b = document.querySelector('#srbar'); return !!b && !b.hidden && b.getBoundingClientRect().height > 0; });
    const focused = () => page.evaluate(() => document.activeElement && document.activeElement.id === 'srq');
    const reportShown = () => page.evaluate(() => { const t = document.querySelector('#doc .hero'); return !!t && t.getBoundingClientRect().height > 0; });
    const listRows = () => page.evaluate(() => [...document.querySelectorAll('#hlview .hrow')].filter((r) => r.getBoundingClientRect().height > 0).map((r) => r.querySelector('.hbody').textContent));
    const count = async () => (await page.textContent('#srbar .sr-n')).trim();
    let slowest = 0;
    // type like a person: one key at a time, reading how long each search took
    const type = async (q) => { await page.locator('#srq').fill(''); for (const ch of q) { await page.keyboard.type(ch); slowest = Math.max(slowest, await page.evaluate(() => window.__searchMs || 0)); } await sleep(60); };
    const inView = (sel) => page.waitForFunction((s) => { const e = document.querySelector(s); if (!e) return false; const r = e.getBoundingClientRect(); return r.height > 0 && r.top >= 0 && r.bottom <= innerHeight + 1; }, sel, { timeout: 4000 }).then(() => true).catch(() => false);
    const reopen = async () => { if (!(await isOpen())) await press(page.locator('#searchBtn')); await page.waitForSelector('#srbar:not([hidden])'); };

    // ---- the button: its own icon just LEFT of the switch (Report · Decisions · Highlights); the pair sits over the report column ----
    await sleep(250);
    const mid = () => page.evaluate(() => { const b = document.querySelector('#searchBtn'), seg = document.querySelector('#vseg'), r = b.getBoundingClientRect(), s = seg.getBoundingClientRect(), d = document.querySelector('#doc').getBoundingClientRect(), hd = document.querySelector('header.top'), tr = [...document.querySelectorAll('header.top .tr > *')].filter((x) => x.getBoundingClientRect().width > 0)[0];
      return { outside: b.parentNode !== seg && b.nextElementSibling === seg, order: [...seg.children].map((x) => x.id).join(','), text: b.textContent.trim(), tip: b.title, gap: Math.round(s.left - r.right), beforeRight: !tr || s.right <= tr.getBoundingClientRect().left + 1, fits: hd.scrollWidth <= hd.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth + 1, h: Math.round(r.height), w: Math.round(r.width), off: Math.round(s.left + s.width / 2 - (d.left + d.width / 2)), win: Math.round(s.left + s.width / 2 - innerWidth / 2) }; });
    let place = await mid();
    check(`${L}: Search is an icon-only button just left of the switch; the switch is Report · Decisions · Highlights; tooltip "Search (/)"; the bar fits`, place.outside && place.order === 'repBtn,needBtn,hlBtn' && place.text === '' && place.tip === 'Search (/)' && place.gap >= 0 && place.gap <= 16 && place.beforeRight && place.fits && place.h >= 30 && place.w >= 30, JSON.stringify(place));
    if (!phone) {
      check(`${L}: the switch is centred over the report column (not the window)`, Math.abs(place.off) <= 2, JSON.stringify(place));
      await page.setViewportSize({ width: viewport.width - 260, height: viewport.height }); await sleep(350);
      const narrower = await mid();
      check(`${L}: it follows the report column when the window gets narrower`, Math.abs(narrower.off) <= 2 && narrower.fits, JSON.stringify(narrower));
      await page.setViewportSize(viewport); await sleep(350);
    } else check(`${L}: phone: one column, the pair stays where the bar puts it and fits`, place.fits && place.beforeRight, JSON.stringify(place));
    check(`${L}: there is no floating search panel`, await page.evaluate(() => !document.querySelector('#srch')));
    await press(page.locator('#searchBtn')); await page.waitForSelector('#srbar:not([hidden])');
    const inline = await page.evaluate(() => { const b = document.querySelector('#srbar'), d = document.querySelector('#doc'), r = b.getBoundingClientRect(), dr = d.getBoundingClientRect(); return { first: d.firstElementChild === b, inside: r.left >= dr.left - 12 && r.right <= dr.right + 12, onScreen: r.top >= 0 && r.bottom <= innerHeight, pressed: document.querySelector('#searchBtn').getAttribute('aria-pressed') }; });
    check(`${L}: the box opens inline at the top of the content (not over it), cursor in the box, button shown as on`, inline.first && inline.inside && inline.onScreen && inline.pressed === 'true' && await focused(), JSON.stringify(inline));
    await shot('1-open');
    // opened by key from the middle of the report: nothing moves (a test click on the sticky bar would scroll the page itself)
    await page.keyboard.press('Escape'); await page.evaluate(() => { scrollTo(0, 1200); if (document.activeElement) document.activeElement.blur(); }); await sleep(150);
    await page.keyboard.press('/'); await page.waitForSelector('#srbar:not([hidden])'); await sleep(100);
    const midway = await page.evaluate(() => { const r = document.querySelector('#srbar').getBoundingClientRect(); return { y: Math.round(scrollY), barTop: Math.round(r.top), seen: r.top >= 0 && r.bottom <= innerHeight }; });
    check(`${L}: opened mid-report: the page does not move, the box sticks to the top of the content, the report is still there`, await reportShown() && midway.y >= 1190 && midway.y <= 1360 && midway.seen && await focused(), JSON.stringify(midway)); // the page grows by the height of the box, so the text under the reader's eyes stays put

    // ---- typing filters the content in place: snippets grouped by section ----
    await type('canary');
    let r = await rows(), sc = await secs();
    check(`${L}: typing replaces the report with matching snippets, the match marked`, !(await reportShown()) && r.length >= 3 && r.every((x) => x.marks.length && x.marks.every((m) => /canary/i.test(m))), `${r.length} rows`);
    check(`${L}: results are grouped by section, in report order`, sc.join(' | ') === 'Top of report | Where we are | What needs you', sc.join(' | '));
    check(`${L}: the result count is shown`, /^\d+ results?$/.test(await count()), await count());
    check(`${L}: the results start at the top, under the box`, await page.evaluate(() => scrollY === 0 && document.querySelector('#srres').getBoundingClientRect().top < innerHeight));
    if (phone) check(`${L}: touch: every result shows its Jump button`, await page.evaluate(() => [...document.querySelectorAll('#srres .sr-j')].every((b) => getComputedStyle(b).opacity === '1')));
    else {
      const before = await page.evaluate(() => getComputedStyle(document.querySelectorAll('#srres .sr-j')[1]).opacity);
      await page.locator('#srres .sr-r').nth(1).hover(); await sleep(300);
      const after = await page.evaluate(() => getComputedStyle(document.querySelectorAll('#srres .sr-j')[1]).opacity);
      check(`${L}: Jump shows when the pointer is on a result`, before === '0' && after === '1', `${before} -> ${after}`);
    }
    const chipsFit = await page.evaluate(() => { const bar = document.querySelector('#srbar').getBoundingClientRect(), box = document.querySelector('#srbar .sr-chips'); const cs = [...document.querySelectorAll('#srbar .chip')].map((c) => c.getBoundingClientRect()); return { n: cs.length, inside: cs.every((r) => r.width > 0 && r.left >= bar.left - 0.5 && r.right <= bar.right + 0.5 && r.right <= innerWidth), noScroll: box.scrollWidth <= box.clientWidth + 1 }; });
    check(`${L}: all six chips are fully in view under the box (the row wraps, nothing is cut off)`, chipsFit.n === 6 && chipsFit.inside && chipsFit.noScroll, JSON.stringify(chipsFit));
    await shot('2-results');
    await page.locator('#srq').fill(''); await sleep(120);
    check(`${L}: clearing the box brings the full report back, at the place you were`, await reportShown() && await isOpen() && await page.evaluate((y) => Math.abs(scrollY - y) < 40 && !document.querySelector('#srres .sr-r'), midway.y), `scrollY=${await page.evaluate(() => Math.round(scrollY))} was ${midway.y}`);

    // ---- close matches ----
    await type('paymnet'); r = await rows();
    check(`${L}: a typo still finds the word (paymnet -> Payment)`, r.length > 0 && r.some((x) => x.marks.some((m) => /^payment$/i.test(m))), r.slice(0, 2).map((x) => x.text).join(' | '));
    await type('ha noi'); r = await rows();
    check(`${L}: accents are ignored (ha noi -> Hà Nội)`, r.some((x) => x.marks.includes('Hà') && x.marks.includes('Nội')), r[0] && r[0].text);
    await type('ship'); r = await rows();
    check(`${L}: word forms meet (ship -> ships)`, r.some((x) => x.marks.includes('ships')), r.slice(0, 3).map((x) => x.marks.join(',')).join(' | '));
    await type('migration running'); r = await rows();
    check(`${L}: many words: a block with both words is found, both marked`, r.some((x) => /running the database migration/.test(x.text) && x.marks.length === 2), r[0] && r[0].text);
    await shot('3-many-words');

    // ---- smart search: as many of the typed words as possible ----
    const smart = () => page.evaluate(() => ({ tiers: [...document.querySelectorAll('#srres .sr-tier')].map((t) => t.textContent), rows: [...document.querySelectorAll('#srres .sr-r')].map((r) => ({ text: r.querySelector('.sr-s').textContent, marks: [...r.querySelectorAll('.sr-s mark')].map((m) => m.textContent.toLowerCase()), w: (r.querySelector('.sr-w') || {}).textContent || '', full: !!r.querySelector('.sr-w.full'), sec: (r.querySelector('.sr-h') || {}).textContent || '' })) }));
    await type('photo upload'); let sm = await smart();
    const twos = sm.rows.filter((x) => x.w === '2/2 words'), ones = sm.rows.filter((x) => x.w === '1/2 words');
    check(`${L}: two words typed: every block with EITHER word is listed (5 here), not just one`, sm.rows.length === 5 && twos.length === 3 && ones.length === 2, `${sm.rows.length} rows: ${sm.rows.map((x) => x.w).join(', ')}`);
    check(`${L}: each result says how many of the words it holds ("2/2 words", "1/2 words"); full ones are marked`, sm.rows.every((x) => /^[12]\/2 words$/.test(x.w)) && twos.every((x) => x.full) && ones.every((x) => !x.full));
    check(`${L}: order: most words first; among those the exact phrase, then words close together, then far apart`, sm.rows.slice(0, 3).every((x) => x.w === '2/2 words') && /^Photo upload is the new button/.test(sm.rows[0].text) && /upload a sharp photo/.test(sm.rows[1].text) && /A photo was added/.test(sm.rows[2].text), sm.rows.slice(0, 3).map((x) => x.text.slice(0, 40)).join(' | '));
    check(`${L}: the list is grouped "All 2 words · 3" then "1 of 2 words · 2"`, sm.tiers.join(' | ') === 'All 2 words · 3 | 1 of 2 words · 2', sm.tiers.join(' | '));
    check(`${L}: every matched word is marked, also when the two sit far apart in a long block (two stretches joined by …)`, sm.rows[2].marks.includes('photo') && sm.rows[2].marks.includes('uploaded') && / … /.test(sm.rows[2].text) && twos.every((x) => x.marks.length >= 2) && sm.rows.every((x) => x.marks.length >= 1), JSON.stringify(sm.rows[2]));
    check(`${L}: word forms count as the word (upload -> uploaded, Uploading)`, ones.some((x) => x.marks.includes('uploading')) && sm.rows.every((x) => x.sec.includes('Picture notes')), ones.map((x) => x.marks.join(',')).join(' | '));
    await shot('3b-smart-words');
    await type('phoot uplaod'); sm = await smart();
    check(`${L}: one typo per word still finds them (phoot uplaod)`, sm.rows.length === 5 && sm.rows.filter((x) => x.w === '2/2 words').length === 3, `${sm.rows.length}: ${sm.rows.map((x) => x.w).join(', ')}`);
    await type('photo upload zebra'); sm = await smart();
    check(`${L}: three words: 2 of 3 comes before 1 of 3`, sm.tiers[0] === '2 of 3 words · 3' && sm.rows.slice(0, 3).every((x) => x.w === '2/3 words') && sm.rows.slice(3).every((x) => x.w === '1/3 words') && sm.rows.some((x) => x.marks.includes('zebra')), sm.tiers.join(' | '));
    await type('photo'); sm = await smart();
    check(`${L}: one word: no "n/n words" label, grouped by section as before`, sm.rows.length === 4 && sm.rows.every((x) => !x.w) && sm.tiers.length === 0 && (await secs()).join() === 'Picture notes', `${sm.rows.length} ${(await secs()).join()}`);

    // ---- keys: down, down, up, Enter ----
    await type('canary'); r = await rows();
    check(`${L}: nothing is selected until an arrow key`, r.every((x) => !x.on));
    await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowUp');
    r = await rows(); const sel = r.findIndex((x) => x.on);
    check(`${L}: ↓ ↓ ↑ selects the first result`, sel === 0 && r.filter((x) => x.on).length === 1, `selected ${sel}`);
    check(`${L}: the cursor stays in the box while moving`, await focused());
    await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter');
    const flashed = await page.waitForSelector('.sr-flash', { timeout: 3000 }).then(() => true).catch(() => false);
    check(`${L}: Enter jumps to the result in the report and flashes the spot`, flashed && await inView('p.sr-flash') && await reportShown());
    check(`${L}: after a jump the search box is closed and the report is back`, !(await isOpen()) && await page.evaluate(() => document.querySelector('#searchBtn').getAttribute('aria-pressed') === 'false'));
    const marked = await page.evaluate(() => !!(window.CSS && CSS.highlights && CSS.highlights.has('sr-hit') && CSS.highlights.get('sr-hit').size > 0));
    check(`${L}: the matched words are marked in the report itself`, marked);
    await sleep(300); await shot('4-jump');
    await sleep(1800);
    check(`${L}: the flash ends by itself`, (await page.locator('.sr-flash').count()) === 0);
    await reopen(); r = await rows();
    check(`${L}: opening search again brings back your words and results`, (await page.inputValue('#srq')) === 'canary' && r.length >= 3 && await focused());

    // ---- chip row under the box: Tables, and a result inside a folded block ----
    await type('payment');
    await press(page.locator('#srbar .chip[data-k="table"]')); r = await rows();
    check(`${L}: Tables chip shows table rows only`, r.length > 0 && r.every((x) => x.kind === 'Table'), r.map((x) => x.kind).join(','));
    check(`${L}: the chosen chip is marked`, await page.evaluate(() => document.querySelector('#srbar .chip[data-k="table"]').getAttribute('aria-pressed') === 'true' && document.querySelectorAll('#srbar .chip.on').length === 1));
    const folded = await page.evaluate(() => [...document.querySelectorAll('#doc details')].some((d) => !d.open && /Payment/.test(d.textContent)));
    await press(page.locator('#srres .sr-r', { hasText: '900' }).first().locator('.sr-j'));
    const opened = await page.waitForFunction(() => { const t = document.querySelector('tr.sr-flash'); return t && t.closest('details') && t.closest('details').open; }, null, { timeout: 3000 }).then(() => true).catch(() => false);
    check(`${L}: Jump on a result inside a folded block opens the block and goes to the row`, folded && opened && await inView('tr.sr-flash'), `folded before: ${folded}`);
    await sleep(300); await shot('5-table-in-folded');

    // ---- Decisions chip ----
    await reopen(); await type('roll out everyone');
    await press(page.locator('#srbar .chip[data-k="decision"]')); r = await rows();
    check(`${L}: Decisions chip finds the decision card`, r.length === 1 && r[0].kind === 'Decision' && /Roll out to everyone now\?/.test(r[0].text), r.map((x) => x.text).join(' | '));
    await press(page.locator('#srres .sr-r').first());
    check(`${L}: clicking it jumps to the decision card`, await inView('figure.decision.sr-flash'));

    // ---- Comments chip (the text of a comment, not of the report) ----
    await reopen(); await type('budgte');
    await press(page.locator('#srbar .chip[data-k="comment"]')); r = await rows();
    check(`${L}: Comments chip finds a comment by its own words, typo and all, under its section`, r.length === 1 && r[0].kind === 'Comment' && r[0].marks.includes('budget') && (await secs()).join() === 'Where we are', JSON.stringify(r[0] || null));
    await shot('6-comment-result');
    await press(page.locator('#srres .sr-r').first()); await sleep(900);
    const cm = await page.evaluate(() => { const c = [...document.querySelectorAll('#threads .th')].find((x) => /budget/.test(x.textContent)); if (!c) return false; const b = c.getBoundingClientRect(); return b.height > 0 && b.bottom > 0 && b.top < innerHeight; });
    check(`${L}: clicking it shows that comment thread`, cm);
    await shot('7-comment-jump');
    if (phone) { const cl = page.locator('#closeSheet'); if (await cl.isVisible().catch(() => false)) await cl.tap(); await sleep(300); }

    // ---- Highlights chip ----
    await reopen(); await type('flaky');
    await press(page.locator('#srbar .chip[data-k="highlight"]')); r = await rows();
    check(`${L}: Highlights chip finds the highlighted text`, r.length === 1 && r[0].kind === 'Highlight' && /Fix the two flaky tests/.test(r[0].text), JSON.stringify(r[0] || null));
    await press(page.locator('#srres .sr-r').first());
    check(`${L}: clicking it jumps to the highlight`, await inView('mark.hlt.sr-flash'));

    // ---- the outline while searching: a match count per section; a click limits the search to that section ----
    const olink = (name) => page.locator('#outline a[data-id]', { hasText: name }).first();
    const pick = async (name) => { if (phone) { await page.locator('#outlineBtn').tap(); await sleep(250); } await press(olink(name)); await sleep(150); };
    const ocount = (name) => page.evaluate((nm) => { const a = [...document.querySelectorAll('#outline a[data-id]')].find((x) => x.textContent.includes(nm)); const b = a && a.querySelector('.sr-oc'); return b ? b.textContent : (a && a.classList.contains('sr-zero') ? '0' : null); }, name); // a section with no match shows no number: it fades
    const scope = () => page.evaluate(() => { const c = document.querySelector('#srscope'); return c && !c.hidden ? c.textContent : ''; });
    check(`${L}: there is no "All sections" dropdown any more`, await page.evaluate(() => !document.querySelector('#srbar select')));
    check(`${L}: no counts in the outline while not searching`, await page.evaluate(() => !document.querySelector('#outline .sr-oc, #outline .sr-zero, #outline .sr-in')));
    await reopen(); await press(page.locator('#srbar .chip[data-k="all"]')); await type('canary');
    const before = (await rows()).length;
    check(`${L}: while searching, the outline shows each section's match count`, (await ocount('Where we are')) === '1' && (await ocount('What needs you')) === '1' && (await ocount('Appendix 3')) === '0', `${await ocount('Where we are')} ${await ocount('What needs you')} ${await ocount('Appendix 3')}`);
    await pick('What needs you'); r = await rows();
    check(`${L}: a click on a section in the outline limits the results to it (the page does not jump there)`, r.length === 1 && r.length < before && (await secs()).join() === 'What needs you' && await isOpen() && !(await reportShown()), `${before} -> ${r.length}: ${(await secs()).join(' | ')}`);
    check(`${L}: the box shows "Searching in: What needs you ✕" and the outline marks the section`, /^Searching in: What needs you\s*✕$/.test(await scope()) && await page.evaluate(() => { const a = document.querySelector('#outline a.sr-in'); return !!a && a.textContent.includes('What needs you'); }), await scope());
    await shot('8-outline-scope');
    await pick('What needs you');
    check(`${L}: clicking the same section again widens back to the whole report`, (await rows()).length === before && (await scope()) === '');
    await pick('Where we are'); await press(page.locator('#srscope'));
    check(`${L}: the ✕ chip widens back too`, (await rows()).length === before && (await scope()) === '' && await focused());
    await type('zebra');
    check(`${L}: a subsection is counted in its own row and in its parent's`, (await ocount('Animals')) === '1' && (await ocount('Search fixtures')) === '1' && (await ocount('What needs you')) === '0');
    await pick('Search fixtures'); r = await rows();
    check(`${L}: limiting to a section includes its subsections`, r.length === 1 && /zebra crossing/.test(r[0].text) && /Searching in: Search fixtures/.test(await scope()), r.map((x) => x.text).join(' | '));
    await pick('What needs you');

    // ---- nothing found, and the way out ----
    await type('lighthouse'); r = await rows();
    const none = await page.textContent('#srres .sr-empty').catch(() => '');
    check(`${L}: no match in this section says so and offers to search everything`, r.length === 0 && /No matches here/.test(none) && /Search everything/.test(none), none);
    await press(page.locator('#srres .sr-empty .btn')); r = await rows();
    check(`${L}: "Search everything" clears the filters and shows the match`, r.length === 1 && /lighthouse keeper/.test(r[0].text) && (await secs()).join() === 'Last words' && (await scope()) === '');
    await type('zzzzqq');
    check(`${L}: a word that is nowhere says so plainly`, /No matches for “zzzzqq”/.test(await page.textContent('#srres .sr-empty')));
    await shot('9-no-results');

    // ---- the last result of a 30,000-word report ----
    await type('lighthouse keeper'); await page.keyboard.press('Enter');
    check(`${L}: jumps all the way to the end of a long report`, await inView('.sr-flash') && await page.evaluate(() => scrollY > document.documentElement.scrollHeight * 0.8));

    // ---- Esc: everything back, where you were ----
    await page.evaluate(() => { scrollTo(0, 900); if (document.activeElement) document.activeElement.blur(); }); await sleep(150);
    await page.keyboard.press('/'); await page.waitForSelector('#srbar:not([hidden])'); await type('canary');
    await page.keyboard.press('Escape');
    check(`${L}: Esc takes the counts out of the outline`, await page.evaluate(() => !document.querySelector('#outline .sr-oc, #outline .sr-zero, #outline .sr-in')));
    check(`${L}: Esc closes search and brings the full report back, at the place you were`, !(await isOpen()) && await reportShown() && await page.evaluate(() => Math.abs(scrollY - 900) < 80), `scrollY=${await page.evaluate(() => Math.round(scrollY))}`);

    // ================= Decisions list: its rows filter =================
    await page.evaluate(() => scrollTo(0, 0));
    await press(page.locator('#needBtn')); await page.waitForSelector('#hlview .hrow');
    const allDec = await listRows();
    await press(page.locator('#searchBtn')); await page.waitForSelector('#srbar:not([hidden])');
    const lv = await page.evaluate(() => { const b = document.querySelector('#srbar'), hv = document.querySelector('#hlview'); return { above: b.getBoundingClientRect().bottom <= hv.getBoundingClientRect().top + 1, chips: document.querySelector('#srbar .sr-f').getBoundingClientRect().height, ph: document.querySelector('#srq').placeholder, list: document.documentElement.classList.contains('hlv') }; });
    check(`${L}: Decisions list: the box opens inline above the list (the list stays)`, allDec.length === 3 && lv.list && lv.above && lv.chips === 0 && /Filter this list/.test(lv.ph) && await focused(), JSON.stringify(lv));
    await type('mobile biuld'); let lr = await listRows(); // (not "bild": that is one letter from "build" AND from "bill…ing", so two rows would match, rightly)
    check(`${L}: Decisions list: rows filter to the matching one as you type (typo too)`, lr.length === 1 && /Ship the mobile build this week\?/.test(lr[0]) && (await count()) === '1 of 3', `${lr.length}: ${lr.join(' | ')} (${await count()})`);
    await shot('10-decisions-filtered');
    await type('zzzzqq');
    check(`${L}: Decisions list: no row matches: says so`, (await listRows()).length === 0 && /No rows match/.test(await page.textContent('#hlview .sr-none')));
    await page.locator('#srq').fill(''); await sleep(120);
    check(`${L}: Decisions list: clearing the box brings every row back`, (await listRows()).length === 3 && await isOpen() && !(await page.locator('#hlview .sr-none').count()));

    // ================= Highlights list: same box, its rows filter =================
    await type('zebra');
    check(`${L}: Decisions list: a word of a highlight matches no decision`, (await listRows()).length === 0);
    await press(page.locator('#hlBtn')); await sleep(250); lr = await listRows();
    check(`${L}: switching to Highlights with the box open filters that list the same way`, await isOpen() && lr.length === 1 && /zebra crossing/.test(lr[0]) && (await count()) === '1 of 3', `${lr.length}: ${lr.join(' | ')} (${await count()})`);
    await shot('11-highlights-filtered');
    await page.keyboard.press('Escape'); await sleep(120);
    check(`${L}: Esc closes search; the Highlights list is whole again`, !(await isOpen()) && (await listRows()).length === 3 && await page.evaluate(() => document.documentElement.classList.contains('hlv')), `open=${await isOpen()} rows=${(await listRows()).length} list=${await page.evaluate(() => document.documentElement.className)}`);
    await reopen(); await type('migartion'); lr = await listRows();
    check(`${L}: Highlights list: typo still finds the row`, lr.length === 1 && /database migration/.test(lr[0]), lr.join(' | '));
    await page.locator('#srq').focus(); await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter');
    check(`${L}: Highlights list: Enter on the row jumps to the highlight in the report; search closes`, await inView('mark.hlt.flash') && await page.evaluate(() => /database migration/.test(document.querySelector('mark.hlt.flash').textContent)) && await reportShown() && !(await isOpen()) && await page.evaluate(() => !document.documentElement.classList.contains('hlv')));

    // ---- keyboard ways in ----
    await page.evaluate(() => document.activeElement && document.activeElement.blur());
    await page.keyboard.press('/');
    check(`${L}: "/" opens the box with the cursor in it`, await isOpen() && await focused());
    await page.keyboard.type('a/b');
    check(`${L}: "/" typed in the box is just a character`, (await page.inputValue('#srq')).endsWith('a/b'));
    await page.keyboard.press('Escape'); await page.keyboard.press('Control+f');
    check(`${L}: Ctrl+F opens the box too`, await isOpen() && await focused());
    if (!phone) { // typing in a comment box: Ctrl+F is the browser's own find, never the report search
      await page.keyboard.press('Escape');
      await page.evaluate(() => scrollTo(0, 0)); await sleep(200);
      await page.locator('#threads .th').first().click();
      const box = page.locator('#threads .th textarea:visible, #threads .th [contenteditable="true"]:visible, #threads .th input[type="text"]:visible').first();
      await box.click(); await page.keyboard.type('find me');
      const typing = await page.evaluate(() => { const a = document.activeElement; return !!a && (/TEXTAREA|INPUT/.test(a.tagName) || a.isContentEditable) && !!a.closest('#threads'); });
      const prevented = await page.evaluate(() => new Promise((ok) => { const a = document.activeElement; const ev = new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true, cancelable: true }); a.dispatchEvent(ev); ok(ev.defaultPrevented); }));
      await page.keyboard.press('Control+f');
      check(`${L}: Ctrl+F while typing a comment reply keeps the browser's own find (search stays closed)`, typing && !prevented && !(await isOpen()), `typing=${typing} prevented=${prevented}`);
      await page.keyboard.press('Control+a'); await page.keyboard.press('Backspace');
      await page.evaluate(() => document.activeElement && document.activeElement.blur());
      await page.keyboard.press('Control+f');
      check(`${L}: Ctrl+F opens search again once the cursor leaves the box`, await isOpen());
    }
    await press(page.locator('#srbar .sr-x'));
    check(`${L}: the Close button closes the box`, !(await isOpen()));
    await press(page.locator('#searchBtn')); await press(page.locator('#searchBtn'));
    check(`${L}: the Search button opens, then closes`, !(await isOpen()));

    check(`${L}: every keystroke searched in under 50 ms on the 30,000-word report`, slowest > 0 && slowest < 50, `slowest ${slowest.toFixed(1)} ms`);
    check(`${L}: no sideways scroll`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));

    // ================= inside the hub: the hub bar owns the switch =================
    const hub = await ctx.newPage(); hub.setDefaultTimeout(10000); hub.on('pageerror', (e) => errs.push('hub: ' + e.message));
    await hub.goto(h.base); await hub.waitForSelector('iframe.rf:not([hidden])');
    const fr = hub.frameLocator('iframe.rf:not([hidden])'); await fr.locator('.dopt').first().waitFor(); await hub.waitForSelector('#hubViews:not([hidden])');
    await sleep(400);
    const hmid = () => hub.evaluate(() => { const b = document.querySelector('#searchBtn'), seg = document.querySelector('#hubViews'), r = b.getBoundingClientRect(), s = seg.getBoundingClientRect(), f = document.querySelector('iframe.rf:not([hidden])'), fr0 = f.getBoundingClientRect(), d = f.contentDocument.querySelector('#doc').getBoundingClientRect();
      const sibs = [...document.querySelectorAll('#bar > *')].filter((x) => x !== b && x !== seg && !x.classList.contains('sp') && x.getBoundingClientRect().width > 0).map((x) => x.getBoundingClientRect());
      return { outside: b.parentNode !== seg && b.nextElementSibling === seg, order: [...seg.children].map((x) => x.id).join(','), text: b.textContent.trim(), tip: b.title, shown: r.width >= 28, gap: Math.round(s.left - r.right), clear: sibs.every((x) => x.right <= r.left + 1 || x.left >= s.right - 1), fits: r.left >= 0 && s.right <= innerWidth + 1 && document.documentElement.scrollWidth <= innerWidth + 1 && document.querySelector('#bar').scrollWidth <= innerWidth + 1, off: Math.round(s.left + s.width / 2 - (fr0.left + d.left + d.width / 2)), win: Math.round(s.left + s.width / 2 - innerWidth / 2) }; });
    let hplace = await hmid();
    check(`${L}: hub: Search is an icon-only button just left of the switch (Report · Decisions · Highlights), nothing overlaps, the bar fits`, hplace.outside && hplace.order === 'hubRep,hubDec,hubHl' && hplace.text === '' && hplace.tip === 'Search (/)' && hplace.shown && hplace.gap >= 0 && hplace.gap <= 16 && hplace.clear && hplace.fits, JSON.stringify(hplace));
    if (!phone) {
      check(`${L}: hub: the switch is centred over the report column (not the window)`, Math.abs(hplace.off) <= 2, JSON.stringify(hplace));
      await hub.keyboard.press('Control+\\'); await sleep(700); // the sidebar auto-hides: the report column moves
      const h2 = await hmid();
      check(`${L}: hub: it follows the report column when the sidebar hides`, Math.abs(h2.off) <= 2 && h2.clear && h2.fits && h2.win !== hplace.win, JSON.stringify(h2));
      await hub.keyboard.press('Control+\\'); await sleep(700);
      const h3 = await hmid();
      check(`${L}: hub: and back again when the sidebar returns`, Math.abs(h3.off) <= 2 && h3.clear, JSON.stringify(h3));
    }
    await (phone ? hub.locator('#searchBtn').tap() : hub.locator('#searchBtn').click());
    await fr.locator('#srbar:not([hidden])').waitFor();
    const hfocus = await hub.evaluate(() => { const f = document.querySelector('iframe.rf:not([hidden])'); return document.activeElement === f && f.contentDocument.activeElement.id === 'srq' && document.querySelector('#searchBtn').classList.contains('on'); });
    check(`${L}: hub: the button opens the report's inline box with the cursor in it, and shows as on`, hfocus);
    await hub.keyboard.type('pricng');
    const hr = await fr.locator('#srres .sr-r .sr-s mark').first().textContent().catch(() => '');
    check(`${L}: hub: typing right away filters the report`, hr === 'pricing', hr);
    await shot('12-hub', hub);
    await hub.keyboard.press('Enter');
    const hj = await fr.locator('.sr-flash').first().waitFor({ timeout: 3000 }).then(() => true).catch(() => false);
    check(`${L}: hub: Enter jumps inside the report; the button is off again`, hj && await hub.evaluate(() => !document.querySelector('#searchBtn').classList.contains('on')));
    await (phone ? hub.locator('#hubDec').tap() : hub.locator('#hubDec').click()); await fr.locator('#hlview .hrow').first().waitFor();
    await (phone ? hub.locator('#searchBtn').tap() : hub.locator('#searchBtn').click()); await fr.locator('#srbar:not([hidden])').waitFor();
    await fr.locator('#srq').fill(''); await hub.keyboard.type('billing'); await sleep(150);
    const hrows = await fr.locator('#hlview .hrow:not(.sr-hide)').count();
    check(`${L}: hub: in the Decisions list the same button filters its rows`, hrows === 1 && /billing/.test(await fr.locator('#hlview .hrow:not(.sr-hide) .hbody').first().textContent()), `${hrows} rows`);
    await hub.keyboard.press('Escape');
    if (!phone) {
      await (await hub.locator('#hubDec')).click(); // back to the report
      await fr.locator('main#doc h1').first().click(); await hub.keyboard.press('/');
      check(`${L}: hub: "/" with the report in use opens the report's search`, await fr.locator('#srbar:not([hidden])').isVisible() && await hub.evaluate(() => document.activeElement.id !== 'q'));
      await hub.keyboard.press('Escape');
      await hub.locator('#title').click(); await hub.keyboard.press('Control+f');
      check(`${L}: hub: Ctrl+F from the hub bar opens the report's search`, await fr.locator('#srbar:not([hidden])').isVisible());
      await hub.keyboard.press('Escape');
      await hub.locator('#title').click(); await hub.keyboard.press('/');
      check(`${L}: hub: "/" from the hub itself still goes to "Search reports"`, await hub.evaluate(() => document.activeElement.id === 'q'));
    }
    if (!phone) { // the hub's own "Search reports" box runs the same matcher
      await hub.locator('#q').click(); await hub.locator('#q').fill(''); await hub.keyboard.type('pricng migartion zzzzqq');
      await hub.waitForSelector('#results:not([hidden]) .res');
      await hub.waitForFunction(() => { const w = document.querySelector('#results .res .rw'); return w && /\/3 words/.test(w.textContent); }, null, { timeout: 4000 }).catch(() => {});
      const hs = await hub.evaluate(() => { const r = document.querySelector('#results .res'); return { n: document.querySelectorAll('#results .res').length, w: (r.querySelector('.rw') || {}).textContent || '', marks: [...r.querySelectorAll('span mark')].map((m) => m.textContent.toLowerCase()), title: r.querySelector('b').textContent }; });
      check(`${L}: hub "Search reports": typos and any-word matching, "2/3 words" on the result, both found words marked`, hs.n === 1 && hs.w === '2/3 words' && hs.marks.includes('pricing') && hs.marks.includes('migration'), JSON.stringify(hs));
      await shot('13-hub-search-reports', hub);
      await hub.locator('#q').fill(''); await hub.keyboard.type('zzzzqq');
      const none = await hub.waitForFunction(() => { const e = document.querySelector('#results .empty'); return e && /No match/.test(e.textContent); }, null, { timeout: 4000 }).then(() => true).catch(() => false);
      check(`${L}: hub "Search reports": a word that is nowhere says "No match."`, none);
      await hub.keyboard.press('Escape');
    }
    check(`${L}: no browser dialog ever opened, no page errors`, !errs.length, errs.join(' | '));
  } catch (e) {
    const pgs = browser.contexts()[0] ? browser.contexts()[0].pages() : [];
    for (let i = 0; i < pgs.length; i++) await pgs[i].screenshot({ path: path.join(SHOTS, `${label}-FAIL-${i}.png`) }).catch(() => {});
    throw e;
  } finally { await browser.close(); h.stop(); }
}

for (const [label, vp, scheme] of [['1440-light', { width: 1440, height: 900 }, 'light'], ['2400-dark', { width: 2400, height: 1300 }, 'dark'], ['390-touch', { width: 390, height: 844 }, 'light']]) {
  try { await run(label, vp, scheme); } catch (e) { check(`${label}: run finished`, false, String(e.message).split('\n').slice(0, 3).join(' ')); }
}
console.log(results.join('\n'));
console.log(`shots: ${SHOTS}`);
process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
