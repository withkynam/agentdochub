// "+ New Comment": a general comment has no anchor; it is never detached and the agent sees a label, not "".
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import './tmp-clean.mjs';
import { apply, quoteOf, GENERAL_LABEL } from '../comments-core.mjs';
import { applyToFile, load } from '../comments-store.mjs';
import { reanchorFile } from '../reanchor.mjs';

test('add: a general comment needs no quote and keeps no heading; a normal one still needs a quote', () => {
  const d = apply({ threads: [] }, { op: 'add', anchor: { general: 1, quote: 'ignored', headingId: 'x' }, text: 'Overall fine', author: 'you' });
  assert.deepEqual(d.threads[0].anchor, { headingId: '', quote: '', prefix: '', suffix: '', general: 1 });
  assert.equal(quoteOf(d.threads[0]), GENERAL_LABEL);
  assert.throws(() => apply({ threads: [] }, { op: 'add', anchor: {}, text: 'x', author: 'you' }), /quote is required/);
});

test('reanchor: a report update never detaches a general comment', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'newc-unit-')), f = path.join(dir, 'comments.json');
  try {
    applyToFile(f, { op: 'add', anchor: { general: 1 }, text: 'Overall fine', author: 'you' });
    const r = reanchorFile(f, '# Totally new text\n\nNothing the same.\n');
    assert.equal(r.detached.length, 0);
    assert.ok(!load(f).threads[0].detached);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
