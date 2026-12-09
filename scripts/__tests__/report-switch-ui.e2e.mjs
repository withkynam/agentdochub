// Real-browser check (round 2 of the top bar):
//   - the top bar reads Report · Decisions n · Highlights n, a segmented switch; Report is on by default and,
//     from a list view, returns to the report at the same place (like Esc); in the hub and on the report alone;
//   - the "Send comments to agent ▾" panel: the instructions box and Send sit at the top under the To line,
//     the hint sits next to Send, the comment checklist is below and scrolls; the box has focus on open.
// 1440 light, 2400 dark, 390 touch. Scratch hub on a free port; the agent session is a fake name, nothing is sent.
//   PLAYWRIGHT=<path to playwright> node scripts/__tests__/report-switch-ui.e2e.mjs [shotDir]
import fs from 'node:fs';
import os from 'node:os';
import './tmp-clean.mjs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
let chromium; try { ({ chromium } = require(process.env.PLAYWRIGHT || 'playwright')); } catch { console.error('Playwright not found: set PLAYWRIGHT=<path to the playwright package>'); process.exit(2); }
const here = path.dirname(fileURLToPath(import.meta.url)), S = path.join(here, '..');
const SHOTS = process.argv[2] || path.join(os.tmpdir(), 'report-switch-shots');
fs.mkdirSync(SHOTS, { recursive: true });
const { startHub } = await import('./hub-proc.mjs');
const results = [];
const check = (name, ok, extra = '') => { results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' - ' + extra : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const FAKE = 'switch-fake-agent';
const fill = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => `Filler paragraph ${a + i} keeps the page long enough to scroll.`).join('\n\n');
const MD = `# Switch plan\n\n## Summary\n\nThe build takes ten minutes on every push.\n\n${fill(1, 12)}\n\n## Choice\n\n\`\`\`decision\n{"question":"Ship on Monday?","options":["Yes","Wait"],"recommended":"Yes","why":"Clean canary."}\n\`\`\`\n\n${fill(13, 30)}\n`;

function store() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'switch-'));
  const env = { ...process.env, REPORT_HUB_DIR: dir, REPORT_TZ: 'UTC', REPORT_NO_AUTOSTART: '1', REPORT_TEAM_SYNC: 'off', REPORT_TEAM_GH: 'off', REPORT_TEAM_AGENTS: 'off', REPORT_DELIVER_ALLOW: FAKE, REPORT_HUB_DELIVER_ONLY: 'none-tmp' };
  const md = path.join(dir, 'switch.md'); fs.writeFileSync(md, MD);
  const id = execFileSync('node', [path.join(S, 'hub.mjs'), 'add', md, '--author', FAKE], { env, encoding: 'utf8' }).match(/^added (\S+)/m)[1];
  return { dir, env, id };
}

