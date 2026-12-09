// Real-browser check: the hub's split button [Send comments to agent | ⧉ | ➤].
//   The button opens a panel: the open comments (ticked), "Extra instructions for the agent" (a draft kept per report),
//   the target agent session, Send. Cmd/Ctrl+Enter sends, Esc closes. The ticked comments and the instructions
//   must reach the agent session's inbox. 1440 light + 390 touch; the agent session is a fake name (never a real one).
//   PLAYWRIGHT=<path to playwright> node scripts/__tests__/send-panel-ui.e2e.mjs [shotDir]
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
const SHOTS = process.argv[2] || path.join(os.tmpdir(), 'send-panel-shots');
fs.mkdirSync(SHOTS, { recursive: true });
const { startHub } = await import('./hub-proc.mjs');
const { pending } = await import(path.join(S, 'agent-link.mjs'));
const results = [];
const check = (name, ok, extra = '') => { results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' - ' + String(extra).replace(/\n/g, ' ⏎ ') : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const FAKE = 'send-panel-fake-agent'; // not a real session: messages only ever land in the scratch store's inbox file
const MD = '# Send plan\n\n## Costs\n\nThe build takes ten minutes on every push.\n\n## Risks\n\nThe cache can go stale after a deploy.\n\n## Next\n\nWe ship the pricing page on Friday.\n';
const NOTE = 'Answer the pricing comment first.\nKeep every reply to one line.';

function store() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sendp-'));
  const env = { ...process.env, REPORT_HUB_DIR: dir, REPORT_TZ: 'UTC', REPORT_NO_AUTOSTART: '1', REPORT_TEAM_SYNC: 'off', REPORT_TEAM_GH: 'off', REPORT_TEAM_AGENTS: 'off', REPORT_DELIVER_ALLOW: FAKE, REPORT_HUB_DELIVER_ONLY: 'none-tmp' };
  const add = (name, body) => { const md = path.join(dir, name); fs.writeFileSync(md, body); return execFileSync('node', [path.join(S, 'hub.mjs'), 'add', md, '--author', FAKE], { env, encoding: 'utf8' }).match(/^added (\S+)/m)[1]; };
  return { dir, env, id: add('send.md', MD), other: add('other.md', '# Other plan\n\nNothing to see here yet.\n') };
}

