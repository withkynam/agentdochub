// Real-browser check of the sidebar's top-right button (user, 10-12-26): while the sidebar is floating out
// (auto-hide mode, shown by hover or by the "Show sidebar" button) the button is a PUSHPIN named "Pin sidebar",
// and a click docks the sidebar. While the sidebar is docked it stays the collapse arrow, named "Collapse sidebar".
// On a phone the button does not exist (the sidebar is a drawer). Not part of `node --test`: needs Playwright.
//   PLAYWRIGHT=<path to the playwright package> node scripts/__tests__/pin-icon-ui.e2e.mjs [shotDir]
// Scratch store + hub on a free port (hub-proc startHub); a fake session name only; 1440 light, 2400 dark, 390 touch.
// Real clicks, taps, hovers and keys; page.evaluate only READS.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import './tmp-clean.mjs'; // removes this run's temp dirs on exit
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
let chromium; try { ({ chromium } = require(process.env.PLAYWRIGHT || 'playwright')); } catch { console.error('Playwright not found: set PLAYWRIGHT=<path to the playwright package>'); process.exit(2); }
const here = path.dirname(fileURLToPath(import.meta.url)), S = path.join(here, '..');
const SHOTS = process.argv[2] || path.join(os.tmpdir(), 'pin-icon-shots');
fs.mkdirSync(SHOTS, { recursive: true });
const { startHub } = await import('./hub-proc.mjs');
const results = [];
const check = (name, ok, extra = '') => { results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' - ' + extra : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const FAKE = 'pinicon-fake-agent'; // not a real session: nothing is ever delivered
const MD = '# Pin plan\n\n## Summary\n\nThe build takes ten minutes on every push.\n\n## Next\n\nShip the cache fix on Monday.\n';

function store() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pinicon-'));
  const env = { ...process.env, REPORT_HUB_DIR: dir, REPORT_TZ: 'UTC', REPORT_NO_AUTOSTART: '1', REPORT_TEAM_SYNC: 'off', REPORT_TEAM_GH: 'off', REPORT_TEAM_AGENTS: 'off', REPORT_DELIVER_ALLOW: FAKE, REPORT_HUB_DELIVER_ONLY: 'none-tmp' };
  const md = path.join(dir, 'pin.md'); fs.writeFileSync(md, MD);
  const id = execFileSync('node', [path.join(S, 'hub.mjs'), 'add', md, '--author', FAKE], { env, encoding: 'utf8' }).match(/^added (\S+)/m)[1];
  return { dir, env, id };
}

