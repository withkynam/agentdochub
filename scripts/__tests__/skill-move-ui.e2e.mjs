// Real-browser check for the skill split: the hub works from the new folder (.claude/skills/agentdochub) AND from
// the old path (.claude/skills/vc-review-situation/scripts, a compat symlink), as lane briefs and the live hub use it.
// For each path: `hub.mjs add` through that path, start the hub through that path, open the report, and check:
//   - the page renders (title, TL;DR, a chart/flow block), every request (templates, /ui, /vendor) answers < 400;
//   - a real-click reply on a comment saves and shows on the card;
//   - no sideways scroll, no dialogs, no page errors.
// 1440 light, 2400 dark, 390 touch. Scratch store, fake session names only.
//   PLAYWRIGHT=<path to playwright> node scripts/__tests__/skill-move-ui.e2e.mjs [shotDir]
import fs from 'node:fs';
import os from 'node:os';
import './tmp-clean.mjs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
let chromium; try { ({ chromium } = require(process.env.PLAYWRIGHT || 'playwright')); } catch { console.error('Playwright not found: set PLAYWRIGHT=<path to the playwright package>'); process.exit(2); }
const here = path.dirname(fileURLToPath(import.meta.url)), NEW = path.join(here, '..');
// The old path exists only inside the harness repo (two folders side by side); a standalone copy checks the new path only.
const OLD = path.join(NEW, '..', '..', 'vc-review-situation', 'scripts');
const PATHS = [['new', NEW]];
if (fs.existsSync(path.join(OLD, 'hub.mjs'))) PATHS.push(['old', OLD]);
const SHOTS = process.argv[2] || path.join(os.tmpdir(), 'skill-move-shots');
fs.mkdirSync(SHOTS, { recursive: true });
const { startHub } = await import('./hub-proc.mjs');
const results = [];
const check = (name, ok, extra = '') => { results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' - ' + extra : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const FAKE = 'skill-move-fake-agent';
const MD = '# Move check\n\n> **TL;DR** Updated 10:00 UTC. The hub runs from its new folder.\n\n## Steps\n\n```flow\n{"steps":["Add","Render","Comment"]}\n```\n\n## Risks\n\nThe old path must keep working for lane briefs.\n';

async function run(which, S, label, viewport, scheme) {
  const L = `${which}-path ${label}`, phone = viewport.width < 900;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'move-'));
  const env = { ...process.env, REPORT_HUB_DIR: dir, REPORT_TZ: 'UTC', REPORT_NO_AUTOSTART: '1', REPORT_TEAM_SYNC: 'off', REPORT_TEAM_GH: 'off', REPORT_TEAM_AGENTS: 'off', REPORT_DELIVER_ALLOW: '', REPORT_HUB_DELIVER_ONLY: 'none-tmp' };
  const md = path.join(dir, 'move.md'); fs.writeFileSync(md, MD);
  const out = execFileSync('node', [path.join(S, 'hub.mjs'), 'add', md, '--author', FAKE], { env, encoding: 'utf8' });
  const id = out.match(/^added (\S+)/m)[1];
  check(`${L}: hub.mjs add through the ${which} path made a report`, !!id && fs.existsSync(path.join(dir, 'reports', id)), out.split('\n')[0]);
  const { applyToFile } = await import(path.join(S, 'comments-store.mjs'));
  const cf = path.join(dir, 'reports', id, 'comments.json');
  applyToFile(cf, { op: 'add', anchor: { quote: 'keep working' }, text: 'Do the briefs still work?', author: 'you' });
  const t1 = JSON.parse(fs.readFileSync(cf, 'utf8')).threads[0].id;
  const h = await startHub(S, env);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport, colorScheme: scheme, hasTouch: phone }); page.setDefaultTimeout(8000);
    const errs = [], bad = [];
    page.on('pageerror', (e) => errs.push(e.message));
    page.on('dialog', (d) => { errs.push(`browser dialog: ${d.message()}`); d.dismiss().catch(() => {}); });
    page.on('response', (r) => { if (r.url().startsWith(h.base) && r.status() >= 400) bad.push(`${r.status()} ${r.url().slice(h.base.length)}`); });
    await page.goto(`${h.base}r/${id}/`);
    await page.waitForSelector('main.doc h1');
    await sleep(500);
    const pg = await page.evaluate(() => ({ h1: document.querySelector('main.doc h1').textContent.trim(), tldr: /new folder/.test(document.querySelector('main.doc').textContent), flow: !!document.querySelector('main.doc .flow, main.doc svg, main.doc [data-block="flow"], main.doc .mermaid') }));
    check(`${L}: the report renders (title, TL;DR, flow diagram)`, pg.h1 === 'Move check' && pg.tldr && pg.flow, JSON.stringify(pg));
    await page.screenshot({ path: path.join(SHOTS, `${L.replace(/\W+/g, '-')}-page.png`) });
    if (phone) { await page.tap('#cmtBtn'); await sleep(450); }
    await page.locator(`#threads .th[data-t="${t1}"] button.rlink`).first().click();
    await page.locator(`#threads .th[data-t="${t1}"] .rin textarea`).first().fill('Yes, through the symlink.');
    await page.locator(`#threads .th[data-t="${t1}"] .rin button.pri`).first().click();
    await page.waitForFunction(() => [...document.querySelectorAll('#threads .msg')].some((m) => /through the symlink/.test(m.textContent)), null, { timeout: 6000 }).catch(() => {});
    await sleep(300);
    const shown = await page.evaluate(() => [...document.querySelectorAll('#threads .msg')].some((m) => /through the symlink/.test(m.textContent)));
    const saved = JSON.parse(fs.readFileSync(cf, 'utf8')).threads[0].messages.some((m) => /through the symlink/.test(m.text));
    check(`${L}: a real-click reply shows on the card and is saved in comments.json`, shown && saved, JSON.stringify({ shown, saved }));
    await page.screenshot({ path: path.join(SHOTS, `${L.replace(/\W+/g, '-')}-reply.png`) });
    check(`${L}: every hub request answered < 400 (templates, /ui, /vendor)`, !bad.length, bad.join(' | '));
    check(`${L}: no sideways scroll, no dialogs, no page errors`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1) && !errs.length, errs.join(' | '));
  } catch (e) {
    for (const [i, p] of (browser.contexts().flatMap((x) => x.pages())).entries()) await p.screenshot({ path: path.join(SHOTS, `${L.replace(/\W+/g, '-')}-FAIL-${i}.png`) }).catch(() => {});
    throw e;
  } finally { await browser.close(); h.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
}

for (const [which, S] of PATHS) {
  for (const [label, vp, scheme] of [['1440-light', { width: 1440, height: 900 }, 'light'], ['2400-dark', { width: 2400, height: 1300 }, 'dark'], ['390-touch', { width: 390, height: 844 }, 'light']]) {
    try { await run(which, S, label, vp, scheme); } catch (e) { check(`${which}-path ${label}: run finished`, false, String(e.message).split('\n')[0]); }
  }
}
console.log(results.join('\n'));
console.log(`shots: ${SHOTS}`);
process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
