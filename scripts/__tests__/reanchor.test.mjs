import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { findAnchor, fuzzyFind, similarity } from '../anchor.mjs';
import { reanchorFile, modelForMarkdown } from '../reanchor.mjs';
import { applyToFile, load, replayLog, logPathFor } from '../comments-store.mjs';
import { addReport } from '../hub.mjs';
process.env.REPORT_TZ = 'UTC';

const here = path.dirname(new URL(import.meta.url).pathname);
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ra-'));
const A = (quote, headingId = '') => ({ headingId, quote, prefix: '', suffix: '' });

test('fuzzy: a slight rewording is found (>= 0.8), a heavy one is not; own section preferred', () => {
  const text = 'Intro. The queue box holds incoming work until a worker is free. Other words.';
  assert.ok(similarity('abc def', 'abc def') === 1);
  const r = findAnchor(text, A('The queue box keeps incoming work until a worker is free'));
  assert.ok(r && r.fuzzy && text.slice(r.start, r.end).startsWith('The queue box holds'), JSON.stringify(r));
  assert.equal(findAnchor(text, A('A completely different sentence about payments and phones')), null);
  assert.equal(findAnchor(text, A('The queue box keeps incoming work until a worker is free'), [], { fuzzy: false }), null, 'exact-only mode');
  const two = 'Section one. Payment is slow on old phones today. Section two. Payment is slow on old phones today.';
  const secs = [{ id: 'one', start: 0, end: 50 }, { id: 'two', start: 50, end: Infinity }];
  const f = fuzzyFind(two, A('Payment is slow on older phones today', 'two'), secs);
  assert.ok(f.start >= 50, 'the match in its own section wins');
});

const MD = `# Tracker

## Rollout

The canary started on Monday. Numbers look good so far.

## Risks

| Risk | Owner |
|---|---|
| Payment is slow on old phones | Ana |

The fix ships on Friday after review.
`;
function setup() {
  const dir = tmp(), src = path.join(dir, 'r.md');
  fs.writeFileSync(src, MD);
  const id = addReport(dir, src, {});
  const cf = path.join(dir, 'reports', id, 'comments.json');
  const add = (q, h) => applyToFile(cf, { op: 'add', anchor: A(q, h), text: `on ${q}`, author: 'you' }).threads.at(-1).id;
  return { dir, id, cf, t: { move: add('Payment is slow on old phones', 'risks'), slight: add('Numbers look good so far', 'rollout'), heavy: add('The fix ships on Friday after review', 'risks'), gone: add('The canary started on Monday', 'rollout') } };
}

test('reanchorFile: moved into <details> stays, slight rewording re-anchors, heavy rewording and deleted text detach; restoring re-attaches', () => {
  const { cf, t } = setup();
  const md2 = MD.replace('| Payment is slow on old phones | Ana |', '| (moved) | Ana |')
    .replace('Numbers look good so far.', 'Numbers look quite good so far.')
    .replace('The fix ships on Friday after review.', 'Release plan: we will decide next week.\n\n<details><summary>Moved rows</summary>\n\nPayment is slow on old phones (owner Ana).\n\n</details>')
    .replace('The canary started on Monday. ', '');
  const r = reanchorFile(cf, md2);
  const byId = Object.fromEntries(load(cf).threads.map((x) => [x.id, x]));
  assert.ok(!byId[t.move].detached, 'text moved into <details> is still found');
  assert.ok(r.reanchored.some((x) => x.id === t.slight) && /quite good/.test(byId[t.slight].anchor.quote));
  assert.equal(byId[t.slight].origQuote, 'Numbers look good so far');
  assert.deepEqual(r.detached.map((x) => x.id).sort(), [t.heavy, t.gone].sort());
  assert.ok(byId[t.heavy].detached && byId[t.gone].detached);
  // running again does not log a second detach
  const lines = () => fs.readFileSync(logPathFor(cf), 'utf8').trim().split('\n').length;
  const n = lines(); reanchorFile(cf, md2); assert.equal(lines(), n);
  // the text comes back -> re-attached
  const r3 = reanchorFile(cf, MD);
  assert.ok(r3.reattached.some((x) => x.id === t.gone));
  assert.ok(!load(cf).threads.find((x) => x.id === t.gone).detached);
  // replay of the log gives the same document
  const rep = replayLog(logPathFor(cf));
  assert.deepEqual(JSON.parse(JSON.stringify(rep.doc || rep)), JSON.parse(JSON.stringify(load(cf))));
});