async function run(label, viewport, scheme) {
  const L = label, phone = viewport.width < 900;
  const st = store();
  const h = await startHub(S, st.env);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport, colorScheme: scheme, hasTouch: phone }); page.setDefaultTimeout(8000);
    const errs = []; page.on('pageerror', (e) => errs.push(e.message));
    page.on('dialog', (d) => { errs.push(`browser dialog: ${d.message()}`); d.dismiss().catch(() => {}); });
    const shot = (n) => page.screenshot({ path: path.join(SHOTS, `${L}-${n}.png`) });
    // what a person sees on the button, and where the sidebar is
    const read = () => page.evaluate(() => {
      const b = document.querySelector('#pinBtn'), side = document.querySelector('#side'), svg = b.querySelector('svg');
      const r = b.getBoundingClientRect(), sr = side.getBoundingClientRect(), g = svg ? svg.getBoundingClientRect() : null, cs = getComputedStyle(b);
      const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return { shown: cs.display !== 'none' && r.width > 0, onTop: !!top && (top === b || b.contains(top)), text: b.textContent.trim(), svg: !!svg, aria: b.getAttribute('aria-label'), title: b.title,
        btn: [Math.round(r.width), Math.round(r.height)], glyph: g ? [Math.round(g.width), Math.round(g.height)] : null,
        centred: g ? Math.abs((g.left + g.width / 2) - (r.left + r.width / 2)) <= 1 && Math.abs((g.top + g.height / 2) - (r.top + r.height / 2)) <= 1 : null,
        stroke: svg ? getComputedStyle(svg).stroke : '', color: cs.color,
        autohide: document.body.classList.contains('autohide'), show: side.classList.contains('show'), pos: getComputedStyle(side).position, sideLeft: Math.round(sr.left), sideRight: Math.round(sr.right),
        inView: sr.right > 20 && sr.left >= 0, showSideHidden: document.querySelector('#showSide').hidden };
    });
    const isCollapse = (s) => s.text === '⇤' && !s.svg && s.aria === 'Collapse sidebar' && /^Collapse sidebar/.test(s.title);
    const isPin = (s) => s.svg && s.text === '' && s.aria === 'Pin sidebar' && /^Pin sidebar/.test(s.title);

    await page.goto(`${h.base}#${st.id}`);
    await page.waitForSelector('#hubViews:not([hidden])'); await sleep(400);

    if (phone) {
      // the phone has no dock: the sidebar is a drawer, the button is not there at all (no arrow, no pin)
      const p0 = await read();
      check(`${L}: the pin / collapse button is not shown on a phone`, !p0.shown, JSON.stringify(p0.btn));
      await page.tap('#sideBtn'); await sleep(450);
      const p1 = await read();
      check(`${L}: the drawer opens and still shows no pin / collapse button`, p1.show && p1.inView && !p1.shown, JSON.stringify({ show: p1.show, shown: p1.shown }));
      await shot('drawer');
      check(`${L}: no page errors, no browser dialogs`, !errs.length, errs.join(' | '));
      return;
    }

    // =================== 1. docked: the collapse arrow ===================
    const d0 = await read();
    check(`${L}: docked: the button is the collapse arrow, named "Collapse sidebar"`, d0.shown && isCollapse(d0) && !d0.autohide && d0.pos !== 'fixed', JSON.stringify(d0));
    await shot('1-docked');

    // =================== 2. collapse it, then hover the left edge: the sidebar floats out with a PIN ===================
    await page.click('#pinBtn'); await sleep(400);
    const c0 = await read();
    check(`${L}: a click on the arrow collapses the sidebar (auto-hide on, off screen)`, c0.autohide && !c0.show && !c0.inView && !c0.showSideHidden, JSON.stringify({ autohide: c0.autohide, show: c0.show, right: c0.sideRight }));
    await page.mouse.move(400, 400); await page.mouse.move(3, 300, { steps: 4 }); await sleep(600);
    const f0 = await read();
    check(`${L}: hover: the sidebar floats out (fixed panel, in view)`, f0.autohide && f0.show && f0.pos === 'fixed' && f0.inView, JSON.stringify({ show: f0.show, pos: f0.pos, left: f0.sideLeft }));
    check(`${L}: hover: the button is a pushpin named "Pin sidebar", not the expand arrow`, f0.shown && f0.onTop && isPin(f0) && !/[⇥⇤→]/.test(f0.text), JSON.stringify({ text: f0.text, svg: f0.svg, aria: f0.aria, title: f0.title }));
    check(`${L}: hover: the pin glyph is 15 px, centred in the 30 px button, drawn in the button's colour`, String(f0.glyph) === '15,15' && String(f0.btn) === '30,30' && f0.centred && f0.stroke !== 'none' && f0.stroke !== 'rgba(0, 0, 0, 0)', JSON.stringify({ glyph: f0.glyph, btn: f0.btn, centred: f0.centred, stroke: f0.stroke }));
    await page.hover('#pinBtn'); await sleep(250);
    await shot('2-floating-hover');
    const box = await page.locator('#side').boundingBox();
    await page.screenshot({ path: path.join(SHOTS, `${L}-2-floating-head.png`), clip: { x: 0, y: 0, width: Math.min(viewport.width, box.x + box.width + 60), height: 180 } });

    // =================== 3. a click on the pin docks the sidebar; the arrow is back ===================
    await page.click('#pinBtn'); await sleep(450);
    const k0 = await read();
    check(`${L}: a click on the pin docks the sidebar (auto-hide off, in the layout, in view)`, !k0.autohide && k0.pos !== 'fixed' && k0.inView && k0.sideLeft === 0 && k0.showSideHidden, JSON.stringify({ autohide: k0.autohide, pos: k0.pos, left: k0.sideLeft }));
    check(`${L}: docked again: the button is the collapse arrow`, isCollapse(k0), JSON.stringify({ text: k0.text, svg: k0.svg, aria: k0.aria }));
    await page.mouse.move(900, 500); await sleep(700);
    const k1 = await read();
    check(`${L}: the docked sidebar stays when the pointer leaves it`, !k1.autohide && k1.inView && isCollapse(k1));
    await shot('3-docked-again');

    // =================== 4. peek with the "Show sidebar" button: the same pin; it survives a reload ===================
    await page.click('#pinBtn'); await sleep(400);
    await page.mouse.move(900, 500); await sleep(200);
    await page.click('#showSide'); await sleep(450);
    const s0 = await read();
    check(`${L}: peek (Show sidebar button): the floating sidebar shows the pin`, s0.autohide && s0.show && s0.inView && isPin(s0), JSON.stringify({ show: s0.show, aria: s0.aria, svg: s0.svg }));
    await shot('4-peek');
    // let the fresh page finish its first loads and sidebar repaints (a person needs longer than this to reach the
    // button), then read the button the moment the panel is out
    await page.reload(); await page.waitForSelector('#hubViews:not([hidden])'); await sleep(1500);
    await page.mouse.move(900, 500); await page.mouse.move(700, 300, { steps: 3 });
    await page.click('#showSide'); await page.waitForSelector('#side.show');
    const s1 = await read();
    check(`${L}: after a reload the floating sidebar still shows the pin`, s1.autohide && s1.show && isPin(s1), JSON.stringify({ autohide: s1.autohide, show: s1.show, aria: s1.aria, svg: s1.svg }));
    await page.click('#pinBtn'); await sleep(450);
    await page.reload(); await page.waitForSelector('#hubViews:not([hidden])'); await sleep(400);
    const s2 = await read();
    check(`${L}: pinned, then reloaded: the sidebar is still docked with the collapse arrow`, !s2.autohide && s2.inView && isCollapse(s2), JSON.stringify({ autohide: s2.autohide, text: s2.text }));

    // =================== 5. the keyboard shortcut switches the same two icons ===================
    await page.keyboard.press('Control+\\'); await sleep(350);
    const y0 = await read();
    await page.keyboard.press('Control+\\'); await sleep(350);
    const y1 = await read();
    check(`${L}: Ctrl + \\ collapses (pin icon ready on the floating panel), again docks (collapse arrow)`, y0.autohide && isPin(y0) && !y1.autohide && isCollapse(y1), JSON.stringify({ a: [y0.autohide, y0.aria], b: [y1.autohide, y1.aria] }));
    check(`${L}: no page errors, no browser dialogs`, !errs.length, errs.join(' | '));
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
