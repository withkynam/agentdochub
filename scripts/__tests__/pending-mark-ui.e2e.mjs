// Real-browser check: while the new-comment box is open, the selected text stays marked in the report. Not part of `node --test`.
//   PLAYWRIGHT=<path to playwright> node scripts/__tests__/pending-mark-ui.e2e.mjs [shotDir]      (ONLY=1440|2400|390 to run one)
// Real clicks, taps and keys; page.evaluate only READS (CSS.highlights, classes). Temp store + scratch hub on a free port.
// Isolation: HOME is a temp dir and PATH has no `claude`, so no real session is ever found or tagged.
// Each check is tagged P<n> = the row in ledgers/pending-mark.md.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import './tmp-clean.mjs';

const require = createRequire(import.meta.url);
let chromium; try { ({ chromium } = require(process.env.PLAYWRIGHT || 'playwright')); } catch { console.error('Playwright not found: set PLAYWRIGHT=<path to the playwright package>'); process.exit(2); }
const here = path.dirname(fileURLToPath(import.meta.url)), S = path.join(here, '..');
const SHOTS = process.argv[2] || path.join(os.tmpdir(), 'pending-mark-shots');
fs.mkdirSync(SHOTS, { recursive: true });
const { startHub } = await import('./hub-proc.mjs');
const results = [];
const check = (name, ok, extra = '') => { results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' - ' + extra : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pending-mark-'));
const bin = path.join(tmp, 'bin'); fs.mkdirSync(bin); fs.mkdirSync(path.join(tmp, 'home'));
fs.symlinkSync(process.execPath, path.join(bin, 'node'));
const env = { HOME: path.join(tmp, 'home'), PATH: `${bin}:/usr/bin:/bin`, REPORT_TZ: 'UTC', REPORT_NO_AUTOSTART: '1', REPORT_TEAM_SYNC: 'off', REPORT_TEAM_GH: 'off', REPORT_TEAM_AGENTS: 'off', REPORT_DELIVER_ALLOW: 'fake-pending-lane (no such session)' };

function png(file, w, h, [r, g, b]) {
  const T = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; T[n] = c >>> 0; }
  const crc = (x) => { let c = 0xffffffff; for (const y of x) c = T[(c ^ y) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t, 'latin1'), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const raw = Buffer.alloc((w * 3 + 1) * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = y * (w * 3 + 1) + 1 + x * 3; raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; }
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 2;
  fs.writeFileSync(file, Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ih), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}

const dir = path.join(tmp, 'store'), src = path.join(tmp, 'src'); fs.mkdirSync(src);
png(path.join(src, 'wide.png'), 900, 360, [80, 140, 210]);
fs.writeFileSync(path.join(src, 'report.md'), `# Pending mark\n\n\`\`\`tldr\nUpdated 10:00 UTC. Select words and press Comment.\n\`\`\`\n\n## Plan\n\nWe Move the folders first and rename them after.\n\nThe second paragraph has an existing thread on it.\n\n![Wide dashboard](wide.png)\n\n${Array.from({ length: 20 }, (_, i) => `Filler ${i} keeps the page long.`).join('\n\n')}\n`);
const e = { ...process.env, ...env, REPORT_HUB_DIR: dir };
const add = spawnSync('node', [path.join(S, 'hub.mjs'), 'add', path.join(src, 'report.md'), '--author', 'fake-pending-lane (no such session)'], { env: e, encoding: 'utf8' });
const hub = JSON.parse(fs.readFileSync(path.join(dir, 'hub.json'), 'utf8'));
const id = (hub.reports || []).map((r) => r.id).find((x) => x) || '';
if (!id) { console.error('add failed', add.stdout, add.stderr); process.exit(1); }
const { applyToFile } = await import(path.join(S, 'comments-store.mjs'));
applyToFile(path.join(dir, 'reports', id, 'comments.json'), { op: 'add', anchor: { quote: 'The second paragraph has an existing thread' }, text: 'Existing thread', author: 'you' });

const VIEWS = [
  { tag: '1440', viewport: { width: 1440, height: 900 }, scheme: 'light', phone: false },
  { tag: '2400', viewport: { width: 2400, height: 1350 }, scheme: 'dark', phone: false },
  { tag: '390', viewport: { width: 390, height: 844 }, scheme: 'light', phone: true },
].filter((v) => !process.env.ONLY || v.tag === process.env.ONLY);

const browser = await chromium.launch();
const h = await startHub(S, { ...process.env, ...env, REPORT_HUB_DIR: dir });
try {
  for (const v of VIEWS) {
    const ctx = await browser.newContext({ viewport: v.viewport, colorScheme: v.scheme, hasTouch: v.phone, isMobile: v.phone, deviceScaleFactor: v.phone ? 2 : 1 });
    const page = await ctx.newPage(); page.setDefaultTimeout(6000);
    const errs = [], dialogs = []; page.on('pageerror', (x) => errs.push(x.message)); page.on('dialog', (d) => { dialogs.push(d.message()); d.dismiss().catch(() => {}); });
    const T = (n) => `${v.tag} ${n}`, shot = (n) => page.screenshot({ path: path.join(SHOTS, `${v.tag}-${n}.png`) });
    const tap = (l) => (v.phone ? l.tap() : l.click());
    await page.goto(`${h.base}#${id}`); await sleep(2500);
    const F = page.frames().find((x) => x.url().includes(`/r/${id}/`)); if (!F) { check(T('P0 report opens'), false); continue; }
    const L = (s) => F.locator(s);
    // reads only: the text under the pending highlight, and whether a block carries the pending outline
    const pend = () => F.evaluate(() => { const h = window.CSS && CSS.highlights && CSS.highlights.get('cm-pending'); if (!h) return ''; let s = ''; h.forEach((r) => { s += r.toString(); }); return s; });
    const pendBlk = () => F.evaluate(() => document.querySelectorAll('.cm-pend-blk').length);
    const sheetOpen = async () => { const b = await L('#closeSheet').boundingBox().catch(() => null); return !!b && b.y >= 0 && b.y < v.viewport.height; };
    const closeSheet = async () => { if (v.phone && (await sheetOpen())) { await tap(L('#closeSheet')); await sleep(500); } };
    const selectWord = async (loc, word) => { await loc.scrollIntoViewIfNeeded(); const bb = await loc.evaluate((el, w) => { const tn = [...el.childNodes].find((n) => n.nodeType === 3 && n.nodeValue.includes(w)); const r = document.createRange(), i = tn.nodeValue.indexOf(w); r.setStart(tn, i); r.setEnd(tn, i + w.length); const b = r.getBoundingClientRect(), o = el.getBoundingClientRect(); return { x: b.left - o.left + b.width / 2, y: b.top - o.top + b.height / 2 }; }, word); await loc.dblclick({ position: bb }); await sleep(500); };
    const startComment = async () => { await tap(L('#selbar #cbtn').or(L('#cbtn:visible')).first()); await sleep(600); };
    const para = L('#doc p').filter({ hasText: 'We Move the folders' }).first();
    const step = async (n, fn) => { try { await fn(); } catch (x) { check(T(`${n} (threw)`), false, String(x.message).split('\n')[0].slice(0, 140)); await shot(`${n}-threw`).catch(() => {}); await page.keyboard.press('Escape').catch(() => {}); await closeSheet().catch(() => {}); } };

    await step('P1', async () => { // select "Move" -> Comment -> box open, "Move" stays marked
      await selectWord(para, 'Move'); await startComment();
      const ta = L('#composer textarea'); check(T('P1 comment box opens'), await ta.isVisible());
      await ta.fill('Why move first?'); // typing moves focus into the box: the mark must stay
      check(T('P1 selected text stays marked while writing'), (await pend()) === 'Move', JSON.stringify(await pend()));
      if (v.phone) await tap(L('#closeSheet')).then(() => sleep(500)); // peek: the report with the mark, the draft is kept
      await para.scrollIntoViewIfNeeded(); await shot('p1-pending');
      check(T('P1 browser selection is gone (the mark is ours)'), await F.evaluate(() => getSelection().isCollapsed || !getSelection().toString()));
    });
    await step('P2', async () => { // Cancel removes the mark
      if (v.phone && !(await sheetOpen())) { await tap(L('#cfab:visible, #cmtBtn:visible').first()); await sleep(600); }
      await tap(L('#composer button:text-is("Cancel")')); await sleep(300);
      check(T('P2 Cancel removes the mark'), (await pend()) === '' && (await L('#composer').isHidden()));
      await closeSheet();
    });
    await step('P3', async () => { // Esc removes the mark
      await selectWord(para, 'folders'); await startComment();
      check(T('P3 mark on "folders"'), (await pend()) === 'folders', JSON.stringify(await pend()));
      await L('#composer textarea').press('Escape'); await sleep(300);
      check(T('P3 Esc removes the mark'), (await pend()) === '');
      await closeSheet();
    });
    await step('P4', async () => { // Comment turns it into the real anchor
      const w = { 1440: 'rename', 2400: 'them', 390: 'after' }[v.tag]; // one store for all widths: a new word each time
      await selectWord(para, w); await startComment();
      await L('#composer textarea').fill('Change this?'); await tap(L('#composer button.pri')); await sleep(1200);
      check(T('P4 after Comment the pending mark is gone'), (await pend()) === '');
      check(T('P4 the real anchor marks the same word'), (await L('#doc mark.cm').filter({ hasText: new RegExp(`^${w}$`) }).count()) === 1);
      await closeSheet(); await para.scrollIntoViewIfNeeded(); await shot('p4-anchored');
    });
    // with the thread panel open (expanded thread). Desktop only: on a phone the panel covers the whole screen, so no
    // report text can be selected until Back.
    if (!v.phone) await step('P5', async () => {
      const th = L('#threads .th:visible:not(.collapsed)').first(); await th.scrollIntoViewIfNeeded(); if (!v.phone) await th.hover();
      await tap(th.locator('.xpb')); await sleep(600); check(T('P5 thread panel open'), await L('.tp-card').isVisible());
      await closeSheet();
      await selectWord(para, 'first'); await startComment();
      check(T('P5 mark stays with the thread panel open'), (await pend()) === 'first', JSON.stringify(await pend()));
      check(T('P5 the comment box shows over the panel'), await L('#composer textarea').isVisible());
      await L('#composer textarea').fill('x');
      await para.scrollIntoViewIfNeeded(); await shot('p5-panel');
      await tap(L('#composer button:text-is("Cancel")')); await sleep(300);
      check(T('P5 Cancel clears it'), (await pend()) === '');
      check(T('P5 the panel is still open after Cancel'), await L('.tp-card').isVisible());
      await page.keyboard.press('Escape'); await sleep(400);
    });
    await step('P6', async () => { // a block comment (image) gets a dashed outline while the box is open
      const fig = L('#doc img[alt="Wide dashboard"]'); await fig.scrollIntoViewIfNeeded();
      const host = L('.blk-host').filter({ has: F.locator('img[alt="Wide dashboard"]') }).first();
      if (!v.phone) await host.hover();
      await tap(host.locator('.blk-c').first()); await sleep(600);
      check(T('P6 block outlined while writing'), (await pendBlk()) === 1);
      if (v.phone) { await tap(L('#closeSheet')); await sleep(500); await fig.scrollIntoViewIfNeeded(); }
      await shot('p6-block');
      if (v.phone) { await tap(L('#cfab:visible, #cmtBtn:visible').first()); await sleep(600); }
      await tap(L('#composer button:text-is("Cancel")')); await sleep(300);
      check(T('P6 Cancel clears the outline'), (await pendBlk()) === 0);
      await closeSheet();
    });
    check(T('P7 no browser pop-ups'), dialogs.length === 0, dialogs.join(' | '));
    check(T('P7 no page errors'), errs.length === 0, errs.slice(0, 3).join(' | '));
    await ctx.close();
  }
} finally { h.stop(); await browser.close(); }

console.log(results.join('\n'));
const fails = results.filter((x) => x.startsWith('FAIL'));
console.log(`\n${results.length - fails.length}/${results.length} passed`);
process.exit(fails.length ? 1 : 0);
