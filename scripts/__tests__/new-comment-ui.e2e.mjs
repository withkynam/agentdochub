// Real-browser check of "+ New Comment": a free comment on the whole report, with no anchor (not part of `node --test`).
//   PLAYWRIGHT=<path to the playwright package> node scripts/__tests__/new-comment-ui.e2e.mjs [shotDir]
// Scratch store + hub on a free port; REPORT_DELIVER_ALLOW names only the fake owner session (no socket, so a tag is queued).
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
const SHOTS = process.argv[2] || path.join(os.tmpdir(), 'new-comment-shots');
fs.mkdirSync(SHOTS, { recursive: true });
const { startHub } = await import('./hub-proc.mjs');
const { pending } = await import(path.join(S, 'agent-link.mjs'));
const { applyToFile } = await import(path.join(S, 'comments-store.mjs'));
const results = [];
const check = (name, ok, extra = '') => results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' - ' + String(extra).replace(/\n/g, ' ⏎ ') : ''}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const OWN = 'newc-owner-tmp';
const MD = '# Launch plan\n\nIntro line above the first heading.\n\n## Costs\n\nThe build takes ten minutes on every push.\n\n## Risks\n\nThe cache can go stale after a deploy.\n';
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

function store() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'newc-')), cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'newc-cwd-'));
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'newc-bin-'));
  fs.writeFileSync(path.join(bin, 'claude'), '#!/usr/bin/env node\nconsole.log("");\n', { mode: 0o755 }); // never a real claude
  const agents = path.join(dir, 'agents.json');
  fs.writeFileSync(agents, JSON.stringify([{ pid: 4343, id: 'bbbb2222', kind: 'background', name: OWN, sessionId: 'sid-newc-fake', status: 'idle', state: 'done', cwd, startedAt: 5 }]));
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, REPORT_HUB_DIR: dir, REPORT_TZ: 'UTC', REPORT_NO_AUTOSTART: '1', REPORT_TEAM_SYNC: 'off', REPORT_TEAM_GH: 'off', REPORT_TEAM_AGENTS: 'off' };
  const md = path.join(dir, 'n.md'); fs.writeFileSync(md, MD);
  const id = execFileSync('node', [path.join(S, 'hub.mjs'), 'add', md, '--author', OWN], { env, encoding: 'utf8' }).match(/^added (\S+)/m)[1];
  return { dir, cwd, bin, env, id, md, agents, cf: path.join(dir, 'reports', id, 'comments.json') };
}

