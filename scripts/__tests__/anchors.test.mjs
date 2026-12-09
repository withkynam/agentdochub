// Anchors lane: highlights are re-anchored like comments, and `hub.mjs update` refuses a text that would detach
// open comments or highlights unless the agent passes --allow-detach "<why>".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './tmp-clean.mjs'; // removes this file's temp dirs on exit
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { reanchorFile, reanchorHighlights, preflight, preflightLines, detachNotes } from '../reanchor.mjs';
import { applyToFile as applyComment, load as loadComments } from '../comments-store.mjs';
import { applyToFile as applyHl, load as loadHl, replayLog, logPathFor } from '../highlights-store.mjs';
import { addReport } from '../hub.mjs';
process.env.REPORT_TZ = 'UTC';

const here = path.dirname(new URL(import.meta.url).pathname);
const HUB = path.join(here, '..', 'hub.mjs');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'anc-'));
const A = (quote, headingId = '') => ({ headingId, quote, prefix: '', suffix: '' });

const MD = `# Tracker

## Rollout

The canary started on Monday. Numbers look good so far.

## Risks

Payment is slow on old phones. The fix ships on Friday after review.

## Costs

The bill stays under forty dollars a month.
`;
// reworded a little (moves), removed (detaches), untouched (stays)
const MD2 = MD.replace('Numbers look good so far.', 'Numbers look quite good so far.').replace(' The fix ships on Friday after review.', ' We will decide the date next week.');

function setup() {
  const dir = tmp(), src = path.join(dir, 'r.md');
  fs.writeFileSync(src, MD);
  const id = addReport(dir, src, {});
  const rd = path.join(dir, 'reports', id), hf = path.join(rd, 'highlights.json'), cf = path.join(rd, 'comments.json');
  const hl = (q, h, color = 'yellow') => applyHl(hf, { op: 'add', anchor: A(q, h), color }).id;
  const cm = (q, h) => applyComment(cf, { op: 'add', anchor: A(q, h), text: `on ${q}`, author: 'you' }).threads.at(-1).id;
  return { dir, id, rd, hf, cf, src, hl, cm };
}
const lines = (f) => fs.readFileSync(f, 'utf8').trim().split('\n').length;
const run = (dir, args) => spawnSync('node', [HUB, ...args], { encoding: 'utf8', env: { ...process['env'], REPORT_HUB_DIR: dir } });

test('highlights: a reworded one moves, a removed one detaches, an untouched one stays; re-running adds no op; the log replays to the same file', () => {
  const { hf, hl } = setup();
  const moved = hl('Numbers look good so far', 'rollout'), gone = hl('The fix ships on Friday after review', 'risks', 'pink'), kept = hl('The bill stays under forty dollars', 'costs', 'green');
  const r = reanchorHighlights(hf, MD2);
  assert.deepEqual(r.reanchored.map((x) => x.id), [moved]);
  assert.deepEqual(r.detached.map((x) => x.id), [gone]);
  const by = Object.fromEntries(loadHl(hf).highlights.map((h) => [h.id, h]));
  assert.match(by[moved].anchor.quote, /quite good/);
  assert.equal(by[moved].origQuote, 'Numbers look good so far', 'what the reader first highlighted is kept');
  assert.ok(!by[moved].detached && by[gone].detached && !by[kept].detached && !by[kept].origQuote);
  assert.equal(by[gone].anchor.quote, 'The fix ships on Friday after review', 'the old text is kept for the lost list');
  // idempotent: the same text again writes nothing
  const n = lines(logPathFor(hf));
  const r2 = reanchorHighlights(hf, MD2);
  assert.equal(lines(logPathFor(hf)), n);
  assert.deepEqual([r2.reanchored.length, r2.detached, r2.still.map((x) => x.id)], [0, [], [gone]], 'lost before this pass: not listed as detached again, not logged twice');
  // team sync: replaying the log gives the same document
  const rep = replayLog(logPathFor(hf));
  assert.deepEqual(JSON.parse(JSON.stringify(rep.doc || rep)), JSON.parse(JSON.stringify(loadHl(hf))));
  // the text comes back -> the highlight is back in place
  const r3 = reanchorHighlights(hf, MD);
  assert.deepEqual(r3.reattached.map((x) => x.id), [gone]);
  assert.ok(!loadHl(hf).highlights.find((h) => h.id === gone).detached);
});

