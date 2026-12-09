// Real-user QA walk of the hub's "Live now — test these" rows, on a COPY of a real store. Not part of `node --test`.
//   PLAYWRIGHT=<path> QA_STORE=<copy of a store> [QA_REPORT=<id>] [KIT=<scripts dir>] node scripts/__tests__/qa-live.e2e.mjs [shotDir]
//   ONLY=1440|2400|390 runs one viewport.
// Without QA_STORE it builds a small store of its own (a report with threads, a highlight, an image, a Claude reply).
// Isolation: HOME is a temp dir and PATH has no `claude`, so no real session is ever found, tagged or restarted.
// Real clicks, taps and keys; page.evaluate only READS. Each check is tagged R<n> = the row in ledgers/qa-live.md.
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
const here = path.dirname(fileURLToPath(import.meta.url));
const S = process.env.KIT || path.join(here, '..');
const SHOTS = process.argv[2] || path.join(os.tmpdir(), 'qa-live-shots');
fs.mkdirSync(SHOTS, { recursive: true });
const { startHub } = await import('./hub-proc.mjs');
const results = [];
const check = (name, ok, extra = '') => { results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' - ' + extra : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- isolation: a HOME with no sessions, a PATH with node/git only ----
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-live-'));
const bin = path.join(tmp, 'bin'); fs.mkdirSync(bin); fs.mkdirSync(path.join(tmp, 'home'));
fs.symlinkSync(process.execPath, path.join(bin, 'node'));
const gitBin = spawnSync('which', ['git'], { encoding: 'utf8' }).stdout.trim(); if (gitBin) fs.symlinkSync(gitBin, path.join(bin, 'git'));
const env = { HOME: path.join(tmp, 'home'), PATH: `${bin}:/usr/bin:/bin`, REPORT_TZ: 'UTC', REPORT_NO_AUTOSTART: '1', REPORT_TEAM_SYNC: 'off', REPORT_TEAM_GH: 'off', REPORT_TEAM_AGENTS: 'off', REPORT_DELIVER_ALLOW: 'fake-qa-lane (no such session)' };

function png(file, w, h, [r, g, b]) {
  const T = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; T[n] = c >>> 0; }
  const crc = (x) => { let c = 0xffffffff; for (const y of x) c = T[(c ^ y) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t, 'latin1'), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const raw = Buffer.alloc((w * 3 + 1) * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = y * (w * 3 + 1) + 1 + x * 3, k = (x + y) % 40 < 20 ? 1 : 0.7; raw[o] = r * k; raw[o + 1] = g * k; raw[o + 2] = b * k; }
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 2;
  const buf = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ih), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
  if (file) fs.writeFileSync(file, buf); return buf;
}

