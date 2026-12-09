// Real-browser check of the report image layouts and the one shared viewer. Not part of `node --test`.
//   PLAYWRIGHT=<path to playwright> node scripts/__tests__/images-ui.e2e.mjs [shotDir]      (ONLY=1440|2400|390 to run one)
// Real clicks, taps and keys (page.evaluate only READS sizes / state, never acts for the user).
// Temp store + scratch hub on a free port; no agent session is ever reached (deliveries are limited to a fake name).
// Each check is tagged R<n> = the row in ledgers/images.md.
import fs from 'node:fs';
import os from 'node:os';
import './tmp-clean.mjs'; // removes this run's temp dirs on exit
import zlib from 'node:zlib';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
let chromium; try { ({ chromium } = require(process.env.PLAYWRIGHT || 'playwright')); } catch { console.error('Playwright not found: set PLAYWRIGHT=<path to the playwright package>'); process.exit(2); }
const here = path.dirname(fileURLToPath(import.meta.url)), S = path.join(here, '..');
const SHOTS = process.argv[2] || path.join(os.tmpdir(), 'images-shots');
fs.mkdirSync(SHOTS, { recursive: true });
const { startHub } = await import('./hub-proc.mjs');
const results = [];
const check = (name, ok, extra = '') => { results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' - ' + extra : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- fixtures: real PNG files (a coloured field with a darker frame and a diagonal band, so each one looks different) ----
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc = (b) => { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type, 'latin1'), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
function png(file, w, h, [r, g, b]) {
  const row = w * 3 + 1, raw = Buffer.alloc(row * h), f = Math.max(6, Math.round(Math.min(w, h) / 40));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const edge = x < f || y < f || x >= w - f || y >= h - f, band = Math.abs(x * h - y * w) < f * Math.max(w, h), k = edge ? 0.45 : band ? 0.75 : 1, o = y * row + 1 + x * 3;
    raw[o] = r * k; raw[o + 1] = g * k; raw[o + 2] = b * k;
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  fs.writeFileSync(file, Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}
const FILLER = (n, from = 1) => Array.from({ length: n }, (_, i) => `Filler paragraph ${from + i} keeps the page long enough to scroll.`).join('\n\n');
const MD = `# Image layouts

\`\`\`tldr
Every image fits its place. Click any image to open the viewer.
\`\`\`

## Alone

![Wide dashboard](wide.png)

![Phone screen](phone.png)

## Small

The icon ![tiny icon](small.png) sits in a sentence.

- Step one ![list shot](list.png)

| Screen | Shot |
|---|---|
| Home | ![cell shot](cell.png) |

See [the linked screenshot](linked.png) and [a lost file](lost.png) for details.

## Pair

\`\`\`images pair
![Before](before.png)
![After](after.png)
\`\`\`

${FILLER(6)}

## Gallery

\`\`\`images gallery
![Gallery one](gal1.png)
![Gallery two](gal2.png)
![Gallery three](gal3.png)
![Gallery four](gal4.png)
![Gallery five](gal5.png)
\`\`\`

## Collapsed

\`\`\`images collapsed Old screens
![Old one](old1.png)
![Old two](old2.png)
![Old three](old3.png)
\`\`\`

${FILLER(12, 7)}
`;
// the viewer's list, in page order (the comment attachment comes last)
const ORDER = ['Wide dashboard', 'Phone screen', 'tiny icon', 'list shot', 'cell shot', 'the linked screenshot', 'a lost file', 'Before', 'After', 'Gallery one', 'Gallery two', 'Gallery three', 'Gallery four', 'Gallery five', 'Old one', 'Old two', 'Old three', 'comment-shot.png'];
const N = ORDER.length;

function store() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'imgui-')), src = fs.mkdtempSync(path.join(os.tmpdir(), 'imgui-src-'));
  const sizes = { wide: [1600, 900, [70, 120, 220]], phone: [390, 844, [40, 160, 120]], small: [300, 200, [220, 150, 40]], list: [800, 600, [150, 90, 200]], cell: [1200, 800, [200, 80, 90]], linked: [1000, 700, [60, 170, 190]],
    before: [1200, 800, [190, 70, 70]], after: [1200, 800, [60, 160, 90]], gal1: [800, 600, [80, 110, 200]], gal2: [800, 600, [200, 120, 60]], gal3: [600, 800, [120, 180, 80]], gal4: [1200, 500, [180, 80, 160]], gal5: [800, 600, [90, 170, 170]],
    old1: [800, 600, [130, 130, 130]], old2: [800, 600, [160, 140, 100]], old3: [800, 600, [100, 140, 160]] };
  for (const [k, [w, h, c]] of Object.entries(sizes)) png(path.join(src, `${k}.png`), w, h, c);
  fs.writeFileSync(path.join(src, 'report.md'), MD);
  const env = { ...process.env, REPORT_HUB_DIR: dir, REPORT_TZ: 'UTC', REPORT_NO_AUTOSTART: '1', REPORT_TEAM_SYNC: 'off', REPORT_TEAM_GH: 'off', REPORT_TEAM_AGENTS: 'off', REPORT_DELIVER_ALLOW: 'fake-images-lane (no such session)' };
  const add = spawnSync('node', [path.join(S, 'hub.mjs'), 'add', path.join(src, 'report.md'), '--author', 'fake-images-lane (no such session)'], { env, encoding: 'utf8' });
  const id = (add.stdout.match(/^added (\S+)/m) || [])[1];
  if (!id) throw new Error(`hub.mjs add failed: ${add.stderr}`);
  return { dir, src, env, id, lint: add.stderr };
}