test('highlights ride the same pass as comments (reanchorFile); removed and diagram highlights are left alone', () => {
  const { hf, cf, hl, cm } = setup();
  const gone = hl('The fix ships on Friday after review', 'risks'), removed = hl('The canary started on Monday', 'rollout');
  applyHl(hf, { op: 'remove', id: removed });
  const viz = applyHl(hf, { op: 'add', anchor: { ...A('Queue', 'rollout'), block: 'b1', item: 'n1', inner: 1 }, color: 'blue' }).id;
  const t = cm('The fix ships on Friday after review', 'risks');
  const r = reanchorFile(cf, MD2.replace('The canary started on Monday. ', ''), { why: 'the date moved' });
  assert.deepEqual(r.detached.map((x) => x.id), [t]);
  assert.deepEqual(r.highlights.detached.map((x) => x.id), [gone]);
  const by = Object.fromEntries(loadHl(hf).highlights.map((h) => [h.id, h]));
  assert.ok(!by[removed].detached && !by[viz].detached);
  assert.equal(by[gone].detachWhy, 'the date moved', 'the reason is kept on the highlight');
  assert.equal(loadComments(cf).threads.find((x) => x.id === t).detachWhy, 'the date moved', 'and on the comment');
  assert.match(fs.readFileSync(logPathFor(hf), 'utf8'), /"op":"detach","id":"[^"]+","why":"the date moved"/, 'logged op');
});

test('a running hub re-rendered first (detached with no reason): the reason is still recorded, once, only on the named marks', () => {
  const { hf, cf, hl, cm } = setup();
  const old = hl('The canary started on Monday', 'rollout'), gone = hl('The fix ships on Friday after review', 'risks'), t = cm('The fix ships on Friday after review', 'risks');
  const md1 = MD.replace('The canary started on Monday. ', '');
  reanchorFile(cf, md1); // an earlier update lost `old`, no reason given
  const md2 = md1.replace(' The fix ships on Friday after review.', ' We will decide the date next week.');
  reanchorFile(cf, md2); // the hub's own watcher ran before the CLI: detached, no reason
  assert.ok(loadHl(hf).highlights.find((h) => h.id === gone).detached && !loadHl(hf).highlights.find((h) => h.id === gone).detachWhy);
  reanchorFile(cf, md2, { why: 'the date moved', ids: new Set([gone, t]) }); // the CLI's pass
  const by = Object.fromEntries(loadHl(hf).highlights.map((h) => [h.id, h]));
  assert.equal(by[gone].detachWhy, 'the date moved');
  assert.equal(by[old].detachWhy, undefined, 'an older lost highlight does not get this reason');
  assert.equal(loadComments(cf).threads.find((x) => x.id === t).detachWhy, 'the date moved');
  const n = lines(logPathFor(hf));
  reanchorFile(cf, md2, { why: 'the date moved', ids: new Set([gone, t]) });
  assert.equal(lines(logPathFor(hf)), n, 'not logged twice');
});

test('a highlight that lost its place is not counted: hub.mjs list and the agent reference', async () => {
  const { dir, id, hf, hl } = setup();
  hl('Numbers look good so far', 'rollout'); hl('The fix ships on Friday after review', 'risks');
  assert.match(run(dir, ['list']).stdout, /2 highlights/);
  reanchorHighlights(hf, MD2);
  assert.match(run(dir, ['list']).stdout, / 1 highlights/);
  const { compactRef } = await import('../agent-link.mjs');
  assert.match(compactRef(dir, id), /Highlights \(1\):/);
  // the CLI names it, and can point it at new text
  const cli = path.join(here, '..', 'highlights.mjs');
  const gone = loadHl(hf).highlights.find((h) => h.detached).id;
  assert.match(spawnSync('node', [cli, 'list', hf], { encoding: 'utf8' }).stdout, new RegExp(`\\[${gone}\\] yellow  LOST ITS PLACE`));
  fs.writeFileSync(path.join(path.dirname(hf), 'report.md'), MD2);
  assert.match(spawnSync('node', [cli, 'reanchor', hf, gone, 'We will decide the date next week'], { encoding: 'utf8' }).stdout, /re-anchored .* to "We will decide the date next week"/);
  const h = loadHl(hf).highlights.find((x) => x.id === gone);
  assert.ok(!h.detached && h.origQuote === 'The fix ships on Friday after review');
});

