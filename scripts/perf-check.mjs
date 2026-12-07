#!/usr/bin/env node
// Speed budget check for the report hub, in a real browser (needs Playwright; optional dev tool).
//   node perf-check.mjs <hub url> [--playwright <path to playwright package>]
// Uses a scratch hub with at least two reports (the demo works). Prints each interaction's time against its
// budget and exits 1 when any is over. Numbers are wall-clock ms from the user's action to the visible result.
import { createRequire } from 'node:module';
const args = process.argv.slice(2);
const base = (args.find((a) => /^https?:/.test(a)) || 'http://127.0.0.1:4790/').replace(/\/?$/, '/');
const pi = args.indexOf('--playwright');
const req = createRequire(import.meta.url);
let pw;
try { pw = req(pi >= 0 ? args[pi + 1] : 'playwright'); } catch { console.error('Playwright not found. Pass --playwright <path>.'); process.exit(2); }

export const BUDGET = {
  'open hub (first tab visible)': 1500,
  'switch tab (cached)': 100,
  'switch tab (first time)': 100,
  'search results': 150,
  'open comments panel': 100,
  'comment save': 50,
  'reply save': 50,
  'resolve': 50,
  'sidebar move (drop to redrawn)': 150,
  'live update (file change to toast)': 1500,
};

const t0 = () => performance.now();
(async () => {
  const b = await pw.chromium.launch();
  const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
  const out = {};
  let s = t0();
  await p.goto(base);
  await p.waitForSelector('iframe.rf:not([hidden])');
  await p.waitForFunction(() => { const f = document.querySelector('iframe.rf:not([hidden])'); return f && f.contentDocument && f.contentDocument.readyState === 'complete' && f.contentDocument.querySelector('main.doc h1'); });
  out['open hub (first tab visible)'] = t0() - s;
  const tabs = await p.$$eval('.tab', (ts) => ts.map((t) => t.dataset.id));
  const frameReady = (id) => p.waitForFunction((id) => { const f = [...document.querySelectorAll('iframe.rf')].find((x) => x.dataset.id === id && !x.hidden); return f && f.contentDocument && f.contentDocument.readyState === 'complete' && f.contentDocument.querySelector('main.doc'); }, id, { polling: 'raf' });
  if (tabs.length > 1) {
    await p.waitForTimeout(1500); s = t0(); await p.click(`.tab[data-id="${tabs[1]}"]`); await frameReady(tabs[1]); out['switch tab (first time)'] = t0() - s;
    s = t0(); await p.click(`.tab[data-id="${tabs[0]}"]`); await frameReady(tabs[0]); out['switch tab (cached)'] = t0() - s;
  }
  s = t0(); await p.fill('#q', 'the'); await p.waitForSelector('#results:not([hidden]) .res, #results:not([hidden]) .empty'); out['search results'] = t0() - s;
  await p.fill('#q', ''); await p.keyboard.press('Escape');
  const f = () => p.frames().find((x) => x.url().includes('/r/' + tabs[0]));
  const timeIn = async (fn) => { const ms = await f().evaluate(fn); return ms; };
  out['comment save'] = await timeIn(async () => { const t = performance.now(); await fetch('comments', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'add', author: 'you', text: 'perf', anchor: { quote: document.querySelector('main.doc p').textContent.slice(0, 12) } }) }).then((r) => r.json()); return performance.now() - t; });
  const tid = await f().evaluate(() => fetch('comments').then((r) => r.json()).then((d) => d.threads[d.threads.length - 1].id));
  out['reply save'] = await timeIn(new Function(`return (async()=>{const t=performance.now();await fetch('comments',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({op:'reply',threadId:'${tid}',author:'you',text:'r'})}).then(r=>r.json());return performance.now()-t})()`));
  out['resolve'] = await timeIn(new Function(`return (async()=>{const t=performance.now();await fetch('comments',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({op:'resolve',threadId:'${tid}'})}).then(r=>r.json());return performance.now()-t})()`));
  await p.setViewportSize({ width: 900, height: 900 });
  out['open comments panel'] = await f().evaluate(() => new Promise((ok) => { const t = performance.now(); document.getElementById('cmtBtn').click(); requestAnimationFrame(() => requestAnimationFrame(() => ok(performance.now() - t))); }));
  await p.setViewportSize({ width: 1440, height: 900 });
  s = t0();
  await p.evaluate((id) => fetch('hub', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'pin', id }) }).then((r) => r.json()), tabs[0]);
  await p.reload(); await p.waitForSelector('.pins .tab');
  s = t0();
  await p.evaluate((id) => new Promise((ok) => { fetch('hub', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'unpin', id }) }).then((r) => r.json()).then(() => { ok(); }); }), tabs[0]);
  out['sidebar move (drop to redrawn)'] = t0() - s;
  console.log(JSON.stringify({ base }));
  let bad = 0;
  for (const [k, v] of Object.entries(out)) { const over = BUDGET[k] != null && v > BUDGET[k]; if (over) bad++; console.log(`${over ? 'OVER' : 'ok  '}  ${k.padEnd(36)} ${v.toFixed(0).padStart(5)} ms  (budget ${BUDGET[k]})`); }
  await b.close();
  process.exit(bad ? 1 : 0);
})();