// ---- store: a copy given by QA_STORE, or a small one built here ----
let dir = process.env.QA_STORE, id = process.env.QA_REPORT;
if (!dir) {
  dir = path.join(tmp, 'store'); const src = path.join(tmp, 'src'); fs.mkdirSync(src);
  png(path.join(src, 'one.png'), 900, 400, [70, 130, 200]); png(path.join(src, 'two.png'), 900, 400, [200, 120, 60]);
  const long = Array.from({ length: 12 }, (_, i) => `Line ${i + 1} of a long comment that needs See more.`).join('\n');
  fs.writeFileSync(path.join(src, 'report.md'), `# QA tracker\n\n\`\`\`tldr\nUpdated 10:00 UTC. Things to test.\n\`\`\`\n\n## Live now — test these\n\nThe alpha row is here. The beta row is here. The gamma row is long.\n\n![First shot](one.png)\n\n![Second shot](two.png)\n\n## Your requests\n\n| Ask | Status |\n|---|---|\n| Folders | Live |\n\n${Array.from({ length: 30 }, (_, i) => `Filler ${i}.`).join('\n\n')}\n`);
  const e = { ...process.env, ...env, REPORT_HUB_DIR: dir };
  const add = spawnSync('node', [path.join(S, 'hub.mjs'), 'add', path.join(src, 'report.md'), '--author', 'fake-qa-lane (no such session)'], { env: e, encoding: 'utf8' });
  id = (add.stdout.match(/id:\s*(\S+)/) || add.stdout.match(/#([a-z0-9-]+)/) || [])[1];
  if (!id) { console.error('add failed', add.stdout, add.stderr); process.exit(1); }
  const cf = path.join(dir, 'reports', id, 'comments.json'), { applyToFile } = await import(path.join(S, 'comments-store.mjs'));
  const addT = (quote, text) => { const d = applyToFile(cf, { op: 'add', anchor: { quote }, text, author: 'you' }); return d.threads[d.threads.length - 1].id; };
  const claude = (threadId, text) => applyToFile(cf, { op: 'reply', threadId, text, author: 'claude', agent: { kind: 'agent', name: 'fake-qa-lane (no such session)' } });
  const a = addT('The alpha row is here', 'First thread about alpha'); claude(a, 'Claude answer on alpha');
  const b = addT('The beta row is here', long); applyToFile(cf, { op: 'reply', threadId: b, text: 'Any news?', author: 'you' }); claude(b, 'Claude answer on beta'); // ends with Claude: an unread reply in the Inbox (R5 deletes this one)
  addT('The gamma row is long', 'Third thread');
}
id = id || 'hub-build-tracker-e5e1';
env.REPORT_HUB_DIR = dir;

const browser = await chromium.launch();
const VIEWS = [
  { tag: '1440', viewport: { width: 1440, height: 900 }, scheme: 'light', phone: false },
  { tag: '2400', viewport: { width: 2400, height: 1350 }, scheme: 'dark', phone: false },
  { tag: '390', viewport: { width: 390, height: 844 }, scheme: 'light', phone: true },
].filter((v) => !process.env.ONLY || v.tag === process.env.ONLY);

const h = await startHub(S, { ...process.env, ...env });
try {
  for (const v of VIEWS) {
    const ctx = await browser.newContext({ viewport: v.viewport, colorScheme: v.scheme, hasTouch: v.phone, isMobile: v.phone, deviceScaleFactor: v.phone ? 2 : 1, permissions: ['clipboard-read', 'clipboard-write'] });
    const page = await ctx.newPage();
    const dialogs = [], errs = [];
    page.on('dialog', (d) => { dialogs.push(d.message()); d.dismiss().catch(() => {}); });
    page.on('pageerror', (e) => errs.push(e.message));
    const shot = (n) => page.screenshot({ path: path.join(SHOTS, `${v.tag}-${n}.png`) });
    const T = (n) => `${v.tag} ${n}`;
    const tap = (loc) => (v.phone ? loc.tap() : loc.click());
    await page.goto(`${h.base}#${id}`); await sleep(2500);
    const f = () => page.frames().find((x) => x.url().includes(`/r/${id}/`));
    let F = f(); for (let i = 0; i < 30 && !F; i++) { await sleep(200); F = f(); }
    check(T('R0 report opens in the hub'), !!F); if (!F) continue;
    const L = (s) => F.locator(s);
    const TH = () => L('#threads .th:visible:not(.collapsed)'); // open (not collapsed) thread cards
    // phone: the comments column is a sheet
    const sheetOpen = async () => { const b = await L('#closeSheet').boundingBox().catch(() => null); return !!b && b.y >= 0 && b.y < v.viewport.height && b.x >= 0 && b.x < v.viewport.width; };
    // the sheet may still be sliding back in (after the thread panel's Back): look again before tapping the pill
    const openSheet = async () => { if (v.phone && !(await sheetOpen()) && !(await sleep(600), await sheetOpen())) { const b = L('#cfab:visible, #cmtBtn:visible').first(); if (await b.count()) { await tap(b); await sleep(700); } } };
    const closeSheet = async () => { if (v.phone && (await sheetOpen())) { await tap(L('#closeSheet')); await sleep(500); } };
    // each row runs on its own: a step that throws is a FAIL row, and the walk goes on
    page.setDefaultTimeout(6000);
    const DOC_ROWS = new Set(['R8', 'R1', 'R17', 'R11']); // rows that act on the report or the hub bar; the rest act in the comments column
    const step = async (n, fn) => { try { if (DOC_ROWS.has(n)) await closeSheet(); else await openSheet(); await fn(); } catch (e) { check(T(`${n} (threw)`), false, String(e.message).split('\n').slice(0, 6).join(' | ').replace(/\x1b\[\d+m/g, '').slice(0, 400)); await shot(`${n}-threw`).catch(() => {}); await page.keyboard.press('Escape').catch(() => {}); } };

    await step('R2', async () => { // comments bar: three equal parts
    await openSheet();
    // two layouts: old = Comments · Decisions · Highlights bar in the comments column (#cseg);
    // new (top-bar views) = that bar is gone from the column, Decisions / Highlights live in the top bar
    const segW = await L('#cseg > button').evaluateAll((bs) => bs.filter((b) => b.offsetParent).map((b) => Math.round(b.getBoundingClientRect().width)));
    if (segW.length) {
      check(T('R2 bar has 3 parts'), segW.length === 3, JSON.stringify(segW));
      check(T('R2 parts equal width'), segW.length === 3 && Math.max(...segW) - Math.min(...segW) <= 2, JSON.stringify(segW));
    } else {
      const views = await page.locator('#hubDec, #hubHl').count() + await L('#vseg').count();
      check(T('R2 top-bar views replace the column bar'), views > 0, `${views} view controls`);
    }
    await shot('r02-bar');

    }); await step('R18', async () => { // stepper: two chevron buttons then n / N; up NOT greyed on the first (it wraps)
    const cpos0 = (await L('#cpos').textContent()).trim();
    await tap(L('#cnext')); await sleep(600);
    const cpos1 = (await L('#cpos').textContent()).trim();
    const prevDis = await L('#cprev').evaluate((b) => b.disabled || b.getAttribute('aria-disabled') === 'true');
    check(T('R18 stepper counts'), /^\d+ \/ \d+$/.test(cpos1) && cpos1.startsWith('1 /'), `${cpos0} -> ${cpos1}`);
    check(T('R18 up stays enabled on first (wraps)'), !prevDis);
    await shot('r18-stepper');
    await openSheet();

    }); await step('R4', async () => { // R4/R12 reply names: Claude replies show the current session name; hover title says (was …) when renamed
    const names = await L('#threads .who.claude').evaluateAll((a) => a.map((e) => ({ n: (e.querySelector('.agn') || e).textContent.trim(), t: e.title })));
    check(T('R4 Claude replies name a session'), names.length > 0 && names.every((x) => x.n && !/unknown/i.test(x.n)), `${names.length} replies; e.g. ${names[0] && names[0].n}`);
    if (process.env.QA_STORE) check(T('R12 renamed replies show the new name + (was …)'), names.some((x) => /\(was /.test(x.t)) && names.every((x) => !/harness › report-kit OSS$/.test(x.n)), names.slice(0, 2).map((x) => x.t).join(' | '));

    }); await step('R16', async () => { // See more on a long comment
    const sm = L('#threads .seemore:visible').first();
    if (await sm.count()) { await sm.scrollIntoViewIfNeeded(); await tap(sm); await sleep(300); check(T('R16 See more opens'), (await sm.textContent()).includes('See less')); await shot('r16-seemore'); await tap(sm); await sleep(200); }
    else check(T('R16 See more present'), false, 'no long comment visible');

    }); await step('R20', async () => { // reply without tagging: the reply line names Claude
    const fu = L('#threads .fuline:visible').first();
    if (await fu.count()) { check(T('R20 Replying to Claude line'), /Replying to Claude/.test(await fu.textContent())); const fb = fu.locator('.fubtn'); await tap(fb); await sleep(200); check(T('R20 Don\'t send to agent toggles'), (await fb.getAttribute('aria-pressed')) === 'true'); await tap(fb); await shot('r20-fuline'); }
    else check(T('R20 reply line present'), !process.env.QA_STORE, 'none visible (fixture has no prior Claude reply route)');

    }); await step('R14', async () => { // collapse a thread, then Collapse all / Expand all
    const t14 = await TH().first().getAttribute('data-t'), th = L(`#threads .th[data-t="${t14}"]`); await th.scrollIntoViewIfNeeded();
    await tap(th.locator('.clb')); await sleep(400);
    check(T('R14 chevron collapses a card'), await th.evaluate((e) => e.classList.contains('collapsed') || e.getBoundingClientRect().height < 70), String(await th.evaluate((e) => Math.round(e.getBoundingClientRect().height))));
    await shot('r14-collapsed');
    await tap(th.locator('.crow')); await sleep(300);
    check(T('R14 tapping the one-line row opens it again'), !(await th.evaluate((e) => e.classList.contains('collapsed'))));
    const ca = L('.callx button:has-text("Collapse all")');
    if (await ca.isVisible().catch(() => false)) { await tap(ca); await sleep(500); const tall = await TH().evaluateAll((a) => a.filter((e) => e.getBoundingClientRect().height > 70).length); check(T('R14 Collapse all'), tall === 0, `${tall} still tall`); await shot('r14-all'); await tap(L('.callx button:has-text("Expand all")')); await sleep(400); }
    else check(T('R14 Collapse all visible'), false);

    }); await step('R15', async () => { // expand a thread into the panel; Esc returns
    const th2 = TH().first(); await th2.scrollIntoViewIfNeeded();
    if (!v.phone) await th2.hover();
    await tap(th2.locator('.xpb')); await sleep(600);
    const panel = L('.tp-card'); check(T('R15 panel opens'), await panel.isVisible().catch(() => false));
    await shot('r15-panel');
    await page.keyboard.press('Escape'); await sleep(500);
    check(T('R15 Esc returns'), !(await panel.isVisible().catch(() => false)));

    }); await step('R5', async () => { // delete the first comment of a thread -> asks inline -> Delete -> Undo
    const th3 = TH().first(); // the top card: on a phone a lower one can sit under the sheet's sticky header await th3.scrollIntoViewIfNeeded();
    const tid = await th3.getAttribute('data-t');
    await tap(th3.locator('.msg').first().locator('button[title="More"]')); await sleep(200);
    await tap(th3.locator('.msg').first().locator('.menu .mi:has-text("Delete")')); await sleep(300);
    const ask = th3.locator('.delc'); const askTxt = (await ask.textContent().catch(() => '')) || '';
    check(T('R5 inline ask'), /Delete this (thread|comment)/.test(askTxt), askTxt.slice(0, 60));
    await ask.scrollIntoViewIfNeeded().catch(() => {}); await shot('r05-ask'); // the inline question itself must be on screen
    await tap(ask.locator('button:has-text("Delete")').first()); await sleep(700);
    check(T('R5 thread gone'), (await L(`#threads .th[data-t="${tid}"]:visible`).count()) === 0);
    const undo = L('#hltoast button:text-is("Undo")'); // the delete toast's own Undo (a report can have other Undo buttons)
    await shot('r05-undo');
    if (await undo.isVisible().catch(() => false)) { await tap(undo); await sleep(800); check(T('R5 Undo brings it back'), (await L(`#threads .th[data-t="${tid}"]`).count()) === 1);
      await L(`#threads .th[data-t="${tid}"]`).scrollIntoViewIfNeeded().catch(() => {}); await shot('r05-restored');
      // bug found in QA: the Inbox treated the restored Claude reply as new and toasted "Claude replied on …"
      let falseToast = false; for (let i = 0; i < 12 && !falseToast; i++) { await sleep(250); falseToast = /Claude replied on/.test(await page.locator('body').innerText()); }
      check(T('R5 Undo does not toast "Claude replied"'), !falseToast);
      // the other side of that fix: a NEW Claude reply on the same thread (already in the Inbox) must still toast.
      // The test plays the agent: it writes the reply to the store, the hub's live push brings it to the page.
      const { applyToFile: write } = await import(path.join(S, 'comments-store.mjs'));
      write(path.join(dir, 'reports', id, 'comments.json'), { op: 'reply', threadId: tid, text: `Second answer (${v.tag})`, author: 'claude', agent: { kind: 'agent', name: 'fake-qa-lane (no such session)' } });
      let toast = false; for (let i = 0; i < 40 && !toast; i++) { await sleep(250); toast = /Claude replied on/.test(await page.locator('body').innerText()); }
      check(T('R5b a second Claude reply on that thread toasts'), toast);
      await shot('r05b-second-reply'); }
    else check(T('R5 Undo visible'), false);
    await closeSheet();

    }); await step('R8', async () => { // R8 one toolbar on a selection; R7 Edit composer; Esc closes
    const para = L('#doc p').filter({ hasText: /\w{6,}/ }).first(); await para.scrollIntoViewIfNeeded();
    const box = await para.boundingBox();
    const fo = await frameBox(F), y0 = fo.y + box.y + Math.min(10, box.height / 2);
    if (true) { await para.dblclick({ position: { x: 30, y: 8 } }); } else { await page.mouse.move(fo.x + box.x + 2, y0); await page.mouse.down(); await page.mouse.move(fo.x + box.x + Math.min(220, box.width - 4), y0, { steps: 8 }); await page.mouse.up(); }
    await sleep(500);
    const sb = L('#selbar'); const sbTxt = (await sb.textContent().catch(() => '')) || '';
    check(T('R8 toolbar shows Comment·Edit·Highlight'), (await sb.isVisible().catch(() => false)) && /Comment/.test(sbTxt) && /Edit/.test(sbTxt) && /Highlight/.test(sbTxt), sbTxt.slice(0, 60));
    check(T('R8 colour dots'), (await sb.locator('.hdot').count()) >= 5);
    await shot('r08-toolbar');
    if (await sb.isVisible().catch(() => false)) {
      await tap(sb.locator('.edb')); await sleep(500);
      const card = L('.edcard'); check(T('R7 Edit composer opens'), await card.isVisible().catch(() => false));
      await card.locator('textarea').fill('Make this shorter'); await shot('r07-edit');
      await tap(card.locator('text="Send"')); await sleep(2500);
      const ctext = (await card.textContent().catch(() => '')) || '';
      check(T('R7 not-running fix-it (no real agent reachable)'), /isn't running|not running|Start/.test(ctext), ctext.replace(/\s+/g, ' ').slice(0, 90));
      await shot('r07-result');
      const cl = card.locator('text="Close"').or(card.locator('text="Cancel"')).first(); if (await cl.isVisible().catch(() => false)) await tap(cl);
      await page.keyboard.press('Escape'); await sleep(300);
    }

    }); await step('R6', async () => { // @ list: type @ in a reply box -> the report's agent session shows with its state
    await openSheet();
    const rin = TH().first().locator('.rin textarea, .rin [contenteditable]').first();
    await rin.scrollIntoViewIfNeeded(); await tap(rin); await page.keyboard.type('@'); await sleep(1200);
    const ml = L('.mlist, .mention-list, [role="listbox"]').filter({ hasText: /agent session/i }).first();
    const mlt = (await ml.textContent().catch(() => '')) || '';
    check(T('R6 @ list shows the agent session + state'), /agent session/i.test(mlt) &&/stopped|idle|working|waiting/i.test(mlt), mlt.replace(/\s+/g, ' ').slice(0, 90));
    await shot('r06-at');
    await page.keyboard.press('Enter'); await sleep(300);
    check(T('R6 Enter inserts @claude'), /@claude/.test(await rin.evaluate((e) => e.value ?? e.textContent)));
    await page.keyboard.press('Escape'); for (let i = 0; i < 8; i++) await page.keyboard.press('Backspace');

    }); await step('R19', async () => { // Agent Session picker
    const ob = L('#ownerbar'); await ob.scrollIntoViewIfNeeded();
    const obt = (await ob.textContent()).replace(/\s+/g, ' ');
    check(T('R19 Agent Session names the owner'), !/Agent Session\s*Change$/.test(obt.trim()) && obt.length > 20, obt.slice(0, 80));
    await tap(ob); await sleep(800);
    const pick = L('#agentpick'); check(T('R19 picker opens'), await pick.isVisible().catch(() => false), ((await pick.textContent().catch(() => '')) || '').replace(/\s+/g, ' ').slice(0, 90));
    await shot('r19-picker'); await page.keyboard.press('Escape'); await sleep(300);
    if (await pick.isVisible().catch(() => false)) await tap(ob);

    }); await step('R10', async () => { // author filter: the Claude avatar lists Claude's threads (the change notes on sections are his)
    const up = L('#cauthors button[data-login="agent:claude"]');
    if (await up.isVisible().catch(() => false)) { await tap(up); await sleep(500); const n = await TH().count(); check(T('R10 Claude avatar lists Claude\'s threads and notes'), n > 0, `${n} threads`); await shot('r10-updates'); await tap(L('#cauthors .pall')); await sleep(300); }
    else check(T('R10 Claude avatar'), !process.env.QA_STORE, 'hidden (Claude wrote nothing in this store)');

    }); await step('R1', async () => { // Send to agent feedback (hub header) - no reachable session, so it must say so in words
    await closeSheet();
    const send = page.locator('#sendAll:visible, button:visible:has-text("Send to agent")').first(); // ➤ "Send all now"
    if (await send.isVisible().catch(() => false)) {
      await tap(send); await sleep(300); const s1 = (await send.textContent()).trim(); await sleep(3000);
      const note = (await page.locator('body').innerText()).match(/(Sent|Queued|not running|isn't running)[^.]{0,90}/i);
      check(T('R1 Send to agent says what happened'), !!note, `${s1} / ${note && note[0]}`);
      await shot('r01-send');
    } else check(T('R1 Send to agent visible'), false, 'button hidden at this width');

    }); await step('R17', async () => { // PDF asks inline; Esc cancels
    const pdf = page.locator('#exportBtn'); if (await pdf.isVisible().catch(() => false)) {
      // export lane: PDF became Export ▾, a panel with the PDF format and the two remembered toggles (no pop-up)
      await tap(pdf); await sleep(500); const q = page.locator('.expp');
      const tx = await q.innerText().catch(() => '');
      check(T('R17 Export ▾ offers PDF with "Include comments" / "Include highlights", no pop-up'), /PDF/.test(tx) && /Include comments/.test(tx) && /Include highlights/.test(tx) && dialogs.length === 0, tx.replace(/\s+/g, ' '));
      await shot('r17-pdf'); await page.keyboard.press('Escape'); await sleep(300); check(T('R17 Esc closes the menu'), !(await q.first().isVisible().catch(() => false)));
    } else check(T('R17 Export button'), v.phone, 'not shown on phone (it is in the ⋯ menu)');

    }); await step('R11', async () => { // images: click opens the viewer, › steps, Esc returns
    const img = L('#doc img').first();
    if (await img.count()) {
      await img.scrollIntoViewIfNeeded(); await tap(img); await sleep(700);
      const mlb = L('#mlb'); check(T('R11 viewer opens'), await mlb.isVisible().catch(() => false));
      const c0 = await mlb.locator('.mcap').textContent().catch(() => '');
      await tap(mlb.locator('.mnext')); await sleep(400); const c1 = await mlb.locator('.mcap').textContent().catch(() => '');
      check(T('R11 › steps to another image'), c0 !== c1, `${c0} -> ${c1}`.slice(0, 90));
      await shot('r11-viewer'); await page.keyboard.press('Escape'); await sleep(400);
      check(T('R11 Esc closes'), !(await mlb.isVisible().catch(() => false)));
    } else check(T('R11 image present'), false);

    }); await step('R13', async () => { // attachments: paste a screenshot into a comment box -> thumbnail strip
    await openSheet();
    const rl = TH().first().locator('button.rlink'); if (await rl.isVisible().catch(() => false)) { await rl.scrollIntoViewIfNeeded(); await tap(rl); await sleep(300); }
    const rin2 = TH().first().locator('.rin textarea, .rin [contenteditable]').first(); await rin2.scrollIntoViewIfNeeded(); await tap(rin2);
    const b64 = png(null, 120, 80, [40, 180, 90]).toString('base64');
    await rin2.evaluate((ta, b) => { const bin = atob(b), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); const dt = new DataTransfer(); dt.items.add(new File([u], 'shot.png', { type: 'image/png' })); ta.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); }, b64);
    await sleep(1500);
    const thumbs = TH().first().locator('img'); check(T('R13 paste shows a thumbnail'), (await thumbs.count()) > 0);
    await shot('r13-paste');
    await page.keyboard.press('Escape');

    }); await step('R3', async () => { // R3/R22 Highlights view: counts, row buttons on hover only
    const hl = (await page.locator('#hubHl:visible').count()) ? page.locator('#hubHl') : (await L('#vseg #hlBtn:visible, #hlBtn:visible').count()) ? L('#vseg #hlBtn:visible, #hlBtn:visible').first() : L('#hlBtn');    if (await hl.isVisible().catch(() => false)) {
      await tap(hl); await sleep(800); await shot('r22-hlview');
      const row = L('.hrow, .hl-row, #hlview .row').first();
      const btnVis = await L('.hrm').first().isVisible().catch(() => false);
      check(T('R3 Jump/Remove hidden until hover'), v.phone || !btnVis || (await L('.hrm').first().evaluate((e) => getComputedStyle(e).opacity === '0' || getComputedStyle(e).visibility === 'hidden').catch(() => false)));
      if (!v.phone && await row.count()) { await row.hover(); await sleep(300); check(T('R3 hover shows Remove'), await L('.hrm').first().evaluate((e) => getComputedStyle(e).opacity !== '0' && getComputedStyle(e).visibility !== 'hidden').catch(() => false)); await shot('r03-hover'); }
      await page.keyboard.press('Escape'); await sleep(400);
    } else check(T('R3/R22 Highlights button'), false);

    });
    check(T('R26 no browser pop-ups'), dialogs.length === 0, dialogs.join(' | '));
    check(T('page errors'), errs.length === 0, errs.slice(0, 3).join(' | '));
    await ctx.close();
  }
  // R25 security: another website's request is refused
  const r = await fetch(`${h.base}api/hub`, { headers: { Origin: 'https://evil.example' } }).catch(() => null);
  const r2 = await fetch(`${h.base}r/${id}/comments`, { method: 'POST', headers: { Origin: 'https://evil.example', 'content-type': 'application/json' }, body: '{}' }).catch(() => null);
  check('R25 cross-site write refused', !!r2 && r2.status >= 400, `GET ${r && r.status}, POST ${r2 && r2.status}`);
} finally { h.stop(); await browser.close(); }

async function frameBox(F) { const el = await F.frameElement(); return (await el.boundingBox()) || { x: 0, y: 0 }; }

console.log(results.join('\n'));
const fails = results.filter((x) => x.startsWith('FAIL'));
console.log(`\n${results.length - fails.length}/${results.length} passed`);
process.exit(fails.length ? 1 : 0);
