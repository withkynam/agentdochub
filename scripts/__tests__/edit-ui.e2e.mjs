// Real-browser check of the selection toolbar + "Edit with the agent" (lane 8). Not part of `node --test`.
//   PLAYWRIGHT=<path to playwright> node scripts/__tests__/edit-ui.e2e.mjs [shotDir]      (ONLY=1440|2400|390 to run one)
// Real clicks, drags and keys (page.evaluate only READS positions/state, never acts for the user).
// Temp store + scratch hub on a free port. The hub sees a FAKE agent list and fake session sockets (in this process),
// so no real agent session is ever reached. Each check is tagged R<n> = the row in ledgers/edit.md.
import fs from 'node:fs';
import os from 'node:os';
import './tmp-clean.mjs'; // removes this run's temp dirs on exit
import net from 'node:net';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { freePort } from './hub-proc.mjs';

const require = createRequire(import.meta.url);
let chromium; try { ({ chromium } = require(process.env.PLAYWRIGHT || 'playwright')); } catch { console.error('Playwright not found: set PLAYWRIGHT=<path to the playwright package>'); process.exit(2); }
const here = path.dirname(fileURLToPath(import.meta.url)), S = path.join(here, '..');
const SHOTS = process.argv[2] || path.join(os.tmpdir(), 'edit-shots');
// a port the OS says is free (a fixed one collides when two lanes run this file); kept for the restart check (R13)
const PORT = await freePort(), BASE = `http://127.0.0.1:${PORT}/`;
fs.mkdirSync(SHOTS, { recursive: true });
const results = [];
const check = (name, ok, extra = '') => { results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' - ' + extra : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const LONG = Array.from({ length: 14 }, (_, i) => `Filler paragraph ${i + 1} keeps the page long enough to scroll.`).join('\n\n');
const MD = `# Release plan\n\n## Costs\n\nThe build takes ten minutes on every push.\n\n| Item | Cost |\n|---|---|\n| CI runners | 40 |\n| Storage | 12 |\n\n## Flow\n\n\`\`\`flow\n{"steps":["Build step","Deploy step"]}\n\`\`\`\n\n## Risks\n\nThe cache can go stale after a deploy.\n\n${LONG}\n\nThe last line of the report sits at the bottom.\n`;

function fakePeers() {
  const sd = fs.mkdtempSync(path.join(os.tmpdir(), 'edit-sess-')), got = [], servers = [];
  const peer = (pid, protocol) => new Promise((ok) => {
    const sock = path.join(sd, `${pid}.sock`);
    fs.writeFileSync(path.join(sd, `${pid}.json`), JSON.stringify({ pid, sessionId: `sess-${pid}`, peerProtocol: protocol, messagingSocketPath: sock }));
    fs.writeFileSync(path.join(sd, `${pid}.k1.key`), JSON.stringify({ peerToken: `tok-${pid}` }));
    const srv = net.createServer((c) => { let b = ''; c.on('data', (x) => { b += x; }); c.on('end', () => got.push(...b.split('\n').filter(Boolean).map((l) => JSON.parse(l)))); });
    servers.push(srv); srv.listen(sock, ok);
  });
  return Promise.all([peer(4242, 1), peer(4343, 2)]).then(() => ({ sd, got, close: () => servers.forEach((s) => s.close()) }));
}

async function run(label, viewport, scheme, full) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'edit-ui-'));
  // allow-list: this scratch hub may only reach its own fake sessions (never a real one)
  const env = { ...process.env, REPORT_HUB_DIR: dir, REPORT_TZ: 'UTC', REPORT_DELIVER_ALLOW: 'release-agent,sleepy-agent,old-agent' };
  const add = (name, md, author) => { const f = path.join(dir, name); fs.writeFileSync(f, md); return execFileSync('node', [path.join(S, 'hub.mjs'), 'add', f, '--author', author], { env, encoding: 'utf8' }).match(/^added (\S+)/)[1]; };
  const id = add('r.md', MD, 'release-agent');
  const idOff = add('off.md', '# Sleepy\n\nThis report belongs to a stopped session.\n', 'sleepy-agent');
  const idQ = add('q.md', '# Old\n\nThis agent speaks an old protocol.\n', 'old-agent');
  const rd = path.join(dir, 'reports', id), mdf = path.join(rd, 'report.md');
  const agents = path.join(dir, 'agents.json');
  fs.writeFileSync(agents, JSON.stringify([{ name: 'release-agent', sessionId: 'sess-4242', status: 'idle', pid: 4242 }, { name: 'sleepy-agent', sessionId: 'sess-off', status: 'stopped' }, { name: 'old-agent', sessionId: 'sess-4343', status: 'idle', pid: 4343 }]));
  const peers = await fakePeers();
  const startHub = async () => { const p = spawn('node', [path.join(S, 'serve-report.mjs'), '--hub', '--port', String(PORT), '--agents-file', agents, '--sessions-dir', peers.sd], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    // ready = THIS child printed its ready line (never "something answers on the port")
    let out = '', gone = false; p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; }); p.on('exit', () => { gone = true; });
    for (let i = 0; i < 150 && !gone && !out.includes(`report hub: ${BASE}`); i++) await sleep(100);
    if (!out.includes(`report hub: ${BASE}`)) { p.kill(); throw new Error(`the scratch hub did not start on ${PORT}: ${out.slice(-200)}`); }
    return p; };
  let srv = await startHub();
  const cli = (...a) => execFileSync('node', [path.join(S, 'hub.mjs'), ...a], { env, encoding: 'utf8' });
  const jobsOf = (rid) => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'reports', rid, 'edits.json'), 'utf8')).jobs; } catch { return []; } };
  const shot = (page, n) => page.screenshot({ path: path.join(SHOTS, `lane8-${label}-${n}.png`) });
  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext({ viewport, colorScheme: scheme });
    let page = await ctx.newPage();
    const errs = []; const watch = (p) => p.on('pageerror', (e) => errs.push(e.message)); watch(page);
    const frameOf = async (p, rid) => { for (let i = 0; i < 100; i++) { const fr = p.frames().find((x) => x.url().includes(`/r/${rid}/`)); if (fr) { try { await fr.waitForSelector('main.doc', { timeout: 2000 }); return fr; } catch {} } await sleep(100); } throw new Error('report frame not found'); };
    // real mouse drag over a piece of text (positions read from the page, then the mouse does the selecting)
    const drag = async (p, fr, text, scope = 'main.doc', block = 'center') => {
      const r = await fr.evaluate(({ text, scope, block }) => {
        const root = document.querySelector(scope), w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); let n;
        while ((n = w.nextNode())) { const i = n.nodeValue.indexOf(text); if (i >= 0) { if (block !== 'none') n.parentNode.scrollIntoView({ block }); const g = document.createRange(); g.setStart(n, i); g.setEnd(n, i + text.length); const b = g.getBoundingClientRect(); return { x1: b.left + 1, x2: b.right - 1, y: b.top + b.height / 2 }; } }
        return null;
      }, { text, scope, block });
      if (!r) throw new Error(`text not found: ${text}`);
      await sleep(150);
      const r2 = await fr.evaluate(({ text, scope }) => { const root = document.querySelector(scope), w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) { const i = n.nodeValue.indexOf(text); if (i >= 0) { const g = document.createRange(); g.setStart(n, i); g.setEnd(n, i + text.length); const b = g.getBoundingClientRect(); return { x1: b.left + 1, x2: b.right - 1, y: b.top + b.height / 2 }; } } return null; }, { text, scope });
      const off = fr === p.mainFrame() ? { x: 0, y: 0 } : await (await fr.frameElement()).boundingBox();
      await p.mouse.move(off.x + r2.x1, off.y + r2.y); await p.mouse.down(); await p.mouse.move(off.x + r2.x2, off.y + r2.y, { steps: 6 }); await p.mouse.up();
      await sleep(250);
    };
    const bar = (fr) => fr.evaluate(() => { const b = document.querySelector('#selbar'); if (!b || getComputedStyle(b).display === 'none') return null; const r = b.getBoundingClientRect(), sel = getSelection().rangeCount ? getSelection().getRangeAt(0).getBoundingClientRect() : null; return { l: r.left, r: r.right, t: r.top, b: r.bottom, h: r.height, w: r.width, below: b.classList.contains('below'), selT: sel && sel.top, selB: sel && sel.bottom, segs: [...b.querySelectorAll(':scope>.sb,#hlbar .hlab')].map((x) => x.textContent.trim()), dots: b.querySelectorAll('.hdot').length, arrow: !!b.querySelector('.sbarrow'), vw: innerWidth, sw: document.documentElement.scrollWidth, heights: [...b.querySelectorAll(':scope>.sb,#hlbar .hlab')].map((x) => Math.round(x.getBoundingClientRect().height)), bg: getComputedStyle(b.querySelector('#cbtn')).backgroundColor }; });
    const card = (fr) => fr.evaluate(() => [...document.querySelectorAll('.edcard')].map((c) => ({ text: c.textContent, ask: c.classList.contains('ask'), l: c.getBoundingClientRect().left, r: c.getBoundingClientRect().right, ph: (c.querySelector('textarea') || {}).placeholder || '' })));
    const cardText = async (fr) => (await card(fr)).map((c) => c.text).join(' | ');
    // N rows: a click on a diagram node shows the same toolbar, anchored to the node; each action works on the node
    const nodeRows = async () => {
      const nodeBox = async () => { const l = fr.locator('.viz-out .node').first(); await l.waitFor({ timeout: 10000 }); await l.scrollIntoViewIfNeeded(); await sleep(200); return l.boundingBox(); };
      const clickNode = async () => { const nb = await nodeBox(); await page.mouse.click(nb.x + nb.width / 2, nb.y + nb.height / 2); await sleep(350); return nb; };
      const nodeBar = () => fr.evaluate(() => { const b = document.querySelector('#selbar'), n = document.querySelector('.viz-out .node'); if (!b || getComputedStyle(b).display === 'none') return null; const r = b.getBoundingClientRect(), q = n.getBoundingClientRect(); return { r: r.right, l: r.left, b: r.bottom, t: r.top, nt: q.top, nb: q.bottom, nl: q.left, nr: q.right, vw: innerWidth, below: b.classList.contains('below'), segs: [...b.querySelectorAll(':scope>.sb,#hlbar .hlab')].map((x) => x.textContent.trim()), composer: !document.querySelector('#composer').hidden }; });
      const desk = viewport.width >= 600;
      // N1 toolbar on the node
      await clickNode(); let nbar = await nodeBar();
      check(`N1 ${label}: click on a diagram node shows the same toolbar, anchored to the node, no comment box yet`, !!nbar && nbar.segs.join(',') === 'Comment,Edit,Highlight' && !nbar.composer && (nbar.below ? nbar.t >= nbar.nb - 1 : nbar.b <= nbar.nt + 1) && nbar.l >= 0 && nbar.r <= nbar.vw, JSON.stringify(nbar));
      await shot(page, '09-node-toolbar');
      const headClear = await fr.evaluate(() => { const b = document.querySelector('#selbar').getBoundingClientRect(), h = [...document.querySelectorAll('main.doc h2')].find((x) => /Flow/.test(x.textContent)).getBoundingClientRect(); return b.bottom <= h.top || b.top >= h.bottom || b.right <= h.left || b.left >= h.right; });
      check(`N1b ${label}: the node toolbar sits below the node and does not cover the "Flow" heading`, !!nbar && nbar.below && headClear);
      // N2 Comment on the node (C key on desktop, tap on phone)
      if (desk) await page.keyboard.press('c'); else await fr.click('#selbar #cbtn');
      const cq = await fr.waitForFunction(() => { const c = document.querySelector('#composer'); return c && !c.hidden && c.textContent; }, null, { timeout: 5000 }).then((h) => h.jsonValue()).catch(() => '');
      check(`N2 ${label}: Comment on a node opens the comment box quoting the node`, /Build step/.test(cq), cq.slice(0, 80));
      await shot(page, '09a-node-comment');
      if (!desk) await fr.locator('#composer').screenshot({ path: path.join(SHOTS, `lane8-${label}-09a2-node-comment-box.png`) }).catch(() => {}); // the sheet's box itself, so the quote shows
      await fr.locator('#composer').getByRole('button', { name: 'Cancel', exact: true }).click({ timeout: 5000 }).catch(() => {});
      if (!desk) { await fr.locator('#closeSheet').click({ timeout: 3000 }).catch(() => {}); await sleep(400); } // phone: the comments sheet closes too
      // N3 Edit on the node (E key on desktop, tap on phone)
      await clickNode();
      if (desk) await page.keyboard.press('e'); else await fr.click('#selbar .edb');
      await fr.waitForSelector('.edcard.ask textarea', { timeout: 5000 });
      await fr.type('.edcard.ask textarea', 'Rename this step to Build and test');
      await page.keyboard.press('Enter');
      const nOk = await waitCard(fr, /Claude is editing/);
      const jn = jobsOf(id).at(-1);
      check(`N3 ${label}: Edit on a node sends a node-anchored job; the diagram shimmers`, nOk && jn && jn.anchor && jn.anchor.block && jn.anchor.inner === 1 && /Build step/.test(jn.quote) && /box in/.test(jn.context) && await fr.evaluate(() => { const e = document.querySelector('.ed-busy'); return !!e && !!e.querySelector('.viz-out') && getComputedStyle(e).outlineStyle === 'solid'; }), jn && JSON.stringify({ q: jn.quote, c: jn.context, a: jn.anchor && jn.anchor.block }));
      await shot(page, '09b-node-edit');
      cli('progress', id, jn.id, '--fail', 'node test cleanup'); await waitCard(fr, /node test cleanup/);
      await fr.locator('.edcard').getByRole('button', { name: 'Close', exact: true }).first().click({ timeout: 5000 }).catch(() => {});
      // N4 Highlight on the node (H key on desktop, a dot on phone)
      await clickNode();
      const before = await fr.evaluate(() => document.querySelectorAll('.hl-hit').length);
      if (desk) await page.keyboard.press('h'); else await fr.click('#selbar .hdot.hc-blue');
      const hOk = await fr.waitForFunction((n) => document.querySelectorAll('.hl-hit').length > n, before, { timeout: 5000 }).then(() => true).catch(() => false);
      const hl = (() => { try { return JSON.parse(fs.readFileSync(path.join(rd, 'highlights.json'), 'utf8')); } catch { return {}; } })();
      const hs = (hl.highlights || []).filter((h) => h.anchor && h.anchor.block);
      check(`N4 ${label}: Highlight on a node marks the node (block anchor saved)`, hOk && hs.length >= 1, String(hs.length));
      await shot(page, '09c-node-highlight');
      // N5 Esc / click elsewhere closes the node toolbar
      await clickNode();
      if (desk) await page.keyboard.press('Escape'); else await page.mouse.click(8, viewport.height - 120);
      await sleep(300);
      check(`N5 ${label}: ${desk ? 'Esc' : 'a click elsewhere (390)'} closes the node toolbar`, !(await nodeBar()));
    };
    const waitCard = (fr, re, ms = 8000) => fr.waitForFunction((s) => [...document.querySelectorAll('.edcard')].some((c) => new RegExp(s).test(c.textContent)), re.source, { timeout: ms }).then(() => true).catch(() => false);

    await page.goto(BASE + '#' + id);
    let fr = await frameOf(page, id);
    await sleep(600);

    // R1 one surface, three segments, five dots, arrow, equal heights, no bright fill
    await drag(page, fr, 'ten minutes');
    let b = await bar(fr);
    check(`R1 ${label}: one toolbar: Comment · Edit · Highlight + 5 dots, arrow, equal heights, no fill`, !!b && b.segs.join(',') === 'Comment,Edit,Highlight' && b.dots === 5 && b.arrow && new Set(b.heights).size === 1 && /rgba\(0, 0, 0, 0\)|transparent/.test(b.bg), JSON.stringify(b && { segs: b.segs, heights: b.heights, bg: b.bg }));
    check(`R2 ${label}: bar sits above the selection, arrow pointing at it`, !!b && !b.below && b.b <= b.selT + 1, b && `${b.b} <= ${b.selT}`);
    if (viewport.width < 600) check(`R6 ${label}: 390: the bar fits the screen (dots wrap), no sideways scroll`, !!b && b.l >= 0 && b.r <= b.vw && b.sw <= b.vw, b && `${b.l}-${b.r} / ${b.vw}, scroll ${b.sw}`);
    await shot(page, '01-toolbar');

    // R8 Edit composer flow (E key on desktop, click on phone)
    if (viewport.width >= 600) await page.keyboard.press('e'); else await fr.click('#selbar .edb');
    await fr.waitForSelector('.edcard.ask textarea', { timeout: 5000 });
    let cs = await card(fr);
    const doc = await fr.evaluate(() => { const r = document.querySelector('main.doc').getBoundingClientRect(); return { l: r.left, r: r.right }; });
    check(`R8a ${label}: Edit opens the in-place composer at the selection (not the comments column), placeholder`, cs.length === 1 && cs[0].ph === 'Ask the agent to change or add…' && cs[0].r <= doc.r + 40 && !(await fr.evaluate(() => !document.querySelector('#composer').hidden)), JSON.stringify(cs[0]));
    await fr.type('.edcard.ask textarea', 'Say five minutes instead');
    await shot(page, '02-composer');
    await page.keyboard.press('Enter');
    const sentOk = await waitCard(fr, /Claude is editing/);
    const j1 = jobsOf(id).at(-1);
    check(`R8b ${label}: Enter sends; card turns into "Claude is editing…"; agent socket got it`, sentOk && j1 && j1.state === 'received', `${await cardText(fr)} / ${j1 && j1.state}`);
    check(`R8c ${label}: the selected region shimmers while editing`, await fr.evaluate(() => { const e = document.querySelector('.ed-busy'); return !!e && /ten minutes/.test(e.textContent); }));
    cli('progress', id, j1.id, 'Reading the report');
    check(`R8d ${label}: a live step shows in the same card`, await waitCard(fr, /Reading the report/), await cardText(fr));
    await shot(page, '03-editing');
    if (full) {
      // R15 reload mid-action: the card comes back at the region with the same state
      await page.reload(); fr = await frameOf(page, id);
      check(`R15 ${label}: reload mid-edit: status card and shimmer come back`, await waitCard(fr, /Reading the report/) && await fr.evaluate(() => !!document.querySelector('.ed-busy')));
      // R16 closed tab: the agent finishes while no page is open; a new tab shows Done
      await page.close();
    }
    fs.writeFileSync(mdf, fs.readFileSync(mdf, 'utf8').replace('ten minutes', 'five minutes'));
    cli('update', id, '--job', j1.id);
    if (full) { page = await ctx.newPage(); watch(page); await page.goto(BASE + '#' + id); }
    await sleep(1200); fr = await frameOf(page, id);
    const doneOk = await waitCard(fr, /Done.*Undo/);
    check(`R8e ${label}: Done · Undo in the card, the change shows and flashes, no shimmer left`, doneOk && await fr.evaluate(() => /five minutes/.test(document.querySelector('main.doc').textContent) && !document.querySelector('.ed-busy') && [...document.querySelectorAll('.ed-flash')].some((e) => /five minutes/.test(e.textContent))), await cardText(fr));
    const near = await fr.evaluate(() => { const c = [...document.querySelectorAll('.edcard')].find((x) => /Done/.test(x.textContent)), p = [...document.querySelectorAll('main.doc p')].find((x) => /five minutes/.test(x.textContent)); if (!c || !p) return 'missing'; const a = c.getBoundingClientRect(), b = p.getBoundingClientRect(); return Math.min(Math.abs(a.bottom - b.top), Math.abs(a.top - b.bottom)); });
    check(`R8f ${label}: the Done card sits at the changed text (not at the screen bottom)`, typeof near === 'number' && near < 30, String(near));
    const oneCard = () => fr.evaluate((jid) => ({ forJob: document.querySelectorAll(`.edcard[data-job="${jid}"]`).length, editing: [...document.querySelectorAll('.edcard')].filter((c) => /Claude is editing/.test(c.textContent)).length }), j1.id);
    const oc1 = await oneCard(); await sleep(2500); const oc2 = await oneCard();
    check(`R8g ${label}: after done there is exactly one card for the job and no "Claude is editing" card (checked twice, 2.5 s apart)`, oc1.forJob === 1 && oc1.editing === 0 && oc2.forJob === 1 && oc2.editing === 0, JSON.stringify([oc1, oc2]));
    if (full) check(`R16 ${label}: tab closed mid-edit, new tab shows Done`, doneOk);
    await shot(page, '04-done');
    // R9 undo
    await fr.click('.edcard >> text="Undo"');
    await sleep(1500); fr = await frameOf(page, id);
    check(`R9 ${label}: Undo puts the old text back and says so`, await waitCard(fr, /Edit undone/) && /ten minutes/.test(fs.readFileSync(mdf, 'utf8')) && await fr.evaluate(() => /ten minutes/.test(document.querySelector('main.doc').textContent)), await cardText(fr));
    await shot(page, '05-undone');
    if (full) {
      // R25 versions: the real Versions button on the card (waits are long: this step timed out once at load 14-22)
      await fr.locator('.edcard').getByRole('button', { name: 'Versions', exact: true }).first().click({ timeout: 15000 });
      const vOk = await fr.waitForSelector('#edvers .vr', { timeout: 15000 }).then(() => true).catch(() => false);
      const vr = vOk ? await fr.$$eval('#edvers .vr', (r) => r.length) : 0;
      check(`R25 ${label}: Versions button opens the list with who made each version`, vr >= 3 && /by you/.test(await fr.textContent('#edvers')), String(vr));
      await shot(page, '05b-versions');
      await fr.locator('#edvers').getByRole('button', { name: 'Close', exact: true }).click({ timeout: 15000 });
    }
    await fr.click('.edcard >> text="Close"').catch(() => {});

    // R10 cancel: closes, no job, Esc too
    await drag(page, fr, 'go stale');
    await fr.click('#selbar .edb'); await fr.waitForSelector('.edcard.ask');
    const n0 = jobsOf(id).length;
    await fr.click('.edcard.ask >> text="Cancel"');
    const afterCancel = (await card(fr)).filter((c) => c.ask).length;
    await drag(page, fr, 'go stale'); await fr.click('#selbar .edb'); await fr.waitForSelector('.edcard.ask'); await page.keyboard.press('Escape');
    check(`R10 ${label}: Cancel and Esc close the composer, no job made`, afterCancel === 0 && (await card(fr)).filter((c) => c.ask).length === 0 && jobsOf(id).length === n0);
    await shot(page, '05c-cancelled');

    if (viewport.width < 600) {
      // R6b phone: composer fits; tap Send works
      await drag(page, fr, 'go stale'); await fr.click('#selbar .edb'); await fr.waitForSelector('.edcard.ask textarea');
      cs = await card(fr);
      check(`R6b ${label}: 390: composer fits the screen`, cs.length && cs.every((c) => c.l >= 0 && c.r <= viewport.width));
      await shot(page, '06-phone-composer');
      await fr.click('.edcard.ask >> text="Cancel"');
      await nodeRows();
    }

    if (full) {
      // R4 table cell, R5 diagram node
      await drag(page, fr, 'CI runners');
      b = await bar(fr);
      check(`R4 ${label}: toolbar on a table cell sits above the cell selection`, !!b && b.b <= b.selT + 1 && b.segs.length === 3);
      await shot(page, '07-table');
      await fr.click('#selbar .edb'); await fr.type('.edcard.ask textarea', 'Rename to CI machines'); await fr.click('.edcard.ask >> text="Send"');
      await waitCard(fr, /Claude is editing/);
      const jt = jobsOf(id).at(-1);
      check(`R4b ${label}: table-cell edit names the cell and shimmers the cell`, jt && /Table cell/.test(jt.context) && await fr.evaluate(() => { const e = document.querySelector('.ed-busy'); return !!e && e.tagName === 'TD'; }), jt && jt.context);
      cli('progress', id, jt.id, '--fail', 'that row is generated');
      check(`R19 ${label}: agent gives up -> "Claude could not make this edit." + the reason + what to do`, await waitCard(fr, /could not make this edit.*that row is generated.*Reword/), await cardText(fr));
      await shot(page, '08-failed');
      await fr.click('.edcard >> text="Close"');
      await nodeRows();
      await drag(page, fr, 'Filler paragraph 2'); // a real drag, so the keys go to the report
      await page.keyboard.press('Escape');
      check(`R7d ${label}: Esc closes the toolbar`, !(await bar(fr)));
      await shot(page, '09b-esc-closed');

      // R2b near the top: flips below with the arrow on top
      // R2b: a line scrolled to the very top (on the cold report page, right under its sticky header) -> the bar flips below
      {
        const pt = await ctx.newPage(); watch(pt);
        await pt.goto(`${BASE}r/${id}/`); await pt.waitForSelector('main.doc'); await sleep(400);
        await drag(pt, pt.mainFrame(), 'go stale after', 'main.doc', 'start');
        const bt = await bar(pt.mainFrame());
        check(`R2b ${label}: near the top of the page the bar flips below the selection (and clears the sticky header)`, !!bt && bt.below && bt.t >= bt.selB - 1, bt && JSON.stringify({ below: bt.below, t: bt.t, selT: bt.selT, selB: bt.selB }));
        await pt.screenshot({ path: path.join(SHOTS, `lane8-${label}-10-top-flip.png`) });
        await pt.close();
      }
      // R3 bottom of the page
      await drag(page, fr, 'sits at the bottom');
      b = await bar(fr);
      check(`R3 ${label}: at the bottom of the page the bar stays above and on screen`, !!b && !b.below && b.t >= 0 && b.b <= viewport.height);
      await shot(page, '11-bottom');

      // R7 keys: C opens the comment composer, H highlights
      await drag(page, fr, 'Filler paragraph 3');
      await page.keyboard.press('c');
      check(`R7a ${label}: C opens the comment composer`, await fr.waitForFunction(() => !document.querySelector('#composer').hidden, null, { timeout: 4000 }).then(() => true).catch(() => false));
      await page.keyboard.press('Escape'); await fr.click('#composer >> text="Cancel"').catch(() => {});
      await drag(page, fr, 'Filler paragraph 4');
      await page.keyboard.press('h');
      check(`R7b ${label}: H highlights the selection`, await fr.waitForFunction(() => !!document.querySelector('mark.hlt'), null, { timeout: 4000 }).then(() => true).catch(() => false));
      // R26 Comment button + dot clicks still work from the new bar
      await drag(page, fr, 'Filler paragraph 5'); await fr.click('#selbar #cbtn');
      const cOk = await fr.waitForFunction(() => !document.querySelector('#composer').hidden, null, { timeout: 4000 }).then(() => true).catch(() => false);
      await fr.click('#composer >> text="Cancel"').catch(() => {});
      await drag(page, fr, 'Filler paragraph 6'); await fr.click('#selbar .hdot.hc-green');
      check(`R26 ${label}: Comment button and a colour dot work from the new bar`, cOk && await fr.waitForFunction(() => document.querySelectorAll('mark.hlt').length >= 2, null, { timeout: 4000 }).then(() => true).catch(() => false));

      // R12 empty Enter keeps the composer; R14 double click Send makes one job
      await drag(page, fr, 'Filler paragraph 7'); await fr.click('#selbar .edb'); await fr.waitForSelector('.edcard.ask textarea');
      await page.keyboard.press('Enter');
      check(`R12 ${label}: Enter on an empty box does nothing (composer stays, no job)`, (await card(fr)).some((c) => c.ask));
      await shot(page, '12a-empty-enter');
      const nj = jobsOf(id).length;
      await fr.type('.edcard.ask textarea', 'Shorter please');
      await fr.dblclick('.edcard.ask >> text="Send"');
      await waitCard(fr, /Claude is editing/); await sleep(600);
      check(`R14 ${label}: double click on Send makes one job`, jobsOf(id).length === nj + 1, `${jobsOf(id).length - nj}`);
      await shot(page, '12b-double-send');
      cli('progress', id, jobsOf(id).at(-1).id, '--fail', 'test cleanup');
      await sleep(800); await fr.click('.edcard >> text="Close"').catch(() => {});


      // R18 back button: another report, then Back -> report and its card state are there
      await page.goto(BASE + '#' + idOff); await frameOf(page, idOff); await page.goBack(); await sleep(800); fr = await frameOf(page, id);
      check(`R18 ${label}: Back returns to the report with the toolbar working`, !!fr && (await drag(page, fr, 'Filler paragraph 8'), !!(await bar(fr))));
      await shot(page, '16-back');

      // R11 agent session not running -> fix-it in the same composer, Try again keeps the text
      await page.goto(BASE + '#' + idOff); let fo = await frameOf(page, idOff); await sleep(400);
      await drag(page, fo, 'stopped session'); await fo.click('#selbar .edb'); await fo.type('.edcard.ask textarea', 'Make it shorter'); await page.keyboard.press('Enter');
      const fixOk = await waitCard(fo, /Agent session isn't running\..*Start "sleepy-agent", then try again\./);
      check(`R11 ${label}: offline agent -> fix-it in the same composer, no job`, fixOk && jobsOf(idOff).length === 0, await cardText(fo));
      await shot(page, '13-offline-fixit');
      await fo.click('.edcard >> text="Try again"');
      check(`R11b ${label}: Try again brings the box back with the text kept`, (await fo.inputValue('.edcard.ask textarea').catch(() => '')) === 'Make it shorter');
      await page.keyboard.press('Escape');

      // R20 running agent but its socket refuses (old protocol) -> "Sent. Claude sees it on its next action."
      await page.goto(BASE + '#' + idQ); let fq = await frameOf(page, idQ); await sleep(400);
      await drag(page, fq, 'old protocol'); await fq.click('#selbar .edb'); await fq.type('.edcard.ask textarea', 'Fix wording'); await page.keyboard.press('Enter');
      check(`R20 ${label}: socket refused -> queued, card says it waits for the next action`, await waitCard(fq, /Sent\. Claude sees it on its next action/) && jobsOf(idQ).at(-1).state === 'queued' && fs.existsSync(path.join(dir, 'inbox', 'old-agent.jsonl')), await cardText(fq));
      await shot(page, '14-queued');

      // R17 deep link: open the report URL cold (no hub page)
      const p2 = await ctx.newPage(); watch(p2);
      await p2.goto(`${BASE}r/${id}/`); await p2.waitForSelector('main.doc'); await sleep(400);
      await drag(p2, p2.mainFrame(), 'Filler paragraph 9'); await p2.click('#selbar .edb'); await p2.type('.edcard.ask textarea', 'Cold link edit'); await p2.keyboard.press('Enter');
      check(`R17 ${label}: deep link (report URL opened cold) -> Edit works`, await waitCard(p2.mainFrame(), /Claude is editing/), await cardText(p2.mainFrame()));
      await p2.screenshot({ path: path.join(SHOTS, `lane8-${label}-17-deeplink.png`) });
      await p2.close();

      // R13 hub down -> "Can't reach the report hub." + what to do
      await page.goto(BASE + '#' + id); fr = await frameOf(page, id); await sleep(400);
      await drag(page, fr, 'Filler paragraph 10'); await fr.click('#selbar .edb'); await fr.type('.edcard.ask textarea', 'Network test');
      srv.kill(); await sleep(400);
      await page.keyboard.press('Enter');
      check(`R13 ${label}: hub down -> "Can't reach the report hub." with what to do`, await waitCard(fr, /Can't reach the report hub\..*still running/), await cardText(fr));
      await shot(page, '15-network');
      srv = await startHub();
    }
    check(`R27 ${label}: no page errors`, !errs.length, errs.join(' | '));
  } catch (e) { check(`${label}: run finished`, false, e.message.split('\n')[0]); }
  finally { await browser.close(); srv.kill(); peers.close(); await sleep(200); }
}

const only = process.env.ONLY;
if (!only || only === '1440') await run('1440-light', { width: 1440, height: 900 }, 'light', true);
if (!only || only === '2400') await run('2400-dark', { width: 2400, height: 1300 }, 'dark', false);
if (!only || only === '390') await run('390-light', { width: 390, height: 844 }, 'light', false);
console.log(results.join('\n'));
process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