async function run(label, viewport, scheme) {
  const L = label, phone = viewport.width < 900;
  const st = store();
  const { applyToFile: addComment } = await import(path.join(S, 'comments-store.mjs'));
  const { applyToFile: addHl } = await import(path.join(S, 'highlights-store.mjs'));
  const rdir = path.join(st.dir, 'reports', st.id);
  for (let i = 1; i <= 12; i++) addComment(path.join(rdir, 'comments.json'), { op: 'add', anchor: { quote: `Filler paragraph ${i} keeps` }, text: `Question number ${i}`, author: 'you' });
  addHl(path.join(rdir, 'highlights.json'), { op: 'add', anchor: { quote: 'ten minutes' }, color: 'yellow' });
  const h = await startHub(S, st.env);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport, colorScheme: scheme, hasTouch: phone }); page.setDefaultTimeout(8000);
    const errs = []; page.on('pageerror', (e) => errs.push(e.message));
    page.on('dialog', (d) => { errs.push(`browser dialog: ${d.message()}`); d.dismiss().catch(() => {}); });
    const press = (t, sel) => (phone ? t.tap(sel) : t.click(sel));
    const shot = (n) => page.screenshot({ path: path.join(SHOTS, `${L}-${n}.png`) });

    await page.goto(`${h.base}#${st.id}`);
    await page.waitForSelector('#hubViews:not([hidden])');
    const fr = page.frame({ url: new RegExp(`/r/${st.id}/`) }); await fr.waitForSelector('mark.hlt');
    const seg = () => page.evaluate(() => [...document.querySelectorAll('#hubViews .vb')].map((b) => ({ id: b.id, on: b.classList.contains('on'), p: b.getAttribute('aria-pressed'), t: b.textContent.trim() })));
    const hlv = () => fr.evaluate(() => document.documentElement.classList.contains('hlv'));
    const sy = () => fr.evaluate(() => Math.round(scrollY));

    // ---- 1. order and default ----
    const s0 = await seg();
    // search lane: Search is its own icon button just left of the switch, not a segment inside it
    check(`${L}: the switch reads Report · Decisions · Highlights, Report on by default (Search is a separate icon left of it)`, s0.map((x) => x.id).join() === 'hubRep,hubDec,hubHl' && await page.evaluate(() => { const b = document.querySelector('#searchBtn'), v = document.querySelector('#hubViews'); return b.nextElementSibling === v && b.getBoundingClientRect().right <= v.getBoundingClientRect().left + 1; }) && s0[0].on && s0[0].p === 'true' && !s0[1].on && !s0[2].on && (phone || /^Report$/.test(s0[0].t)), JSON.stringify(s0));
    const geo = await page.evaluate(() => { const bar = document.querySelector('#bar'), v = document.querySelector('#hubViews').getBoundingClientRect(), t = document.querySelector('#title').getBoundingClientRect(), r = document.querySelector('#hubRep').getBoundingClientRect(); return { by: bar.scrollWidth - bar.clientWidth, kids: [...bar.children].filter((k) => k.offsetWidth).map((k) => (k.id || k.className) + ':' + k.offsetWidth).join(' '), over: bar.scrollWidth > bar.clientWidth + 1 || document.documentElement.scrollWidth > innerWidth + 1, clash: v.left < t.right - 1, h: Math.round(r.height) }; });
    check(`${L}: the three fit in the bar, no overlap or overflow${phone ? ', tap target >= 32px' : ''}`, !geo.over && !geo.clash && (!phone || geo.h >= 32), JSON.stringify(geo));
    await shot('hub-report-on');
    // [Send comments to agent | ⧉ | ➤]: the copy icon sits left of "Send all now", icon only, named by tooltip; a toast confirms
    const cp = await page.evaluate(() => { const c = document.querySelector('#copyRef'), m = document.querySelector('#sendAll'), w = document.querySelector('#sendWrap'); const a = c.getBoundingClientRect(), b = m.getBoundingClientRect(); return { inSplit: c.parentElement === w, leftOfCaret: Math.abs(a.right - b.left) < 1.5, text: c.textContent.trim(), title: c.title, aria: c.getAttribute('aria-label'), oldGone: ![...document.querySelectorAll('#bar .lbl')].some((l) => l.textContent === 'Copy comment reference') }; });
    check(`${L}: ⧉ copy icon sits inside the Send split, left of ➤, icon only, titled "Copy comment reference"`, cp.inSplit && cp.leftOfCaret && cp.text === '' && cp.title === 'Copy comment reference' && cp.aria === 'Copy comment reference' && cp.oldGone, JSON.stringify(cp));
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {});
    await press(page, '#copyRef');
    const ct = await page.waitForFunction(() => { const t = document.querySelector('#iui-toast.on,#toast.on'); return t && /[Cc]opied/.test(t.textContent) ? t.textContent : false; }, null, { timeout: 6000 }).then((x) => x.jsonValue()).catch(() => '');
    check(`${L}: a click on ⧉ copies and a toast confirms`, /[Cc]opied/.test(ct), ct);
    await sleep(300);
    // under 600px the right-side buttons fold into ⋯; at desktop widths ⋯ is not there
    const fold = await page.evaluate(() => { const v = (s) => { const e = document.querySelector(s); return !!e && getComputedStyle(e).display !== 'none' && !e.hidden; }; return { more: v('#barMore'), copy: v('#copyRef'), search: v('#searchBtn'), focus: v('#focusBtn'), pdf: v('#pdfWrap') }; });
    if (phone) {
      // search lane: Search moved into the middle switch, so it stays visible on a phone
      check(`${L}: phone: Focus and PDF fold into a ⋯ button; Search stays in the switch; the ⧉ copy icon stays in the Send split`, fold.more && fold.copy && fold.search && !fold.focus && !fold.pdf, JSON.stringify(fold));
      await page.tap('#barMore'); await page.waitForSelector('.menu');
      const items = await page.evaluate(() => { const m = document.querySelector('.menu'), r = m.getBoundingClientRect(); return { t: [...m.querySelectorAll('button,.mi')].map((b) => b.textContent.trim()).filter(Boolean), fits: r.left >= 0 && r.right <= innerWidth + 0.5 }; });
      check(`${L}: phone: ⋯ lists Focus, Export, on screen (Search is in the switch)`, ['Focus mode', 'Export…'].every((x) => items.t.includes(x)) && !items.t.includes('Search in this report') && items.fits, JSON.stringify(items));
      await sleep(300); await shot('hub-more-menu');
      const shown = await page.evaluate(() => { const m = document.querySelector('.menu'); if (!m) return 'gone'; const r = m.getBoundingClientRect(), hit = document.elementFromPoint(r.left + r.width / 2, r.top + 12); return m.contains(hit) ? 'ok' : 'covered by ' + (hit && (hit.id || hit.tagName)); });
      check(`${L}: phone: the ⋯ menu is on top (not covered)`, shown === 'ok', shown);
      await page.keyboard.press('Escape'); await sleep(200); if (await page.locator('.menu').count()) await page.tap('#barMore');
      await page.tap('#searchBtn'); await sleep(400);
      const sOpen = await fr.evaluate(() => { const e = document.querySelector('#srbar'); return !!e && getComputedStyle(e).display !== 'none' && !e.hidden; });
      check(`${L}: phone: Search in the switch opens the report's inline search box`, sOpen);
      await page.keyboard.press('Escape'); await sleep(200);
    } else check(`${L}: desktop: no ⋯ button, the right-side buttons show`, !fold.more && fold.copy && fold.search, JSON.stringify(fold));

    // ---- 2. Report from a list view returns to the same place ----
    await page.mouse.move(viewport.width / 2, viewport.height / 2); await page.mouse.wheel(0, 700); await sleep(350);
    const y0 = await sy();
    await press(page, '#hubDec'); await fr.waitForSelector('html.hlv #hlview .drow');
    const s1 = await seg();
    check(`${L}: Decisions on, Report off`, s1[1].on && !s1[0].on && s1[0].p === 'false');
    await shot('hub-decisions-on');
    await press(page, '#hubRep'); await sleep(300);
    const y1 = await sy(), s2 = await seg();
    check(`${L}: Report returns from Decisions to the report at the same place`, !(await hlv()) && Math.abs(y1 - y0) <= 2 && s2[0].on && !s2[1].on, `${y0} -> ${y1}`);
    await press(page, '#hubHl'); await fr.waitForSelector('html.hlv #hlview .hrow');
    await press(page, '#hubRep'); await sleep(300);
    check(`${L}: Report returns from Highlights too`, !(await hlv()) && Math.abs((await sy()) - y0) <= 2 && (await seg())[0].on);
    await press(page, '#hubRep'); await sleep(200);
    check(`${L}: Report while already on the report does nothing`, !(await hlv()) && Math.abs((await sy()) - y0) <= 2);

    // ---- 3. the Send panel: box + Send on top, list below and scrolling, box focused ----
    await press(page, '#sendBtn'); await page.waitForSelector('.sendp .spi');
    const p = await page.evaluate(() => { const q = (s) => document.querySelector('.sendp ' + s), top = (s) => q(s).getBoundingClientRect().top, l = q('.splist'), hint = q('.sphint'), go = q('#sendGo').getBoundingClientRect(); const pr = document.querySelector('.sendp').getBoundingClientRect(); return { order: [top('.spto'), top('textarea'), top('#sendGo'), top('.spc'), top('.splist')], focus: document.activeElement === q('textarea'), scrolls: l.scrollHeight > l.clientHeight + 1, rows: document.querySelectorAll('.sendp .spi').length, hintShown: getComputedStyle(hint).display !== 'none', hintBeside: Math.abs(hint.getBoundingClientRect().top + hint.offsetHeight / 2 - (go.top + go.height / 2)) < 6, go: q('#sendGo').textContent, fits: pr.top >= 0 && pr.bottom <= innerHeight + 0.5 && pr.left >= 0 && pr.right <= innerWidth + 0.5 }; });
    const ordered = p.order.every((v, i, a) => i === 0 || v > a[i - 1]);
    check(`${L}: panel order is To, instructions box, Send, then the count and the comment list`, ordered, JSON.stringify(p.order.map(Math.round)));
    check(`${L}: the instructions box has focus when the panel opens`, p.focus);
    check(`${L}: 12 comments: the list scrolls inside the panel, the panel fits the screen`, p.rows === 12 && p.scrolls && p.fits && p.go === 'Send 12 comments', JSON.stringify(p));
    check(`${L}: ${phone ? 'phone: the key hint is hidden (no keyboard shortcut on touch)' : '"⌘+Enter sends · Esc closes" sits next to Send'}`, phone ? !p.hintShown : (p.hintShown && p.hintBeside));
    await page.keyboard.type('Answer number 3 first.');
    const typed = await page.evaluate(() => document.querySelector('.sendp textarea').value);
    check(`${L}: typing right away goes into the box`, typed === 'Answer number 3 first.', typed);
    await shot('send-panel');
    await page.keyboard.press('Escape'); await sleep(200);
    check(`${L}: Esc closes the panel`, !(await page.$('.sendp')));

    // ---- 4. the report alone ----
    const p2 = await browser.newPage({ viewport, colorScheme: scheme, hasTouch: phone }); p2.setDefaultTimeout(8000);
    p2.on('pageerror', (e) => errs.push('alone: ' + e.message));
    const hit = async (sel) => { const b = await p2.locator(sel).boundingBox(); const x = b.x + b.width / 2, y = b.y + b.height / 2; if (phone) await p2.touchscreen.tap(x, y); else await p2.mouse.click(x, y); };
    await p2.goto(`${h.base}r/${st.id}/`); await p2.waitForSelector('#vseg:not([hidden])'); await p2.waitForSelector('mark.hlt');
    const a0 = await p2.evaluate(() => [...document.querySelectorAll('#vseg .vb')].map((b) => b.id + (b.classList.contains('on') ? '*' : '')).join());
    check(`${L}: alone: Report · Decisions · Highlights, Report on`, a0 === 'repBtn*,needBtn,hlBtn', a0);
    await p2.mouse.move(viewport.width / 2, viewport.height / 2); await p2.mouse.wheel(0, 600); await sleep(350);
    const ay = await p2.evaluate(() => Math.round(scrollY));
    await hit('#hlBtn'); await p2.waitForSelector('html.hlv #hlview .hrow');
    await p2.screenshot({ path: path.join(SHOTS, `${L}-alone-highlights.png`) });
    await hit('#repBtn'); await sleep(300);
    const a1 = await p2.evaluate(() => ({ on: document.documentElement.classList.contains('hlv'), y: Math.round(scrollY), rep: document.querySelector('#repBtn').classList.contains('on') }));
    check(`${L}: alone: Report returns from Highlights to the same place`, !a1.on && a1.rep && Math.abs(a1.y - ay) <= 2, JSON.stringify({ a1, ay }));
    const side = await p2.evaluate(() => ({ sw: document.documentElement.scrollWidth, w: innerWidth, wide: [...document.querySelectorAll('body *')].filter((e) => e.getBoundingClientRect().right > innerWidth + 1).slice(0, 4).map((e) => e.tagName + '#' + e.id + '.' + String(e.className).slice(0, 30) + ':' + Math.round(e.getBoundingClientRect().right)) }));
    check(`${L}: no sideways scroll, no dialogs, no page errors`, side.sw <= side.w + 1 && !errs.length, JSON.stringify(side) + ' ' + errs.join(' | '));
  } catch (e) {
    for (const [i, pg] of (browser.contexts().flatMap((c) => c.pages())).entries()) await pg.screenshot({ path: path.join(SHOTS, `${label}-FAIL-${i}.png`) }).catch(() => {});
    throw e;
  } finally { await browser.close(); h.stop(); }
}

for (const [label, vp, scheme] of [['1440-light', { width: 1440, height: 900 }, 'light'], ['2400-dark', { width: 2400, height: 1300 }, 'dark'], ['390-touch', { width: 390, height: 844 }, 'light']]) {
  try { await run(label, vp, scheme); } catch (e) { check(`${label}: run finished`, false, String(e.message).split('\n')[0]); }
}
console.log(results.join('\n'));
console.log(`shots: ${SHOTS}`);
process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