async function run(L, viewport, scheme) {
  const phone = viewport.width < 900, st = store();
  applyToFile(st.cf, { op: 'add', anchor: { quote: 'Intro line above' }, text: 'An anchored comment at the top', author: 'you' });
  const h = await startHub(S, st.env, { allow: [OWN], args: ['--agents-file', st.agents] });
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport, colorScheme: scheme, hasTouch: phone, isMobile: phone }); page.setDefaultTimeout(8000);
    const errs = []; page.on('pageerror', (e) => errs.push(e.message));
    page.on('dialog', (d) => { errs.push(`browser dialog: ${d.message()}`); d.dismiss().catch(() => {}); });
    const shot = (n) => page.screenshot({ path: path.join(SHOTS, `${L}-${n}.png`) });
    const frame = async () => { for (let i = 0; i < 100; i++) { const fr = page.frames().find((x) => x.url().includes(`/r/${st.id}/`)); if (fr) { try { await fr.waitForSelector('main.doc', { timeout: 2000 }); return fr; } catch {} } await sleep(100); } throw new Error('report frame not found'); };
    const tap = async (fr, sel) => { if (!phone) return fr.click(sel); const loc = fr.locator(sel).first(); await loc.waitFor({ state: 'visible' }); await loc.evaluate((e) => e.scrollIntoView({ block: 'center' })); await sleep(150); const b = await loc.boundingBox(); return page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2); };
    const openThreads = async (fr) => { if (phone && (await fr.isVisible('#cfab'))) { await tap(fr, '#cfab'); await sleep(600); } };
    const threads = () => JSON.parse(fs.readFileSync(st.cf, 'utf8')).threads;

    await page.goto(`${h.base}#${st.id}`);
    let fr = await frame();
    await openThreads(fr);
    // 1. the button: at the top of the comments header, above the Agent Session line, a real target
    await fr.waitForSelector('#newCmt');
    const pos = await fr.evaluate(() => { const b = document.querySelector('#newCmt').getBoundingClientRect(), o = document.querySelector('#ownerbar').getBoundingClientRect(), f = document.querySelector('#cfilter').getBoundingClientRect(); return { text: document.querySelector('#newCmt').textContent, above: b.bottom <= Math.min(f.top, o.display === 'none' ? 1e9 : o.top + 1) + 1 || b.bottom <= f.top + 1, h: b.height, inView: b.left >= 0 && b.right <= innerWidth + 0.5 }; });
    check(`${L}: button reads "+ New Comment"`, /New Comment/.test(pos.text), pos.text);
    check(`${L}: button sits above the filter chips`, pos.above, JSON.stringify(pos));
    check(`${L}: button is tall enough to hit`, pos.h >= (phone ? 30 : 26), pos.h);
    check(`${L}: button fits the screen`, pos.inView);
    await shot('1-header');
    // 2. click -> the shared composer, no quote, nothing marked in the report
    await tap(fr, '#newCmt'); await sleep(400);
    const comp = await fr.evaluate(() => { const c = document.querySelector('#composer'); return { open: !c.hidden, label: (c.querySelector('.q') || {}).textContent || '', clip: !!c.querySelector('.mclip'), focused: document.activeElement && document.activeElement.tagName, pend: !!(window.CSS && CSS.highlights && CSS.highlights.get('cm-pending')) }; });
    check(`${L}: composer opens with "General comment"`, comp.open && comp.label === 'General comment', JSON.stringify(comp));
    check(`${L}: composer has the attach button (shared media)`, comp.clip);
    check(`${L}: nothing in the report is marked as pending`, !comp.pend);
    // 3. paste an image + type with a tag, send
    const ta = '#composer textarea';
    await fr.locator(ta).evaluate((t, b) => { const bin = atob(b), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); const dt = new DataTransfer(); dt.items.add(new File([u], 'shot.png', { type: 'image/png' })); t.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); }, PNG);
    await fr.locator(ta).click(); await page.keyboard.type('Overall this reads well. Can you add a summary table? @claude please');
    await sleep(800);
    await shot('2-composer');
    for (let i = 0; i < 30 && !(await fr.evaluate(() => !!document.querySelector('#composer .mitem:not(.up), #composer img'))); i++) await sleep(100);
    await tap(fr, '#composer .btn.pri'); await sleep(1200);
    const saved = threads().filter((t) => t.anchor && t.anchor.general);
    const t = saved[0] || { anchor: {}, messages: [{}] };
    check(`${L}: one general thread saved`, saved.length === 1, JSON.stringify(threads().map((x) => x.anchor)));
    check(`${L}: saved anchor has no quote and no heading`, t.anchor.quote === '' && t.anchor.headingId === '' && !t.anchor.block);
    check(`${L}: saved with the image`, (t.messages[0].files || []).length === 1, JSON.stringify(t.messages[0].files || []));
    // 4. the card: first in "Top of the report", label, thumbnail, not "lost its place"
    const card = await fr.evaluate((id) => { const c = document.querySelector(`.th[data-t="${id}"]`); if (!c) return null; const first = document.querySelector('#threads .sech'); const cards = [...document.querySelectorAll('#threads .th')]; return { q: c.querySelector('.q').textContent, det: c.classList.contains('detached') || !!document.querySelector('.dethead'), img: !!c.querySelector('img'), group: first && first.textContent, firstCard: cards[0] && cards[0].dataset.t === id && cards.every((x) => x === c || x.getBoundingClientRect().top > c.getBoundingClientRect().top) }; }, t.id);
    check(`${L}: card shows "General comment"`, card && card.q === 'General comment', JSON.stringify(card));
    check(`${L}: card is first, in "Top of the report"`, card && card.firstCard && /Top of the report/.test(card.group || ''), JSON.stringify(card));
    check(`${L}: never "lost its place"`, card && !card.det);
    check(`${L}: card shows the image`, card && card.img);
    const counts = await fr.evaluate(() => Object.fromEntries([...document.querySelectorAll('#cfilter .chip')].map((c) => [c.dataset.f, c.querySelector('b').textContent])));
    check(`${L}: Open count includes it (2)`, counts.open === '2', JSON.stringify(counts));
    await shot('3-saved');
    // 4b. the other places that show a thread's quote say "General comment", never an empty “”
    await tap(fr, `.th[data-t="${t.id}"] .xpb`); await sleep(500);
    const tpq = await fr.evaluate(() => { const q = document.querySelector('#tpanel:not([hidden]) .tp-quote'); return q ? q.textContent : null; });
    check(`${L}: expanded panel says "General comment"`, tpq === 'General comment', tpq);
    await shot('3b-panel');
    await page.keyboard.press('Escape'); await sleep(500);
    if (await fr.isVisible('#tpanel:not([hidden])')) { const back = fr.locator('#tpanel button', { hasText: /Back|Collapse|Close/ }).first(); if (await back.count()) await back.click(); await sleep(400); }
    await openThreads(fr);
    await tap(fr, `.th[data-t="${t.id}"] .clb`); await sleep(500);
    const row = await fr.evaluate((id) => { const r = document.querySelector(`[data-t="${id}"] .cq`), c = r && r.closest('.th'), cards = [...document.querySelectorAll('#threads .th')]; return r ? { first: cards.every((x) => x === c || x.getBoundingClientRect().top > c.getBoundingClientRect().top), step: (document.querySelector('#cpos') || {}).textContent, cq: r.textContent, aria: (r.closest('[aria-label]') || {}).getAttribute ? r.closest('[aria-label]').getAttribute('aria-label') : '' } : null; }, t.id);
    check(`${L}: collapsed row says "General comment"`, row && row.cq === 'General comment' && /Collapsed thread: General comment\./.test(row.aria || ''), JSON.stringify(row));
    check(`${L}: collapsed, it stays first and in the stepper count`, row && row.first && /\/ 2$/.test(row.step || ''), JSON.stringify(row));
    await shot('3c-collapsed');
    await tap(fr, `[data-t="${t.id}"] .cq`); await sleep(500);
    // 5. delivery: the tag reached the owner's inbox (queued, no socket) with no quote
    for (let i = 0; i < 40 && !pending(st.dir, OWN).length; i++) await sleep(100);
    const msg = pending(st.dir, OWN).map((m) => m.text).join('\n');
    check(`${L}: tag delivered to the agent session`, msg.length > 0, msg.slice(0, 200));
    check(`${L}: delivery says "General comment (no anchor)"`, msg.includes(`#${t.id} General comment (no anchor)`), msg.slice(0, 400));
    check(`${L}: delivery has no empty quote`, !msg.includes(`#${t.id} ""`));
    // 6. reload: still there; an update of the report text does not detach it
    execFileSync('node', [path.join(S, 'hub.mjs'), 'update', st.id, st.md], { env: st.env, encoding: 'utf8' });
    await page.reload(); fr = await frame(); await openThreads(fr); await sleep(500);
    const after = await fr.evaluate((id) => { const c = document.querySelector(`.th[data-t="${id}"]`); return c ? { q: c.querySelector('.q').textContent, det: c.classList.contains('detached'), img: !!c.querySelector('img') } : null; }, t.id);
    check(`${L}: persists after reload with its image`, after && after.q === 'General comment' && after.img, JSON.stringify(after));
    check(`${L}: not detached after a report update`, after && !after.det && !threads().find((x) => x.id === t.id).detached);
    // 7. resolve it: Resolved count includes it
    await tap(fr, `.th[data-t="${t.id}"] .thh .ib:last-child`); await sleep(700);
    const c2 = await fr.evaluate(() => Object.fromEntries([...document.querySelectorAll('#cfilter .chip')].map((c) => [c.dataset.f, c.querySelector('b').textContent])));
    check(`${L}: resolving counts it under Resolved`, c2.resolved === '1' && c2.open === '1', JSON.stringify(c2));
    await shot('4-after-reload');
    // 8. Export → PDF with comments: the printed list says "General comment" (print stubbed; desktop report page)
    if (!phone) {
      const rp = await browser.newPage({ viewport, colorScheme: scheme });
      await rp.addInitScript(() => { window.__printed = []; window.print = () => { const l = document.querySelector('#printComments'); window.__printed.push(l ? l.innerText.replace(/\s+/g, ' ').trim() : ''); }; });
      await rp.goto(`${h.base}r/${st.id}/`); await rp.waitForSelector('main.doc'); await sleep(600);
      await rp.click('#exportBtn'); await rp.waitForSelector('.expp'); await sleep(200);
      const sw = rp.locator('.expp .expsw[data-exp="comments"]');
      const on = await sw.evaluate((e) => e.getAttribute('aria-checked') === 'true' || e.getAttribute('aria-pressed') === 'true' || e.classList.contains('on'));
      if (!on) await sw.click();
      const pdf = rp.locator('.expp [data-fmt="pdf"], .expp >> text=PDF').first(); if (await pdf.count()) await pdf.click().catch(() => {});
      await rp.click('.expp .expgo');
      await rp.waitForFunction(() => (window.__printed || []).length > 0, null, { timeout: 5000 }).catch(() => {});
      const list = await rp.evaluate(() => (window.__printed || [])[0] || '');
      check(`${L}: printed comment list says "General comment"`, /\d+\. General comment/.test(list) && !/“”/.test(list), list.slice(0, 200));
      await rp.close();
    }
    const wide = await fr.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
    check(`${L}: no sideways scroll`, wide);
    check(`${L}: no page errors`, !errs.length, errs.join(' | '));
  } finally { await browser.close(); h.stop(); for (const d of [st.dir, st.cwd, st.bin]) fs.rmSync(d, { recursive: true, force: true }); }
}

await run('1440-light', { width: 1440, height: 900 }, 'light');
await run('2400-dark', { width: 2400, height: 1300 }, 'dark');
await run('390-touch', { width: 390, height: 844 }, 'light');
console.log(results.join('\n'));
console.log(`shots: ${SHOTS}`);
process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