async function run(label, viewport, scheme) {
  const L = label, phone = viewport.width < 900;
  const st = store();
  const rdir = path.join(st.dir, 'reports', st.id);
  // R17: the lint, through the real add command
  check(`${L} R17: add warns that the phone screenshot is tall and alone (and nothing else about images)`, /image is tall \(390x844\) but sits alone at full width/.test(st.lint) && !/images in a row/.test(st.lint) && (st.lint.match(/lint .*image is/g) || []).length === 1, st.lint.trim().split('\n').filter((l) => /image/.test(l)).join(' | '));
  check(`${L} R18: the linked image was copied into the report`, fs.existsSync(path.join(rdir, 'assets', 'linked.png')) && /\[the linked screenshot\]\(assets\/linked\.png\)/.test(fs.readFileSync(path.join(rdir, 'report.md'), 'utf8')));
  // a comment with an image attachment (the file sits where an upload would put it)
  fs.mkdirSync(path.join(rdir, 'assets', 'att'), { recursive: true });
  png(path.join(rdir, 'assets', 'att', '0123456789abcdef.png'), 640, 400, [230, 200, 60]);
  const { applyToFile: addComment } = await import(path.join(S, 'comments-store.mjs'));
  addComment(path.join(rdir, 'comments.json'), { op: 'add', anchor: { quote: 'Every image fits its place.' }, text: 'Seeded comment with a picture', author: 'you', files: [{ path: 'assets/att/0123456789abcdef.png', name: 'comment-shot.png', size: 1000, type: 'image/png' }] });
  const h = await startHub(S, st.env);
  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext({ viewport, colorScheme: scheme, hasTouch: phone, isMobile: phone });
    const page = await ctx.newPage(); page.setDefaultTimeout(8000);
    const errs = []; page.on('pageerror', (e) => errs.push(e.message));
    page.on('dialog', (d) => { errs.push(`browser dialog: ${d.message()}`); d.dismiss().catch(() => {}); });
    let popups = 0; ctx.on('page', () => { popups++; });
    const url = `${h.base}r/${st.id}/`;
    await page.goto(url); await page.waitForSelector('.imgs-gallery img');
    await page.waitForFunction(() => [...document.querySelectorAll('#doc figure.media img, #doc img.mprev, #doc .imgs-pair img')].every((i) => i.complete && i.naturalWidth > 0));
    const act = (loc) => (phone ? loc.tap() : loc.click());
    const box = (sel) => page.evaluate((s) => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, r: r.right, b: r.bottom }; }, sel);
    const colW = await page.evaluate(() => { const d = document.querySelector('#doc'), cs = getComputedStyle(d); return d.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight); });
    const cap = () => page.textContent('#mlb .mcap').catch(() => '');
    const viewerOpen = () => page.locator('#mlb').count().then((n) => n === 1);
    const waitOpen = () => page.waitForSelector('#mlb .mstage > *', { timeout: 4000 }).then(() => true).catch(() => false);
    const closeViewer = async () => { if (phone) await page.locator('#mlb .mclose').tap(); else await page.keyboard.press('Escape'); await page.waitForSelector('#mlb', { state: 'detached', timeout: 3000 }).catch(() => {}); };
    const sy = () => page.evaluate(() => Math.round(scrollY));

    // ---- sizes by position ----
    const wide = await box('#doc figure.media img[alt="Wide dashboard"]');
    check(`${L} R1: an image alone on its line fills the column`, wide && Math.abs(wide.w - colW) <= 2, `img ${wide && Math.round(wide.w)} px, column ${Math.round(colW)} px`);
    const tall = await box('#doc figure.media img[alt="Phone screen"]');
    const maxH = Math.min(viewport.height * 0.8, 720);
    check(`${L} R2: a tall phone screenshot alone keeps its shape (not stretched), centred`, tall && tall.h <= maxH + 1 && tall.w < colW * (phone ? 0.95 : 0.75) &&Math.abs((tall.x + tall.w / 2) - (wide.x + wide.w / 2)) <= 2 && Math.abs(tall.w / tall.h - 390 / 844) < 0.01, `${tall && Math.round(tall.w)}x${tall && Math.round(tall.h)}`);
    for (const [name, alt] of [['sentence', 'tiny icon'], ['list item', 'list shot'], ['table cell', 'cell shot']]) {
      const b = await box(`#doc img[alt="${alt}"]`);
      check(`${L} R3: an image in a ${name} is a small preview (96 px tall at most)`, b && b.h <= 97 && b.h >= 40 && b.w <= 161, `${b && Math.round(b.w)}x${b && Math.round(b.h)}`);
    }
    await page.locator('#alone').scrollIntoViewIfNeeded(); await sleep(150);
    await page.screenshot({ path: path.join(SHOTS, `${L}-alone-small.png`) });

    // ---- pair ----
    await page.locator('.imgs-pair').scrollIntoViewIfNeeded(); await sleep(150);
    const p1 = await box('.imgs-pair figure:nth-child(1) img'), p2 = await box('.imgs-pair figure:nth-child(2) img');
    const labels = await page.evaluate(() => [...document.querySelectorAll('.imgs-pair figcaption')].map((c) => ({ t: c.textContent, above: c.getBoundingClientRect().bottom <= c.parentNode.querySelector('img').getBoundingClientRect().top + 1, vis: c.getBoundingClientRect().height > 0 })));
    const labelsOk = labels.length === 2 && labels[0].t === 'Before' && labels[1].t === 'After' && labels.every((l) => l.above && l.vis);
    if (phone) check(`${L} R4: the pair stacks on a phone, a label above each image`, p1 && p2 && p2.y >= p1.b && Math.abs(p1.x - p2.x) <= 1 && p1.w <= colW + 1 && labelsOk, JSON.stringify({ p1, p2 }));
    else check(`${L} R4: the pair sits side by side, a label above each image`, p1 && p2 && Math.abs(p1.y - p2.y) <= 1 && p2.x >= p1.r + 8 && Math.abs(p1.w - p2.w) <= 1 && p2.r <= wide.r + 1 && labelsOk, JSON.stringify({ p1, p2 }));
    await page.screenshot({ path: path.join(SHOTS, `${L}-pair.png`) });

    // ---- gallery ----
    await page.locator('.imgs-gallery').first().scrollIntoViewIfNeeded(); await sleep(150);
    const gal = await page.evaluate(() => [...document.querySelectorAll('#gallery ~ .imgs-gallery img')].slice(0, 5).map((i) => { const r = i.getBoundingClientRect(); return { y: Math.round(r.top), h: Math.round(r.height), w: Math.round(r.width), r: r.right }; }));
    const th = phone ? 96 : 120, rows = new Set(gal.map((g) => g.y)).size;
    // 5 thumbnails need about 840 px: one row when the column is that wide, else they wrap inside it
    check(`${L} R5: the gallery is a row of ${th} px thumbnails that wraps inside the column`, gal.length === 5 && gal.every((g) => g.h === th && g.w > 30 && g.r <= wide.r + 1) && (colW < 800 ? rows >= 2 : rows === 1), `${rows} row(s), column ${Math.round(colW)} px ${JSON.stringify(gal)}`);
    const galCaps = await page.evaluate(() => [...document.querySelectorAll('.imgs-gallery figure')].slice(0, 5).every((f) => { const c = f.querySelector('figcaption'), i = f.querySelector('img'); return c && c.getBoundingClientRect().top >= i.getBoundingClientRect().bottom - 1 && c.getBoundingClientRect().width <= i.getBoundingClientRect().width + 1; }));
    check(`${L} R5b: each thumbnail has its label under it, no wider than the picture`, galCaps);

    // ---- collapsed ----
    const sum = page.locator('details.imgs-collapsed > summary');
    const sumText = (await sum.textContent()).trim();
    const hidden0 = await page.locator('details.imgs-collapsed img').first().isHidden();
    check(`${L} R6: the collapsed strip reads "3 images" + its title and hides the pictures`, /^3 images\s*Old screens$/.test(sumText.replace(/\s+/g, ' ')) && hidden0, sumText);
    const sb = await box('details.imgs-collapsed > summary');
    check(`${L} R6b: the strip is at least 44 px tall (easy to tap)`, sb && sb.h >= 44, `${sb && sb.h}`);
    await page.screenshot({ path: path.join(SHOTS, `${L}-gallery-collapsed.png`) });

    // ---- the viewer: opened from every kind of image ----
    // R13 first, while the strip is still closed: its pictures are already in the list
    await page.locator('#doc img[alt="Gallery five"]').scrollIntoViewIfNeeded();
    const y0 = await sy();
    await act(page.locator('#doc img[alt="Gallery five"]')); await waitOpen();
    check(`${L} R7 gallery: a click opens the viewer on that image`, (await cap()).startsWith('Gallery five') && (await cap()).includes(`14 / ${N}`), await cap());
    if (phone) await page.locator('#mlb .mnext').tap(); else await page.keyboard.press('ArrowRight');
    await sleep(120);
    check(`${L} R13: › goes on into the closed "3 images" strip`, (await cap()).startsWith('Old one') && (await cap()).includes(`15 / ${N}`), await cap());
    await page.screenshot({ path: path.join(SHOTS, `${L}-viewer.png`) });
    await closeViewer();
    check(`${L} R9: closing (${phone ? '×' : 'Esc'}) returns to the same scroll position`, !(await viewerOpen()) && (await sy()) === y0 && y0 > 200, `before ${y0}, after ${await sy()}`);
    check(`${L} R9b: the strip is still closed after stepping through it`, await page.locator('details.imgs-collapsed img').first().isHidden());

    // open the strip, then click a picture inside it
    await act(sum); await sleep(250);
    check(`${L} R6c: a ${phone ? 'tap' : 'click'} on the strip shows its thumbnails`, await page.locator('#doc img[alt="Old two"]').isVisible());
    await page.screenshot({ path: path.join(SHOTS, `${L}-collapsed-open.png`) });
    for (const [kind, alt, idx] of [['collapsed', 'Old two', 16], ['pair', 'After', 9], ['table cell', 'cell shot', 5], ['list item', 'list shot', 4], ['sentence', 'tiny icon', 3], ['alone', 'Wide dashboard', 1]]) {
      const im = page.locator(`#doc img[alt="${alt}"]`);
      await im.scrollIntoViewIfNeeded(); await sleep(80);
      const y = await sy();
      await act(im); const ok = await waitOpen(); const c = await cap();
      await closeViewer();
      check(`${L} R7 ${kind}: opens the viewer at ${idx} / ${N}, and closing keeps the scroll position`, ok && c.startsWith(alt) && c.includes(`${idx} / ${N}`) && (await sy()) === y, `${c} | scroll ${y} -> ${await sy()}`);
    }

    // ---- a link to an image ----
    const link = page.locator('#doc a', { hasText: 'the linked screenshot' });
    await link.scrollIntoViewIfNeeded(); const yl = await sy();
    await act(link); const lo = await waitOpen(); const lc = await cap();
    const shown = await page.evaluate(() => { const i = document.querySelector('#mlb .mstage img'); return !!(i && /assets\/linked\.png$/.test(i.getAttribute('src'))); });
    check(`${L} R8: a link to an image opens the viewer (same page, no new tab)`, lo && shown && lc.startsWith('the linked screenshot') && lc.includes(`6 / ${N}`) && page.url() === url && popups === 0, `${lc} | url ${page.url()} | new tabs ${popups}`);
    // the next one is a link to a file that does not exist: a plain fix-it line, not a broken picture
    if (phone) await page.locator('#mlb .mnext').tap(); else await page.locator('#mlb .mnext').click();
    const miss = await page.waitForSelector('#mlb .mmiss', { timeout: 4000 }).then((e) => e.textContent()).catch(() => '');
    check(`${L} R12: a link to a missing image shows a fix-it line in the viewer`, /This file is missing: a lost file\. Attach it again, or ask the agent to re-add it\./.test(miss), miss);
    await page.screenshot({ path: path.join(SHOTS, `${L}-viewer-missing.png`) });
    await closeViewer();
    check(`${L} R8b: after the link, closing keeps the scroll position and the page`, (await sy()) === yl && page.url() === url);

    // ---- ‹ › through ALL images, in page order ----
    await page.locator('#doc img[alt="Wide dashboard"]').scrollIntoViewIfNeeded(); const y1 = await sy();
    await act(page.locator('#doc img[alt="Wide dashboard"]')); await waitOpen();
    const seen = [(await cap()).split('  ·  ')[0]];
    for (let i = 1; i < N; i++) {
      if (phone) await page.locator('#mlb .mnext').tap(); else if (i % 2) await page.locator('#mlb .mnext').click(); else await page.keyboard.press('ArrowRight');
      await page.waitForFunction((k) => (document.querySelector('#mlb .mcap') || {}).textContent.includes(`${k} / `), i + 1, { timeout: 3000 }).catch(() => {});
      seen.push((await cap()).split('  ·  ')[0]);
    }
    check(`${L} R10: › steps through all ${N} images in page order (body, table, link, pair, gallery, collapsed, comment)`, JSON.stringify(seen) === JSON.stringify(ORDER), seen.join(' > '));
    if (phone) await page.locator('#mlb .mnext').tap(); else await page.locator('#mlb .mnext').click();
    await sleep(120);
    const wrap = await cap();
    if (phone) await page.locator('#mlb .mprev').tap(); else await page.keyboard.press('ArrowLeft');
    await sleep(120);
    check(`${L} R10b: › after the last goes to the first, ‹ goes back to the last`, wrap.startsWith('Wide dashboard') && (await cap()).startsWith('comment-shot.png'), `${wrap} | ${await cap()}`);
    await closeViewer();
    check(`${L} R10c: after the full tour, closing is back at the same scroll position`, (await sy()) === y1, `${y1} -> ${await sy()}`);

    // ---- a comment attachment ----
    // phone: the comments live in a sheet that is off screen until "Comments" is tapped
    if (phone || !(await page.locator('.mthumb').first().isVisible().catch(() => false))) { await act(page.locator('#cmtBtn')); await sleep(500); }
    const thumb = page.locator('.mthumb:visible').first();
    const tv = await thumb.isVisible().catch(() => false);
    await page.screenshot({ path: path.join(SHOTS, `${L}-comment-thumb.png`) });
    if (tv) { await act(thumb); await waitOpen(); }
    const tc = await cap();
    check(`${L} R11: a comment attachment opens the same viewer, as the last of ${N}`, tv && tc.startsWith('comment-shot.png') && tc.includes(`${N} / ${N}`) && (await page.locator('#mlb').count()) === 1, tc);
    if (phone) await page.locator('#mlb .mprev').tap(); else await page.locator('#mlb .mprev').click();
    await sleep(120);
    check(`${L} R11b: ‹ from the attachment goes back into the report's images`, (await cap()).startsWith('Old three'), await cap());
    await page.screenshot({ path: path.join(SHOTS, `${L}-viewer-from-comment.png`) });
    await closeViewer();

    // ---- reload, double-click, keyboard ----
    await page.reload(); await page.waitForSelector('.imgs-gallery img');
    const g2 = page.locator('#doc img[alt="Gallery two"]');
    await g2.scrollIntoViewIfNeeded();
    if (phone) { await g2.tap(); await waitOpen(); check(`${L} R14: after a reload a tap still opens the viewer`, (await cap()).startsWith('Gallery two'), await cap()); await closeViewer(); }
    else {
      await g2.dblclick(); const dOk = await waitOpen(); await sleep(450);
      check(`${L} R14: after a reload, a double-click opens ONE viewer and it stays open`, dOk && (await page.locator('#mlb').count()) === 1 && (await cap()).startsWith('Gallery two'), await cap());
      // the backdrop closes it
      await page.mouse.click(viewport.width / 2, 20);
      await page.waitForSelector('#mlb', { state: 'detached', timeout: 3000 }).catch(() => {});
      check(`${L} R15: a click on the dark backdrop closes the viewer`, !(await viewerOpen()));
      // keyboard only: Tab to an image, Enter opens, Esc closes, focus is back on the image
      await page.locator('details.imgs-collapsed > summary').focus();
      // (the hover "Comment" button of the image comes first in the Tab order, then the image)
      const active = () => page.evaluate(() => document.activeElement && document.activeElement.getAttribute('alt'));
      for (let i = 0; i < 3 && !(await active()); i++) await page.keyboard.press('Shift+Tab');
      const focused = await active();
      await page.keyboard.press('Enter'); const kOk = await waitOpen(); const kc = await cap();
      await page.keyboard.press('Escape'); await sleep(150);
      const back = await page.evaluate(() => document.activeElement && document.activeElement.getAttribute('alt'));
      check(`${L} R16: keyboard: Tab reaches an image, Enter opens it, Esc closes and focus returns`, focused === 'Gallery five' && kOk && kc.startsWith('Gallery five') && back === 'Gallery five' && !(await viewerOpen()), `focused ${focused} | ${kc} | back ${back}`);
    }

    // ---- inside the hub (the report in its frame) and as a plain file ----
    if (!phone) {
      await page.goto(`${h.base}#${st.id}`);
      const fr = page.frameLocator('iframe.rf:not([hidden])');
      await fr.locator('#doc img[alt="Gallery one"]').scrollIntoViewIfNeeded();
      await fr.locator('#doc img[alt="Gallery one"]').click();
      const inHub = await fr.locator('#mlb .mstage img').waitFor({ timeout: 5000 }).then(() => true).catch(() => false);
      const hc = inHub ? await fr.locator('#mlb .mcap').textContent() : '';
      await page.screenshot({ path: path.join(SHOTS, `${L}-in-hub-viewer.png`) });
      await page.keyboard.press('Escape'); await sleep(200);
      check(`${L} R19: inside the hub the viewer opens in the report, Esc closes it, no new tab`, inHub && hc.startsWith('Gallery one') && (await fr.locator('#mlb').count()) === 0 && popups === 0 && ctx.pages().length === 1, hc);
      // the single-file page (no hub): render-report.mjs next to the pictures
      const out = path.join(st.src, 'report.html');
      const rr = spawnSync('node', [path.join(S, 'render-report.mjs'), path.join(st.src, 'report.md'), '-o', out], { env: st.env, encoding: 'utf8' });
      await page.goto(pathToFileURL(out).href); await page.waitForSelector('.imgs-gallery img');
      await page.locator('#doc img[alt="After"]').scrollIntoViewIfNeeded();
      await page.locator('#doc img[alt="After"]').click(); const fOk = await waitOpen(); const fcap = await cap();
      await page.keyboard.press('Escape'); await sleep(150);
      check(`${L} R20: the single-file page (no hub) has the same layouts and viewer`, fOk && fcap.startsWith('After') && fcap.includes(`9 / ${N - 1}`) && /image is tall \(390x844\)/.test(rr.stderr), `${fcap} | ${rr.stderr.trim().split('\n').filter((l) => /image/.test(l)).join(' | ')}`);
      await page.goto(url); await page.waitForSelector('.imgs-gallery img');
    }

    const noSide = await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
    check(`${L} R21: no sideways scroll`, noSide);
    check(`${L} R22: never a new tab, a browser dialog or a page error`, popups === 0 && ctx.pages().length === 1 && !errs.length, `tabs ${ctx.pages().length} | ${errs.join(' | ')}`);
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
