// Real-browser check: the redesigned Send split in the hub bar: [Send comments to agent | ⧉ | ➤].
//   - "Send comments to agent" OPENS the review panel (tick comments, add instructions); it never sends by itself.
//   - ⧉ copies the comment reference (unchanged, in the middle).
//   - ➤ is "Send all now": every open comment at once, no panel. A double press sends once.
// 1440 light, 2400 dark, 390 touch. Real clicks, taps and keys; page.evaluate only READS.
// Scratch hub on a free port; the agent session is a fake name (messages only land in the scratch store's inbox).
//   PLAYWRIGHT=<path to playwright> node scripts/__tests__/send-split-ui.e2e.mjs [shotDir]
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
const SHOTS = process.argv[2] || path.join(os.tmpdir(), 'send-split-shots');
fs.mkdirSync(SHOTS, { recursive: true });
const { startHub } = await import('./hub-proc.mjs');
const { pending } = await import(path.join(S, 'agent-link.mjs'));
const results = [];
const check = (name, ok, extra = '') => { results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' - ' + String(extra).replace(/\n/g, ' ⏎ ') : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const FAKE = 'send-split-fake-agent'; // not a real session
const MD = '# Split plan\n\n## Costs\n\nThe build takes ten minutes on every push.\n\n## Risks\n\nThe cache can go stale after a deploy.\n\n## Next\n\nWe ship the pricing page on Friday.\n';
const NOTE = 'Start with the cache comment.';

function store() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sendsplit-'));
  const env = { ...process.env, REPORT_HUB_DIR: dir, REPORT_TZ: 'UTC', REPORT_NO_AUTOSTART: '1', REPORT_TEAM_SYNC: 'off', REPORT_TEAM_GH: 'off', REPORT_TEAM_AGENTS: 'off', REPORT_DELIVER_ALLOW: FAKE, REPORT_HUB_DELIVER_ONLY: 'none-tmp' };
  const add = (name, body) => { const md = path.join(dir, name); fs.writeFileSync(md, body); return execFileSync('node', [path.join(S, 'hub.mjs'), 'add', md, '--author', FAKE], { env, encoding: 'utf8' }).match(/^added (\S+)/m)[1]; };
  return { dir, env, id: add('split.md', MD), empty: add('empty.md', '# Quiet plan\n\nNothing to see here yet.\n') };
}

