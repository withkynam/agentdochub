// The dot next to "Claude · <session>" on a reply: live state by session id, same source as the Agent Session pill.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './tmp-clean.mjs'; // removes this file's temp dirs on exit
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addReport } from '../hub.mjs';
import { createHubServer } from '../serve-report.mjs';
import { reportTemplate } from '../report-lib.mjs';

test('/status states: sessionId -> live state (idle is idle, not stopped)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dot-')), src = path.join(dir, 'r.md');
  fs.writeFileSync(src, '# R\n\nAlpha\n');
  addReport(dir, src, { author: 'parent - x' });
  const list = [{ pid: 9, name: 'parent - x', sessionId: 'S1', status: 'idle', state: 'done' }, { pid: 10, name: 'busy one', sessionId: 'S2', status: 'busy', state: 'busy' }];
  const srv = createHubServer(dir, { live: false, teamSync: false, sessions: async () => ({ list }), peers: { sessionsDir: dir, sockDir: dir }, respawn: async () => ({ ok: false, reason: 'test' }) }).listen(0);
  await new Promise((ok) => srv.once('listening', ok));
  const st = await fetch(`http://127.0.0.1:${srv.address().port}/status`).then((x) => x.json());
  srv.close();
  assert.equal(st.states.S1, 'idle');
  assert.equal(st.states.S2, 'working');
  assert.equal(st.sessions['parent - x'], 'idle');
});

test('page: the dot uses the id state, is neutral before /status, refreshes even when render is skipped; idle is not red', () => {
  const tpl = reportTemplate();
  assert.match(tpl, /function dotState\(sid,nm\)\{var s=\(sid&&sesStates\[sid\]\)\|\|sesState\[nm\];return String\(s\|\|\(sesLoaded\?'stopped':'checking'\)\)/);
  assert.match(tpl, /if\(idch\)render\(\);\s*refreshDots\(\)/, 'dots update after every /status, not only when render runs');
  assert.match(tpl, /'adot s-'\+dotState\(g\.sessionId,cur\)/);
  assert.match(tpl, /\.who \.adot\.s-idle\{background:var\(--acc\)\}/);
  assert.match(tpl, /\.who \.adot\.s-stopped\{background:var\(--mut\)\}/);
  assert.doesNotMatch(tpl, /\.who \.adot\.s-(idle|stopped)\{background:#c0392b\}/);
});

test('every status dot means the same: Agent Session line (report + hub) idle blue, stopped grey, red only for error', () => {
  const tpl = reportTemplate(), hub = fs.readFileSync(new URL('../../templates/hub.html', import.meta.url), 'utf8');
  for (const [src, sel] of [[tpl, '\\.ownerbar'], [hub, '\\.owner']]) {
    assert.match(src, new RegExp(`${sel}\\.s-idle \\.sdot\\{background:var\\(--acc\\)\\}`));
    assert.match(src, new RegExp(`${sel}\\.s-stopped \\.sdot\\{background:var\\(--mut\\)\\}`));
    assert.match(src, new RegExp(`${sel}\\.s-error \\.sdot\\{background:#c0392b\\}`));
    assert.doesNotMatch(src, new RegExp(`${sel}\\.s-(idle|stopped|working|waiting) \\.sdot\\{background:#c0392b`));
  }
});