async function run(label, viewport, scheme) {
  const L = label, phone = viewport.width < 900, mod = process.platform === 'darwin' ? 'Meta' : 'Control';
  const st = store();
  const { applyToFile: addComment } = await import(path.join(S, 'comments-store.mjs'));
  const cf = path.join(st.dir, 'reports', st.id, 'comments.json');
  addComment(cf, { op: 'add', anchor: { quote: 'ten minutes' }, text: 'Can this be faster?', author: 'you' });
  addComment(cf, { op: 'add', anchor: { quote: 'go stale' }, text: 'How often does this happen?', author: 'you' });
  addComment(cf, { op: 'add', anchor: { quote: 'pricing page' }, text: 'Is the pricing final?', author: 'you' });
  addComment(cf, { op: 'add', anchor: { quote: 'every push' }, text: 'Already handled', author: 'you' });
  const tids = JSON.parse(fs.readFileSync(cf, 'utf8')).threads.map((t) => t.id);
  addComment(cf, { op: 'resolve', threadId: tids[3] });
  const h = await startHub(S, st.env);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport, colorScheme: scheme, hasTouch: phone }); page.setDefaultTimeout(8000);
    const errs = []; page.on('pageerror', (e) => errs.push(e.message));
    page.on('dialog', (d) => { errs.push(`browser dialog: ${d.message()}`); d.dismiss().catch(() => {}); });
    const press = (sel) => (phone ? page.tap(sel) : page.click(sel));
    const shot = (n) => page.screenshot({ path: path.join(SHOTS, `${L}-${n}.png`) });
    const inbox = () => pending(st.dir, FAKE);
    const panel = () => page.evaluate(() => { const p = document.querySelector('.sendp'); if (!p) return null; const r = p.getBoundingClientRect(); return { title: p.querySelector('.sph').textContent, to: p.querySelector('.spto').textContent, count: p.querySelector('.spc').textContent, rows: [...p.querySelectorAll('.spi')].map((l) => (l.querySelector('input').checked ? '[x] ' : '[ ] ') + l.querySelector('.spq').textContent + ' ' + l.querySelector('.spm').textContent), label: p.querySelector('label.spl2').textContent, text: p.querySelector('textarea').value, rowsAttr: p.querySelector('textarea').rows, go: p.querySelector('#sendGo').textContent, goOff: p.querySelector('#sendGo').disabled, fits: r.left >= 0 && r.right <= innerWidth + 0.5 && r.top >= 0 && r.bottom <= innerHeight + 0.5, expanded: document.querySelector('#sendBtn').getAttribute('aria-expanded'), fs: parseFloat(getComputedStyle(p.querySelector('textarea')).fontSize) }; });
    const toast = (re) => page.waitForFunction((src) => { const t = document.querySelector('#iui-toast.on,#toast.on'); return t && new RegExp(src).test(t.textContent) ? t.textContent : false; }, re.source, { timeout: 8000 }).then((x) => x.jsonValue()).catch(() => '');

    await page.goto(`${h.base}#${st.id}`);
    await page.waitForSelector('#sendWrap:not([hidden]) #sendBtn');
    const fr = page.frame({ url: new RegExp(`/r/${st.id}/`) }); await fr.waitForSelector('#threads .th');

    // ---- 1. a split button, like PDF ----
    // by design the split is [Send comments to agent | ⧉ copy | ➤ send all now]: the three parts touch, same top and height
    const split = await page.evaluate(() => { const w = document.querySelector('#sendWrap'), b = document.querySelector('#sendBtn').getBoundingClientRect(), m = document.querySelector('#copyRef').getBoundingClientRect(), c = document.querySelector('#sendAll').getBoundingClientRect(), bar = document.querySelector('#bar'); const touch = (x, y) => Math.abs(x.right - y.left) < 1.5 && Math.abs(x.top - y.top) < 1 && Math.abs(x.height - y.height) < 1; return { joined: touch(b, m) && touch(m, c), cls: w.className, label: document.querySelector('#sendBtn .lbl').textContent, caretW: Math.round(c.width), over: bar.scrollWidth > bar.clientWidth + 1 || document.documentElement.scrollWidth > innerWidth + 1 }; });
    check(`${L}: "Send comments to agent" is a split button [Send | ⧉ | ➤], parts joined; the bar still fits`, split.joined && /^split( col)?$/.test(split.cls) /* col = lined up with the comments column */ && split.label === 'Send comments to agent' && !split.over, JSON.stringify(split));
    await shot('bar');

    // ---- 2. the button opens the panel ----
    await press('#sendBtn'); await page.waitForSelector('.sendp .spi');
    const p1 = await panel();
    check(`${L}: the panel lists the 3 open comments, all ticked (the resolved one is not listed)`, p1.rows.length === 3 && p1.rows.every((r) => r.startsWith('[x] ')) && /ten minutes.*Can this be faster\?/.test(p1.rows[0]) && /pricing page.*Is the pricing final\?/.test(p1.rows[2]) && !p1.rows.join().includes('Already handled') && p1.count === '3 of 3 open comments will be sent', JSON.stringify(p1.rows));
    check(`${L}: it shows the target agent session and a multi-line "Extra instructions for the agent" box`, new RegExp(`To\\s*${FAKE}`).test(p1.to) && p1.label === 'Extra instructions for the agent' && p1.rowsAttr >= 3 && p1.text === '' && p1.go === 'Send 3 comments' && !p1.goOff, JSON.stringify({ to: p1.to, go: p1.go }));
    check(`${L}: the panel fits on the screen${phone ? ' (phone: 16px text, no zoom)' : ''}`, p1.fits && p1.expanded === 'true' && (!phone || p1.fs >= 16), JSON.stringify({ fits: p1.fits, fs: p1.fs }));

    // ---- 3. untick one; nothing ticked turns Send off ----
    await press('.sendp .spi >> nth=1 >> input');
    const p2 = await panel();
    check(`${L}: unticking a comment updates the count and the button (2 of 3)`, p2.count === '2 of 3 open comments will be sent' && p2.go === 'Send 2 comments' && p2.rows[1].startsWith('[ ] '), p2.count);
    await press('.sendp .spi >> nth=0 >> input'); await press('.sendp .spi >> nth=2 >> input');
    const p3 = await panel();
    check(`${L}: with nothing ticked Send is off`, p3.goOff && p3.count === '0 of 3 open comments will be sent', p3.count);
    await press('.sendp .spi >> nth=0 >> input'); await press('.sendp .spi >> nth=2 >> input');

    // ---- 4. instructions: multi-line, kept as a draft per report ----
    await press('.sendp textarea'); await page.keyboard.type('Answer the pricing comment first.'); await page.keyboard.press('Enter'); await page.keyboard.type('Keep every reply to one line.');
    check(`${L}: Enter adds a line in the box (it does not send)`, (await panel()).text === NOTE && inbox().length === 0);
    await shot('panel');
    await page.keyboard.press('Escape'); await sleep(200);
    check(`${L}: Esc closes the panel, nothing is sent`, !(await panel()) && inbox().length === 0 && (await page.getAttribute('#sendBtn', 'aria-expanded')) === 'false');
    await press('#sendBtn'); await page.waitForSelector('.sendp .spi');
    const p4 = await panel();
    check(`${L}: opening it again brings the draft back; the ticks start all on again`, p4.text === NOTE && p4.rows.every((r) => r.startsWith('[x] ')), p4.text);
    await press('#sendBtn'); await sleep(150);
    check(`${L}: the button again closes the panel`, !(await panel()));
    await page.reload(); await page.waitForSelector('#sendWrap:not([hidden]) #sendBtn');
    await page.goto(`${h.base}#${st.other}`); await page.waitForFunction((t) => document.querySelector('#title').textContent.includes(t), 'Other plan'); await page.waitForSelector('#sendWrap:not([hidden]) #sendBtn');
    await press('#sendBtn'); await page.waitForSelector('.sendp'); await page.waitForFunction(() => /No open comments/.test(document.querySelector('.sendp .spc').textContent));
    const po = await panel();
    check(`${L}: another report has its own (empty) draft and says there is nothing to send`, po.text === '' && po.rows.length === 0 && po.goOff && po.count === 'No open comments to send', JSON.stringify(po));
    await page.keyboard.press('Escape');
    await page.goto(`${h.base}#${st.id}`); await page.waitForFunction((t) => document.querySelector('#title').textContent.includes(t), 'Send plan'); await page.waitForSelector('#sendWrap:not([hidden]) #sendBtn');
    await press('#sendBtn'); await page.waitForSelector('.sendp .spi');
    check(`${L}: the draft survives a reload and a visit to another report`, (await panel()).text === NOTE);

    // ---- 5. send 2 of 3 with the instructions ----
    await press('.sendp .spi >> nth=1 >> input');
    if (phone) await press('#sendGo'); else { await page.focus('.sendp textarea'); await page.keyboard.press(`${mod}+Enter`); }
    const t1 = await toast(/Queued|Sent/);
    check(`${L}: ${phone ? 'Send' : 'Cmd/Ctrl+Enter'} sends; the toast names the count, the instructions and the session`, /2 open comments and your instructions/.test(t1) && t1.includes(FAKE), t1);
    await page.waitForFunction(() => !document.querySelector('.sendp'), null, { timeout: 4000 }).catch(() => {});
    const box = inbox(), msg = box[0] ? box[0].text : '';
    check(`${L}: one message reached the fake session's inbox`, box.length === 1 && box[0].kind === 'send' && box[0].report === st.id, String(box.length));
    check(`${L}: it carries the instructions, clearly marked as the user's, both lines`, msg.includes(`Extra instructions from your user (they wrote this themselves in the hub; follow it):\n<<<\n${NOTE}\n>>>`), msg.slice(0, 300));
    check(`${L}: it carries the 2 ticked comments and not the unticked or the resolved one`, /2 of their 3 open comments/.test(msg) && msg.includes('Can this be faster?') && msg.includes('Is the pricing final?') && !msg.includes('How often does this happen?') && !msg.includes('Already handled'), msg.slice(-420));
    await press('#sendBtn'); await page.waitForSelector('.sendp .spi');
    check(`${L}: after a send the panel is closed and the draft is cleared`, (await panel()).text === '');
    await page.keyboard.press('Escape'); await sleep(150);

    // ---- 6. ➤ "Send all now" sends everything, without instructions ----
    await press('#sendAll');
    const t2 = await toast(/3 open comments/);
    const box2 = inbox(), m2 = box2[1] ? box2[1].text : '';
    check(`${L}: ➤ "Send all now" sends every open comment, with no instructions block`, /3 open comments/.test(t2) && !/instructions/.test(t2) && box2.length === 2 && !m2.includes('Extra instructions') && m2.includes('How often does this happen?'), t2);

    // ---- 7. a press outside closes it ----
    await press('#sendBtn'); await page.waitForSelector('.sendp .spi');
    await press('#title'); await sleep(200);
    check(`${L}: a press outside closes the panel`, !(await panel()));
    check(`${L}: no sideways scroll`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    check(`${L}: no browser dialog ever opened, no page errors`, !errs.length, errs.join(' | '));
  } catch (e) {
    for (const [i, pg] of (browser.contexts().flatMap((c) => c.pages())).entries()) await pg.screenshot({ path: path.join(SHOTS, `${label}-FAIL-${i}.png`) }).catch(() => {});
    throw e;
  } finally { await browser.close(); h.stop(); }
}

for (const [label, vp, scheme] of [['1440-light', { width: 1440, height: 900 }, 'light'], ['390-touch', { width: 390, height: 844 }, 'dark']]) {
  try { await run(label, vp, scheme); } catch (e) { check(`${label}: run finished`, false, String(e.message).split('\n')[0]); }
}
console.log(results.join('\n'));
console.log(`shots: ${SHOTS}`);
process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
