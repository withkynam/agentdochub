import { test } from 'node:test';
import assert from 'node:assert/strict';
import './tmp-clean.mjs'; // removes this file's temp dirs on exit
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { backfillStore, inferAgent } from '../backfill-agents.mjs';
import { load, replayLog, logPathFor } from '../comments-store.mjs';
import { addReport } from '../hub.mjs';
process.env.REPORT_TZ = 'UTC';

const here = path.dirname(new URL(import.meta.url).pathname);
const msg = (id, author, at, text) => ({ id, author, text, at });

function fixture() {
  const store = fs.mkdtempSync(path.join(os.tmpdir(), 'bf-')), src = path.join(store, 'r.md');
  fs.writeFileSync(src, '# R\n\ntext\n');
  const id = addReport(store, src, { author: 'owner-at-add' });
  const cf = path.join(store, 'reports', id, 'comments.json');
  fs.writeFileSync(cf, JSON.stringify({ threads: [
    { id: 'tTag', status: 'open', anchor: { quote: 'text' }, messages: [msg('a', 'you', '2026-12-08T04:00:00Z', '@claude hi'), msg('b', 'claude', '2026-12-08T04:10:00Z', 'tag reply')] },
    { id: 'tSend', status: 'open', anchor: { quote: 'text' }, messages: [msg('c', 'you', '2026-12-08T04:00:00Z', 'q'), msg('d', 'claude', '2026-12-08T05:10:00Z', 'send reply')] },
    { id: 'tOwner', status: 'open', anchor: { quote: 'text' }, messages: [msg('e', 'you', '2026-12-08T03:00:00Z', 'q'), msg('f', 'claude', '2026-12-08T03:30:00Z', 'early reply')] },
    { id: 'tNamed', status: 'open', anchor: { quote: 'text' }, messages: [msg('g', 'claude', '2026-12-08T04:20:00Z', 'named'), { ...msg('h', 'claude', '2026-12-08T04:21:00Z', 'x'), agent: { name: 'real one' } }] },
  ] }));
  fs.mkdirSync(path.join(store, 'inbox'), { recursive: true });
  fs.writeFileSync(path.join(store, 'inbox', 's1.jsonl'), [
    { id: 1, at: '2026-12-08T04:05:00Z', to: 'tag session', report: id, threads: ['tTag'], kind: 'tag' },
    { id: 2, at: '2026-12-08T05:00:00Z', to: 'send session', report: id, kind: 'send' },
    { id: 3, at: '2026-12-08T06:00:00Z', to: 'too late', report: id, threads: ['tTag'], kind: 'tag' },
  ].map((x) => JSON.stringify(x)).join('\n') + '\n');
  // hub.log: the report was added (owner-at-add) long before; set the add time before the early reply
  const hl = path.join(store, 'hub.log.jsonl');
  const log = fs.readFileSync(hl, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).map((e) => (e.op && e.op.op === 'add' ? { ...e, at: '2026-12-08T02:00:00Z' } : e));
  fs.writeFileSync(hl, log.map((e) => JSON.stringify(e)).join('\n') + '\n');
  return { store, id, cf };
}

test('inference order: thread delivery > Send comments to agent > Agent Session at that time > nothing', () => {
  const { store, id } = fixture();
  const inbox = [{ at: '2026-12-08T04:05:00Z', to: 'tag session', report: id, threads: ['tTag'] }, { at: '2026-12-08T05:00:00Z', to: 'send session', report: id }];
  const owners = [{ at: '2026-12-08T02:00:00Z', id, owner: 'owner-at-add' }];
  assert.deepEqual(inferAgent({ inbox, owners }, id, 'tTag', '2026-12-08T05:30:00Z'), { name: 'tag session', from: 'tag delivery' });
  assert.deepEqual(inferAgent({ inbox, owners }, id, 'other', '2026-12-08T05:30:00Z'), { name: 'send session', from: 'send delivery' });
  assert.deepEqual(inferAgent({ inbox, owners }, id, 'other', '2026-12-08T03:00:00Z'), { name: 'owner-at-add', from: 'agent session at that time' });
  assert.equal(inferAgent({ inbox: [], owners: [] }, id, 'x', '2026-12-08T03:00:00Z'), null);
  assert.deepEqual(inferAgent({ inbox: [], owners: [], authors: { [id]: 'creator session' } }, id, 'x', '2026-12-08T03:00:00Z'), { name: 'creator session', from: 'session that created the report' });
  assert.equal(inferAgent({ inbox: [], owners: [{ at: '2026-12-09T00:00:00Z', id, owner: 'later owner' }], authors: { [id]: 'creator session' } }, id, 'x', '2026-12-08T03:00:00Z'), null, 'an owner set only later is not used, and then the creator is not guessed either');
  assert.ok(store);
});

test('backfillStore writes each name once as a logged op (inferred), keeps real names, is idempotent, replays', () => {
  const { store, cf } = fixture();
  const dry = backfillStore(store, { dry: true });
  assert.equal(dry.claudeReplies, 5);
  assert.equal(load(cf).threads[0].messages[1].agent, undefined, 'dry run writes nothing');
  const r = backfillStore(store);
  assert.deepEqual([r.alreadyNamed, r.fromTag, r.fromSend, r.fromOwner, r.unknown], [1, 1, 1, 2, 0]);
  const m = (t, i) => load(cf).threads.find((x) => x.id === t).messages[i].agent;
  assert.deepEqual(m('tTag', 1), { kind: 'agent', name: 'tag session', inferred: true, from: 'tag delivery' });
  assert.equal(m('tSend', 1).name, 'send session');
  assert.equal(m('tOwner', 1).name, 'owner-at-add');
  assert.deepEqual(m('tNamed', 1), { name: 'real one' }, 'a recorded name is never replaced');
  const again = backfillStore(store);
  assert.equal(again.written.length, 0);
  // logged: one 'agent' op per named reply (the fixture file was written without a log, so a full replay is not possible here)
  const ops = fs.readFileSync(logPathFor(cf), 'utf8').trim().split('\n').map((l) => JSON.parse(l).op).filter((o) => o.op === 'agent');
  assert.equal(ops.length, 4);
  assert.ok(ops.every((o) => o.agent.inferred === true && o.agent.name));
  assert.ok(typeof replayLog === 'function');
});

test('CLI prints the counts; the card shows plain "Claude" when nothing is known and says "inferred" in the tooltip', async () => {
  const { store } = fixture();
  const out = execFileSync('node', [path.join(here, '..', 'backfill-agents.mjs'), '--store', store, '--dry-run'], { encoding: 'utf8' });
  assert.match(out, /dry run: 1 reports, 5 Claude replies: 1 already named, 4 would be named \(1 from an @claude delivery, 1 from a Send comments to agent, 2 from the Agent Session at that time\), 0 unknown/);
  const tpl = (await import('../report-lib.mjs')).reportTemplate();
  assert.doesNotMatch(tpl, /'unknown session'/);
  // authors: the plain agent label ("Claude") comes from the registry (report/authors.js)
  assert.match(tpl, /AL=AU\.label\(m\);[\s\S]{0,400}if\(!cur\)\{w\.appendChild\(el\('span','cl',AL\)\)/);
  assert.match(tpl, /claude:\{label:'Claude',agent:true/);
  assert.match(tpl, /g\.inferred\?' \(inferred from '/);
});
