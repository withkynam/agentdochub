import { test } from 'node:test';
import assert from 'node:assert/strict';
import './tmp-clean.mjs'; // removes this file's temp dirs on exit
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { applyToFile, load, replayLog, logPathFor } from '../comments-store.mjs';
import { applyToFile as applyHl, load as loadHl, replayLog as replayHl } from '../highlights-store.mjs';

const here = path.dirname(new URL(import.meta.url).pathname);
const dirOf = () => fs.mkdtempSync(path.join(os.tmpdir(), 'del-'));
const A = (quote, headingId = 'h') => ({ headingId, quote, prefix: '', suffix: '' });
const live = (t) => t.messages.filter((m) => !m.deleted);
const strip = (d) => JSON.parse(JSON.stringify(d));

function setup() {
  const d = dirOf(), cf = path.join(d, 'comments.json'), hf = path.join(d, 'highlights.json');
  // highlight + a thread on exactly its anchor (the popover's "Comment"), and an unrelated highlight
  const h1 = applyHl(hf, { op: 'add', anchor: A('queue box'), color: 'yellow' }).id;
  const h2 = applyHl(hf, { op: 'add', anchor: A('other words'), color: 'pink' }).id;
  applyToFile(cf, { op: 'add', anchor: A('queue box'), text: 'Why a queue?', author: 'you' });
  const t = load(cf).threads[0].id;
  applyToFile(cf, { op: 'reply', threadId: t, text: 'Because bursts.', author: 'claude' });
  applyToFile(cf, { op: 'reply', threadId: t, text: 'Thanks.', author: 'you' });
  return { d, cf, hf, t, h1, h2 };
}

test('deleting the first comment (thread delete) hides the whole thread and takes its highlight with it', () => {
  const { cf, hf, t, h1, h2 } = setup();
  applyToFile(cf, { op: 'delete', threadId: t });
  const th = load(cf).threads[0];
  assert.equal(th.status, 'deleted');
  assert.equal(th.messages.length, 3, 'soft: replies stay in the file');
  const hs = loadHl(hf).highlights;
  assert.ok(hs.find((h) => h.id === h1).deleted);
  assert.equal(hs.find((h) => h.id === h1).removedWith, `thread:${t}`);
  assert.equal(hs.find((h) => h.id === h2).deleted, undefined, 'unrelated highlight untouched');
});

test('a highlight linked by threadId (old note) also goes with its thread', () => {
  const d = dirOf(), cf = path.join(d, 'comments.json'), hf = path.join(d, 'highlights.json');
  const h = applyHl(hf, { op: 'add', anchor: A('linked words'), color: 'green' }).id;
  applyToFile(cf, { op: 'add', anchor: A('different quote'), text: 'note', author: 'you' });
  const t = load(cf).threads[0].id;
  const doc = loadHl(hf); doc.highlights[0].threadId = t; fs.writeFileSync(hf, JSON.stringify(doc));
  applyToFile(cf, { op: 'delete', threadId: t });
  assert.ok(loadHl(hf).highlights.find((x) => x.id === h).deleted);
});

test('deleting a reply removes only that reply; the thread and highlight stay', () => {
  const { cf, hf, t, h1 } = setup();
  const reply = load(cf).threads[0].messages[1].id;
  applyToFile(cf, { op: 'delete', threadId: t, messageId: reply });
  const th = load(cf).threads[0];
  assert.equal(th.status, 'open');
  assert.deepEqual(live(th).map((m) => m.text), ['Why a queue?', 'Thanks.']);
  assert.equal(loadHl(hf).highlights.find((h) => h.id === h1).deleted, undefined);
  applyToFile(cf, { op: 'restore', threadId: t, messageId: reply });
  assert.equal(live(load(cf).threads[0]).length, 3);
});

test('restore brings the thread, all replies and its highlight back; a highlight removed by hand stays removed', () => {
  const { cf, hf, t, h1, h2 } = setup();
  applyHl(hf, { op: 'remove', id: h2 }); // removed by the reader, not by the thread
  applyToFile(cf, { op: 'delete', threadId: t });
  applyToFile(cf, { op: 'restore', threadId: t });
  const th = load(cf).threads[0];
  assert.equal(th.status, 'open');
  assert.equal(live(th).length, 3);
  const hs = loadHl(hf).highlights;
  assert.equal(hs.find((h) => h.id === h1).deleted, undefined);
  assert.equal(hs.find((h) => h.id === h1).removedWith, undefined);
  assert.ok(hs.find((h) => h.id === h2).deleted, 'restore does not bring back unrelated removals');
});

test('replaying both logs gives the same documents (delete, reply delete, restore)', () => {
  const { cf, hf, t } = setup();
  const reply = load(cf).threads[0].messages[2].id;
  applyToFile(cf, { op: 'delete', threadId: t, messageId: reply });
  applyToFile(cf, { op: 'delete', threadId: t });
  applyToFile(cf, { op: 'restore', threadId: t });
  const docOf = (r) => (r && r.doc ? r.doc : r);
  assert.deepEqual(strip(docOf(replayLog(logPathFor(cf)))), strip(load(cf)));
  assert.deepEqual(strip(docOf(replayHl(hf.replace(/highlights\.json$/, 'highlights.log.jsonl')))), strip(loadHl(hf)));
});

test('CLI: comments.mjs delete / restore (thread and reply) with an undo hint', () => {
  const { cf, hf, t, h1 } = setup();
  const cli = path.join(here, '..', 'comments.mjs');
  assert.match(execFileSync('node', [cli, 'delete', cf, t], { encoding: 'utf8' }), /deleted thread .* \(undo: comments\.mjs restore /);
  assert.equal(load(cf).threads[0].status, 'deleted');
  assert.ok(loadHl(hf).highlights.find((h) => h.id === h1).deleted);
  execFileSync('node', [cli, 'restore', cf, t]);
  assert.equal(load(cf).threads[0].status, 'open');
  assert.equal(loadHl(hf).highlights.find((h) => h.id === h1).deleted, undefined);
});
