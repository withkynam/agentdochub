import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addReport } from '../hub.mjs';
import { createHubServer } from '../serve-report.mjs';

// Server-side speed budget (the browser side is scripts/perf-check.mjs). Median of 15 runs, ms.
const BUDGET = { hubJson: 30, reportPage: 30, commentSave: 25, search: 40 };
const median = (a) => a.sort((x, y) => x - y)[Math.floor(a.length / 2)];

test('speed budget: hub.json, report page, comment save, search stay fast with 30 reports', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'perf-'));
  const demo = fs.readFileSync(new URL('../../examples/demo-report.md', import.meta.url), 'utf8');
  let id;
  for (let i = 0; i < 30; i++) { const f = path.join(dir, `r${i}.md`); fs.writeFileSync(f, demo.replace(/^# .*/m, `# Report ${i}`)); id = addReport(dir, f, { folder: `F${i % 4}` }); }
  const srv = createHubServer(dir, { live: false }).listen(0);
  await new Promise((r) => srv.once('listening', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const time = async (fn) => { const out = []; for (let i = 0; i < 15; i++) { const t = performance.now(); await fn(); out.push(performance.now() - t); } return median(out); };
  const got = {
    hubJson: await time(() => fetch(base + '/hub.json').then((r) => r.json())),
    reportPage: await time(() => fetch(`${base}/r/${id}/`).then((r) => r.text())),
    commentSave: await time(() => fetch(`${base}/r/${id}/comments`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'add', author: 'you', text: 'x', anchor: { quote: 'canary' } }) }).then((r) => r.json())),
    search: await time(() => fetch(base + '/search?q=checkout').then((r) => r.json())),
  };
  srv.close();
  for (const [k, v] of Object.entries(got)) assert.ok(v < BUDGET[k], `${k}: ${v.toFixed(1)} ms > budget ${BUDGET[k]} ms`);
});
