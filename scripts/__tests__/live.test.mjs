import { test } from 'node:test';
import assert from 'node:assert/strict';
import './tmp-clean.mjs'; // removes this file's temp dirs on exit
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { diff, createLive, snapshot } from '../live.mjs';
import { addReport, renderInto } from '../hub.mjs';
import { reportTemplate } from '../report-lib.mjs';
process.env.REPORT_TZ = 'UTC';

test('live diff: hub, report, comments, design events', () => {
  const a = { hub: 1, design: 1, hubUi: 1, r: { x: { html: 1, md: 1, comments: 1, decisions: 1, checklist: 1 } } };
  const b = { hub: 2, design: 2, hubUi: 1, r: { x: { html: 2, md: 1, comments: 2, decisions: 1, checklist: 1 }, y: { html: 1 } } };
  assert.deepEqual(diff(a, b), [{ type: 'hub' }, { type: 'design' }, { type: 'report', id: 'x' }, { type: 'comments', id: 'x' }]);
  assert.deepEqual(diff(null, b), []);
});

test('live: an edited report.md is re-rendered and pushed as a report event', async () => {
  const store = fs.mkdtempSync(path.join(os.tmpdir(), 'live-'));
  const src = path.join(store, 'a.md'); fs.writeFileSync(src, '# A\n\nfirst\n');
  const id = addReport(store, src, {});
  const lv = createLive(store, { render: renderInto });
  const got = [];
  lv.route({ on() {} }, { writeHead() {}, write(l) { if (l.startsWith('data:')) got.push(JSON.parse(l.slice(5))); } });
  lv.tick();
  const md = path.join(store, 'reports', id, 'report.md');
  fs.writeFileSync(md, '# A\n\nsecond version\n');
  const t = new Date(Date.now() + 5000); fs.utimesSync(md, t, t);
  lv.tick();
  assert.ok(got.some((e) => e.type === 'report' && e.id === id), JSON.stringify(got));
  assert.match(fs.readFileSync(path.join(store, 'reports', id, 'report.html'), 'utf8'), /second version/);
  lv.stop();
});

test('hub page listens for server events and keeps the reader state on reload', () => {
  const hub = fs.readFileSync(new URL('../../templates/hub.html', import.meta.url), 'utf8');
  const rep = reportTemplate();
  assert.match(hub, /new EventSource\('events'\)/);
  assert.match(hub, /New tab: /);
  assert.match(hub, /setInterval\(poll,2000\)/);
  assert.match(rep, /function saveState\(\)/);
  assert.match(rep, /api\(\)\.then\(restoreState\)/);
  assert.match(rep, /New reply on comment /);
});