test('pre-flight: lists only what would DETACH (open comments, live highlights), with the section; moved text is fine', () => {
  const { rd, hf, cf, hl, cm } = setup();
  hl('Numbers look good so far', 'rollout'); // only reworded in MD2: moves
  const gone = hl('The fix ships on Friday after review', 'risks');
  const open = cm('The fix ships on Friday after review', 'risks');
  const done = cm('The fix ships on Friday', 'risks');
  applyComment(cf, { op: 'resolve', threadId: done }); // a resolved comment never blocks an update
  const off = hl('ships on Friday after', 'risks'); applyHl(hf, { op: 'remove', id: off });
  const p = preflight(rd, MD2);
  assert.deepEqual([p.comments.map((x) => x.id), p.highlights.map((x) => x.id)], [[open], [gone]]);
  assert.equal(p.highlights[0].section, 'Risks');
  const text = preflightLines(p).join('\n');
  assert.match(text, /would detach 1 comment, 1 highlight/);
  assert.match(text, /highlight #\S+ 'The fix ships on Friday after review' in Risks/);
  assert.match(text, /--allow-detach "<why>"/);
  assert.deepEqual(preflightLines(preflight(rd, MD)), [], 'the same text detaches nothing');
  assert.equal(lines(logPathFor(hf)), 4, 'the pre-flight writes nothing');
  // a mark that already lost its place is not "would detach" again
  reanchorHighlights(hf, MD2);
  assert.deepEqual(preflight(rd, MD2).highlights, []);
});

test('hub.mjs update: refuses and writes nothing; passes with --allow-detach "<why>" and records the reason', async () => {
  const { dir, id, rd, hf, cf, hl, cm } = setup();
  const gone = hl('The fix ships on Friday after review', 'risks'), t = cm('Payment is slow on old phones', 'risks');
  const src2 = path.join(dir, 'r2.md');
  fs.writeFileSync(src2, MD2.replace('Payment is slow on old phones.', 'Checkout got faster.'));
  const html = fs.readFileSync(path.join(rd, 'report.html'), 'utf8');
  const no = run(dir, ['update', id, src2]);
  assert.equal(no.status, 2);
  assert.match(no.stderr, /update refused: this version would detach 1 comment, 1 highlight/);
  assert.match(no.stderr, new RegExp(`comment   #${t} 'Payment is slow on old phones' in Risks`));
  assert.match(no.stderr, new RegExp(`highlight #${gone} 'The fix ships on Friday after review' in Risks`));
  assert.match(no.stderr, /Nothing was written\./);
  assert.equal(fs.readFileSync(path.join(rd, 'report.md'), 'utf8'), MD, 'report.md is untouched');
  assert.equal(fs.readFileSync(path.join(rd, 'report.html'), 'utf8'), html, 'the page is untouched');
  assert.ok(!loadHl(hf).highlights[0].detached && !loadComments(cf).threads[0].detached);
  // the flag without a reason is not enough
  const bare = run(dir, ['update', id, src2, '--allow-detach']);
  assert.equal(bare.status, 2);
  assert.match(bare.stderr, /--allow-detach needs your reason/);
  assert.equal(fs.readFileSync(path.join(rd, 'report.md'), 'utf8'), MD);
  // with the reason: written, both marked, the reason kept and printed
  const yes = run(dir, ['update', id, src2, '--allow-detach', 'the release plan changed']);
  assert.equal(yes.status, 0, yes.stderr);
  assert.match(yes.stdout, /detach allowed \(1 comment, 1 highlight\): the release plan changed/);
  assert.match(yes.stdout, /highlights: re-anchored 0, detached 1/);
  assert.match(yes.stdout, /highlights\.mjs reanchor .*highlights\.json <id> "<new quote>"/);
  assert.match(fs.readFileSync(path.join(rd, 'report.md'), 'utf8'), /Checkout got faster/);
  assert.equal(loadHl(hf).highlights[0].detachWhy, 'the release plan changed');
  assert.equal(loadComments(cf).threads[0].detachWhy, 'the release plan changed');
  // update notes: the Risks note (written by this same update) carries the reason, once
  const core = await import('../comments-core.mjs');
  if (typeof core.isNote === 'function') {
    assert.match(yes.stdout, /\(added to 1 update note\)/);
    const note = loadComments(cf).threads.find((x) => x.kind === 'update' && x.messages.some((m) => m.note && m.note.sec === 'risks'));
    assert.deepEqual(note.messages.filter((m) => /^Detached /.test(m.text)).map((m) => m.text.replace(/ \(\d\d:\d\d\)$/, '')), ['Detached 1 comment, 1 highlight here. Reason: the release plan changed']);
  }
  // again with the same file: nothing new would detach, so no flag is needed and nothing is logged
  const n = lines(logPathFor(hf));
  const again = run(dir, ['update', id, src2]);
  assert.equal(again.status, 0, again.stderr);
  assert.equal(lines(logPathFor(hf)), n);
  // a text that only moves or rewords marked text needs no flag
  const { dir: d2, id: id2, hf: hf2, hl: hl2 } = setup();
  hl2('Numbers look good so far', 'rollout');
  const src3 = path.join(d2, 'r3.md');
  fs.writeFileSync(src3, MD.replace('Numbers look good so far.', 'Numbers look quite good so far.'));
  const ok = run(d2, ['update', id2, src3]);
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /highlights: re-anchored 1, detached 0/);
  assert.match(loadHl(hf2).highlights[0].anchor.quote, /quite good/);
});