async function run(label, viewport, scheme) {
  const L = label, phone = viewport.width < 900;
  const st = store();
  const { applyToFile: addComment } = await import(path.join(S, 'comments-store.mjs'));
  const cf = path.join(st.dir, 'reports', st.id, 'comments.json');
  addComment(cf, { op: 'add', anchor: { quote: 'ten minutes' }, text: 'Can this be faster?', author: 'you' });
  addComment(cf, { op: 'add', anchor: { quote: 'go stale' }, text: 'How often does this happen?', author: 'you' });
  addComment(cf, { op: 'add', anchor: { quote: 'pricing page' }, text: 'Is the pricing final?', author: 'you' });
  const h = await startHub(S, st.env);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport, colorScheme: scheme, hasTouch: phone }); page.setDefaultTimeout(8000);
    const errs = []; page.on('pageerror', (e) => errs.push(e.message));
    page.on('dialog', (d) => { errs.push(`browser dialog: ${d.message()}`); d.dismiss().catch(() => {}); });
    const press = (sel) => (phone ? page.tap(sel) : page.click(sel));
    const shot = (n) => page.screenshot({ path: path.join(SHOTS, `${L}-${n}.png`) });
    // a close-up of the split itself (2x), so the three parts can be judged by eye
    const closeup = async (n) => { const b = await page.locator('#sendWrap').boundingBox(); const big = await browser.newPage({ viewport, colorScheme: scheme, hasTouch: phone, deviceScaleFactor: 3 }); await big.goto(`${h.base}#${st.id}`); await big.waitForSelector('#sendWrap:not([hidden]) #sendAll:not([hidden])'); await sleep(300); await big.screenshot({ path: path.join(SHOTS, `${L}-${n}.png`), clip: { x: Math.max(0, b.x - 40), y: Math.max(0, b.y - 8), width: Math.min(b.width + 60, viewport.width - Math.max(0, b.x - 40)), height: b.height + 16 } }); await big.close(); };
    const inbox = () => pending(st.dir, FAKE);
    const open = () => page.evaluate(() => { const p = document.querySelector('.sendp'); if (!p) return null; const r = p.getBoundingClientRect(), w = document.querySelector('#sendWrap').getBoundingClientRect(); return { rows: [...p.querySelectorAll('.spi input')].map((c) => c.checked), text: p.querySelector('textarea').value, focus: document.activeElement === p.querySelector('textarea'), go: p.querySelector('#sendGo').textContent, below: r.top >= w.bottom, fits: r.left >= 0 && r.right <= innerWidth + 0.5 && r.bottom <= innerHeight + 0.5, expanded: document.querySelector('#sendBtn').getAttribute('aria-expanded') }; });
    const toast = (re) => page.waitForFunction((src) => { const t = document.querySelector('#iui-toast.on,#toast.on'); return t && new RegExp(src).test(t.textContent) ? t.textContent : false; }, re.source, { timeout: 8000 }).then((x) => x.jsonValue()).catch(() => '');
    const toastGone = () => page.waitForFunction(() => !document.querySelector('#iui-toast.on,#toast.on'), null, { timeout: 9000 }).catch(() => {});
    const sentCount = async (n) => { for (let i = 0; i < 40 && inbox().length < n; i++) await sleep(100); await sleep(400); return inbox().length; };

    await page.goto(`${h.base}#${st.id}`);
    await page.waitForSelector('#sendWrap:not([hidden]) #sendAll:not([hidden])');
    const fr = page.frame({ url: new RegExp(`/r/${st.id}/`) }); await fr.waitForSelector('#threads .th');

    // ---- 1. the look: [Send comments to agent | ⧉ | ➤] ----
    const look = await page.evaluate(() => {
      const w = document.querySelector('#sendWrap'), q = (s) => document.querySelector(s), R = (s) => q(s).getBoundingClientRect();
      const a = R('#sendBtn'), b = R('#copyRef'), c = R('#sendAll'), bar = q('#bar');
      const touch = (x, y) => Math.abs(x.right - y.left) < 1.5 && Math.abs(x.top - y.top) < 1 && Math.abs(x.height - y.height) < 1;
      const shown = (e) => !!e && getComputedStyle(e).display !== 'none';
      return { order: [...w.children].map((k) => k.id).join(), joined: touch(a, b) && touch(b, c), mainText: q('#sendBtn').textContent.trim(), lbl: shown(q('#sendBtn .lbl')), ico: shown(q('#sendBtn .sico')), mainW: Math.round(a.width), h: Math.round(a.height),
        allTitle: q('#sendAll').title, allAria: q('#sendAll').getAttribute('aria-label'), allText: q('#sendAll').textContent.trim(), allSvg: !!q('#sendAll svg path'), allW: Math.round(c.width), popup: q('#sendBtn').getAttribute('aria-haspopup'), expanded: q('#sendBtn').getAttribute('aria-expanded'), oldCaret: !!q('#sendMore'),
        radii: [getComputedStyle(q('#sendBtn')).borderTopLeftRadius, getComputedStyle(q('#copyRef')).borderTopLeftRadius, getComputedStyle(q('#sendAll')).borderTopRightRadius, getComputedStyle(q('#sendAll')).borderTopLeftRadius].join(),
        over: bar.scrollWidth > bar.clientWidth + 1 || document.documentElement.scrollWidth > innerWidth + 1 };
    });
    check(`${L}: the split reads [Send comments to agent | ⧉ | ➤], three joined parts, one rounded outline`, look.order === 'sendBtn,copyRef,sendAll' && look.joined && look.radii === '8px,0px,8px,0px' && !look.oldCaret && !look.over, JSON.stringify(look));
    check(`${L}: the main button has no ➤ of its own: ${phone ? 'phone shows a comment icon (label folded)' : 'the label only'}`, look.mainText === 'Send comments to agent' && !/➤/.test(look.mainText) && (phone ? (!look.lbl && look.ico && look.mainW >= 28) : (look.lbl && !look.ico)), JSON.stringify({ lbl: look.lbl, ico: look.ico, w: look.mainW }));
    check(`${L}: ➤ is an icon-only button named "Send all now" (tooltip + aria-label)`, look.allTitle === 'Send all now' && look.allAria === 'Send all now' && look.allText === '' && look.allSvg && look.allW >= 26 && look.h >= 32, JSON.stringify({ t: look.allTitle, w: look.allW, h: look.h }));
    check(`${L}: the main button is marked as a panel opener, closed at first`, look.popup === 'dialog' && look.expanded === 'false');
    await shot('bar'); await closeup('split-closeup');

    // ---- 2. "Send comments to agent" opens the review panel and sends nothing ----
    await press('#sendBtn'); await page.waitForSelector('.sendp .spi');
    const p1 = await open();
    check(`${L}: a press on "Send comments to agent" opens the review panel (3 comments, all ticked), under the split, on screen`, p1.rows.length === 3 && p1.rows.every(Boolean) && p1.below && p1.fits && p1.expanded === 'true' && p1.go === 'Send 3 comments', JSON.stringify(p1));
    check(`${L}: the instructions box has focus`, p1.focus);
    await sleep(500);
    check(`${L}: opening the panel sent nothing`, inbox().length === 0, String(inbox().length));
    await shot('panel-open');
    await press('#sendBtn'); await sleep(200);
    check(`${L}: the same button again closes the panel, still nothing sent`, !(await open()) && inbox().length === 0 && (await page.getAttribute('#sendBtn', 'aria-expanded')) === 'false');

    // ---- 3. keyboard (desktop): Tab order Send → ⧉ → ➤, Enter opens, Esc closes ----
    if (!phone) {
      await page.focus('#sendBtn'); await page.keyboard.press('Enter'); await page.waitForSelector('.sendp .spi');
      check(`${L}: Enter on the focused button opens the panel`, !!(await open()));
      await page.keyboard.press('Escape'); await sleep(200);
      check(`${L}: Esc closes it`, !(await open()));
      await page.focus('#sendBtn'); await page.keyboard.press('Tab'); const f1 = await page.evaluate(() => document.activeElement.id); await page.keyboard.press('Tab'); const f2 = await page.evaluate(() => document.activeElement.id);
      check(`${L}: Tab goes Send → ⧉ → ➤`, f1 === 'copyRef' && f2 === 'sendAll', `${f1},${f2}`);
      await page.hover('#sendAll'); await sleep(150); await shot('hover-send-all');
    }

    // ---- 4. the panel sends the ticked comments + instructions ----
    await press('#sendBtn'); await page.waitForSelector('.sendp .spi');
    await press('.sendp .spi >> nth=0 >> input');
    await press('.sendp textarea'); await page.keyboard.type(NOTE);
    await shot('panel-filled');
    await press('#sendGo');
    const t1 = await toast(/Queued|Sent/);
    check(`${L}: Send in the panel sends 2 ticked comments and the instructions`, /2 open comments and your instructions/.test(t1) && t1.includes(FAKE), t1);
    const n1 = await sentCount(1), m1 = n1 ? inbox()[0].text : '';
    check(`${L}: the message has the instructions and the 2 ticked comments, not the unticked one`, n1 === 1 && m1.includes(NOTE) && m1.includes('How often does this happen?') && m1.includes('Is the pricing final?') && !m1.includes('Can this be faster?'), m1.slice(-300));
    await page.waitForFunction(() => !document.querySelector('.sendp'), null, { timeout: 4000 }).catch(() => {});
    await toastGone();

    // ---- 5. ➤ "Send all now": every open comment, no panel, no instructions ----
    await press('#sendAll');
    const t2 = await toast(/3 open comments/);
    await shot('sent-all-toast');
    const n2 = await sentCount(2), m2 = n2 > 1 ? inbox()[1].text : '';
    check(`${L}: ➤ sends all 3 open comments at once; the toast names the count and the session`, /3 open comments/.test(t2) && !/instructions/.test(t2) && t2.includes(FAKE), t2);
    check(`${L}: that message has all 3 comments and no instructions block; no panel opened`, n2 === 2 && ['Can this be faster?', 'How often does this happen?', 'Is the pricing final?'].every((x) => m2.includes(x)) && !m2.includes('Extra instructions') && !(await open()), String(n2));
    await toastGone();

    // ---- 6. a double press on ➤ sends once ----
    // phone: two real taps 150 ms apart at the button's place (page.tap would wait for the button to be enabled again)
    if (phone) { const b = await page.locator('#sendAll').boundingBox(), x = b.x + b.width / 2, y = b.y + b.height / 2; await page.touchscreen.tap(x, y); await sleep(150); await page.touchscreen.tap(x, y); } else await page.dblclick('#sendAll');
    await toast(/3 open comments/);
    const n3 = await sentCount(3); await sleep(600);
    check(`${L}: a double press on ➤ sends once`, n3 === 3 && inbox().length === 3, String(inbox().length));
    await page.waitForFunction(() => !document.querySelector('#sendAll').disabled);
    await toastGone();

    // ---- 7. ➤ while the panel is open: closes the panel, sends all, keeps the draft ----
    await press('#sendBtn'); await page.waitForSelector('.sendp .spi');
    await press('.sendp textarea'); await page.keyboard.type('A draft for later.');
    await press('.sendp .spi >> nth=2 >> input');
    await press('#sendAll');
    const t4 = await toast(/3 open comments/);
    const n4 = await sentCount(4), m4 = n4 > 3 ? inbox()[3].text : '';
    check(`${L}: ➤ with the panel open closes the panel and sends ALL 3 (ticks and draft are not used)`, !(await open()) && /3 open comments/.test(t4) && !/instructions/.test(t4) && n4 === 4 && m4.includes('Is the pricing final?') && !m4.includes('A draft for later.'), t4);
    await press('#sendBtn'); await page.waitForSelector('.sendp .spi');
    check(`${L}: the unsent draft is still in the panel afterwards`, (await open()).text === 'A draft for later.');
    await page.keyboard.press('Escape'); await sleep(150); await toastGone();

    // ---- 8. a report with no open comments ----
    await page.goto(`${h.base}#${st.empty}`); await page.waitForFunction((t) => document.querySelector('#title').textContent.includes(t), 'Quiet plan'); await page.waitForSelector('#sendWrap:not([hidden]) #sendAll:not([hidden])');
    await press('#sendAll');
    const t5 = await toast(/No open comments/); await sleep(500);
    check(`${L}: ➤ with no open comments says so and sends nothing`, /No open comments to send/.test(t5) && inbox().length === 4, t5);
    await press('#sendBtn'); await page.waitForSelector('.sendp'); await page.waitForFunction(() => /No open comments/.test(document.querySelector('.sendp .spc').textContent));
    check(`${L}: the panel there says "No open comments to send" and Send is off`, await page.evaluate(() => document.querySelector('#sendGo').disabled));
    await shot('panel-empty');
    await press('#title'); await sleep(200);
    check(`${L}: a press outside closes the panel`, !(await open()));

    check(`${L}: no sideways scroll`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    check(`${L}: no browser dialog ever opened, no page errors`, !errs.length, errs.join(' | '));
  } catch (e) {
    for (const [i, pg] of (browser.contexts().flatMap((c) => c.pages())).entries()) await pg.screenshot({ path: path.join(SHOTS, `${label}-FAIL-${i}.png`) }).catch(() => {});
    throw e;
  } finally { await browser.close(); h.stop(); }
}

const only = process.env.ONLY;
for (const [label, vp, scheme] of [['1440-light', { width: 1440, height: 900 }, 'light'], ['2400-dark', { width: 2400, height: 1300 }, 'dark'], ['390-touch', { width: 390, height: 844 }, 'light']]) {
  if (only && !label.startsWith(only)) continue;
  try { await run(label, vp, scheme); } catch (e) { check(`${label}: run finished`, false, String(e.message).split('\n')[0]); }
}
console.log(results.join('\n'));
console.log(`shots: ${SHOTS}`);
process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