test('hub.mjs update prints the summary; comments.mjs reanchor points a detached comment at new text', () => {
  const { dir, id, cf, t } = setup();
  const src2 = path.join(dir, 'r2.md');
  fs.writeFileSync(src2, MD.replace('The fix ships on Friday after review.', 'Shipping waits for the security review.'));
  const env = { ...process['env'], REPORT_HUB_DIR: dir };
  const out = execFileSync('node', [path.join(here, '..', 'hub.mjs'), 'update', id, src2], { encoding: 'utf8', env });
  assert.match(out, /comments: re-anchored 0, detached 1/);
  assert.match(out, new RegExp(`detached #${t.heavy} "The fix ships on Friday after review"`));
  assert.match(out, /comments\.mjs reanchor .*comments\.json <id> "<new quote>"/);
  const cli = path.join(here, '..', 'comments.mjs');
  const ok = execFileSync('node', [cli, 'reanchor', cf, t.heavy, 'Shipping waits for the security review'], { encoding: 'utf8' });
  assert.match(ok, /re-anchored .* to "Shipping waits for the security review"/);
  const th = load(cf).threads.find((x) => x.id === t.heavy);
  assert.ok(!th.detached && th.origQuote === 'The fix ships on Friday after review' && th.anchor.headingId === 'risks');
  assert.throws(() => execFileSync('node', [cli, 'reanchor', cf, t.heavy, 'words that are nowhere in it at all'], { encoding: 'utf8', stdio: 'pipe' }), /is not in the report text/);
  assert.match(execFileSync('node', [cli, 'list', cf], { encoding: 'utf8' }), new RegExp(`\\[${t.heavy}\\] open`));
});

test('page: detached group at the top, Re-attach + Resolve, stepper includes detached, renamed headings do not hide threads', () => {
  const tpl = fs.readFileSync(path.join(here, '..', '..', 'templates', 'report.html'), 'utf8');
  assert.match(tpl, /' comments lost their place'/);
  assert.match(tpl, /el\('button','btn','Re-attach'\),rv=el\('button','btn','Resolve'\)/);
  assert.match(tpl, /function ordered\(\)\{var seen=\{\},out=\$\$\('\.th\.detached',threadsEl\)/);
  assert.match(tpl, /return order\.indexOf\(k\)>=0\?k:''/);
  assert.match(tpl, /api\(\{op:'reanchor',threadId:t\.id,anchor:a\}\)/);
});

test('server text model never glues words across rows: adjacent checklist items, list items, table cells', () => {
  const md = '# T\n\n## A\n\n```checklist\n[{"text":"Hub shows it","done":true},{"text":"Hub updates itself (0c10f280d)"}]\n```\n\n- first item\n- second item\n\n| a | b |\n|---|---|\n| left | right |\n';
  const m = modelForMarkdown(md);
  assert.doesNotMatch(m.text, /itHub|itemsecond|leftright/);
  assert.match(m.text, /Hub shows it\s+Hub updates itself/);
  // a comment on the second item, reworded a little: the new quote starts at "Hub", not "itHub"
  const dir = tmp(), cf = path.join(dir, 'comments.json');
  applyToFile(cf, { op: 'add', anchor: A('Hub updates itself (0c10f280d) now', 'a'), text: 'q', author: 'you' });
  const r = reanchorFile(cf, md);
  assert.equal(r.reanchored.length, 1);
  assert.match(r.reanchored[0].now, /^Hub updates itself/);
});

test('server text model keeps table cells and <details> text', () => {
  const m = modelForMarkdown('# T\n\n## A\n\n| x | y |\n|---|---|\n| cell one | two |\n\n<details><summary>More</summary>\n\nhidden words here\n\n</details>\n');
  assert.ok(m.text.includes('cell one') && m.text.includes('hidden words here'));
  assert.equal(m.secs[0].id, 'a');
});