test('marks already missing before the update never block it: marked lost once, quietly, with their own reason; not listed as detached', () => {
  const { dir, id, rd, hf, cf, hl, cm } = setup();
  // orphans: their text is not in the report now, and the store has not marked them
  const orphanH = hl('A sentence the report never had at all', 'costs'), orphanC = cm('Another line that is nowhere in it', 'risks');
  const kept = hl('The bill stays under forty dollars', 'costs');
  const src2 = path.join(dir, 'r2.md');
  fs.writeFileSync(src2, MD.replace('The canary started on Monday. ', ''));
  const p = preflight(rd, fs.readFileSync(src2, 'utf8'));
  assert.deepEqual([p.comments, p.highlights, p.already.sort()], [[], [], [orphanH, orphanC].sort()]);
  const ok = run(dir, ['update', id, src2]);
  assert.equal(ok.status, 0, ok.stderr);
  assert.doesNotMatch(ok.stdout, /detached #|detached [1-9]|Fix each detached/, 'nothing is listed as detached');
  const h = loadHl(hf).highlights.find((x) => x.id === orphanH), t = loadComments(cf).threads.find((x) => x.id === orphanC);
  assert.ok(h.detached && t.detached && !loadHl(hf).highlights.find((x) => x.id === kept).detached);
  assert.equal(h.detachWhy, 'already missing before this update');
  assert.equal(t.detachWhy, 'already missing before this update');
  const n = lines(logPathFor(hf));
  assert.equal(run(dir, ['update', id, src2]).status, 0);
  assert.equal(lines(logPathFor(hf)), n, 'marked once');
  // a mark that IS in the current text and would be gone still blocks, and the orphan is not in that list
  const { dir: d2, id: id2, hl: hl2 } = setup();
  const o2 = hl2('A sentence the report never had at all', 'costs'), real = hl2('The fix ships on Friday after review', 'risks');
  const src3 = path.join(d2, 'r3.md'); fs.writeFileSync(src3, MD2);
  const no = run(d2, ['update', id2, src3]);
  assert.equal(no.status, 2);
  assert.match(no.stderr, /would detach 1 highlight/);
  assert.ok(no.stderr.includes(real) && !no.stderr.includes(o2));
  const yes = run(d2, ['update', id2, src3, '--allow-detach', 'date moved']);
  assert.match(yes.stdout, /highlights: re-anchored 0, detached 1\n/);
  assert.ok(yes.stdout.includes(`detached #${real}`) && !yes.stdout.includes(o2), 'the summary lists only what this update detached');
});

test('hub.mjs update in place (report.md edited on disk): the same refusal, in honest words', () => {
  const { dir, id, rd, hl } = setup();
  hl('The fix ships on Friday after review', 'risks');
  fs.writeFileSync(path.join(rd, 'report.md'), MD2);
  const no = run(dir, ['update', id]);
  assert.equal(no.status, 2);
  assert.match(no.stderr, /would detach 1 highlight/);
  assert.match(no.stderr, /report\.md on disk already has this change/);
  assert.equal(run(dir, ['update', id, '--allow-detach', 'asked by the reader']).status, 0);
});

test('the reason goes into that section\'s update note when update notes exist; without them nothing is written', async () => {
  const { rd, cf, hl } = setup();
  const gone = hl('The fix ships on Friday after review', 'risks');
  const would = preflight(rd, MD2);
  assert.equal(detachNotes(rd, would, 'the date moved'), 0, 'no update note thread: nothing to add to');
  const core = await import('../comments-core.mjs');
  if (typeof core.isNote !== 'function') return; // this kit has no update notes (update-notes.mjs)
  const tid = applyComment(cf, { op: 'note', anchor: A('Risks', 'risks'), text: 'Changed: a line (10:00)', note: { type: 'changed', sec: 'risks', heading: 'Risks', key: 'k1' } }).threads.at(-1).id;
  assert.equal(detachNotes(rd, would, 'the date moved', new Date('2026-01-02T03:04:00Z')), 1);
  const th = loadComments(cf).threads.find((x) => x.id === tid);
  assert.equal(th.messages.length, 2);
  assert.equal(th.messages[1].text, 'Detached 1 highlight here. Reason: the date moved (03:04)');
  assert.equal(th.messages[1].note.key, 'k1', 'same key: the note is not written twice on a re-run');
  assert.ok(gone);
});

test('page: lost highlights are listed apart, not counted, Jump disabled, Re-attach and Remove wired', async () => {
  const tpl = (await import('../report-lib.mjs')).reportTemplate();
  assert.match(tpl, /' highlight lost its place':' highlights lost their place'/);
  assert.match(tpl, /\$\('b',hb\)\.textContent=hplaced\(\)\.length/, 'the Highlights count = placed ones');
  assert.match(tpl, /cnt=\{all:placed\.length\}/, 'the filter chips count placed ones');
  assert.match(tpl, /jb\.disabled=true/);
  assert.match(tpl, /hapi\(\{op:'reanchor',id:h\.id,anchor:a\}\)/);
  assert.match(tpl, /xb\.onclick=function\(\)\{removeHl\(h\.id\)\}/);
  assert.doesNotMatch(tpl, /not found in this version/);
  // lost = no mark for it in the report (so "not found in this version" is always the lost list); every row shows Jump + Remove
  assert.match(tpl, /function hlost\(h\)\{if\(\$\('mark\.hlt\[data-h="'\+h\.id\+'"\],\.hl-hit\[data-h="'\+h\.id\+'"\]',doc\)\)return false;if\(!h\.anchor\.block\)return true;/);
  assert.match(tpl, /#hlview \.hrow \.hjp,#hlview \.hrow \.hrm\{opacity:1\}\n/);
  // a click on a highlight row's text never jumps (only the Jump button); its text can be selected
  assert.doesNotMatch(tpl, /row\.onclick=function\(e\)\{if\(!e\.target\.closest\('button'\)&&getSelection\(\)\.isCollapsed\)jump\(h\.id\)\}/);
  assert.match(tpl, /#hlview \.hrow\[data-h\] \.hq\{cursor:text;-webkit-user-select:text;user-select:text\}/);
});
