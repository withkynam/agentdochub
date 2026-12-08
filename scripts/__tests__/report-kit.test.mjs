import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { lintReport, renderBody, renderReport, renderKpi, renderChart, renderFlow, renderTimeline, slugify } from '../report-lib.mjs';
import { makeAnchor, findAnchor } from '../anchor.mjs';
import { apply, load, commentsPathFor } from '../comments-store.mjs';
import { createServer } from '../serve-report.mjs';
process.env.REPORT_TZ = 'UTC';
process.env.REPORT_TZ_LABEL = 'UTC';

const dir = path.dirname(fileURLToPath(import.meta.url));
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'rk-'));

test('headings get stable, deduped ids; h1 becomes the title; {#id} wins', () => {
  const r = renderBody('# Title\n\n## Merge queue\n\n## Merge queue\n\n### Pinned {#keep-me}\n');
  assert.equal(r.title, 'Title');
  assert.deepEqual(r.headings.map((h) => h.id), ['merge-queue', 'merge-queue-2', 'keep-me']);
  assert.match(r.html, /<h2 id="merge-queue">/);
  assert.equal(slugify('A <b>B</b> & C!'), 'a-b-c');
});

test('kpi block renders tiles with status classes; bad JSON shows an error box', () => {
  const r = renderBody('```kpi\n[{"label":"Commits","value":368,"status":"ok","note":"5 days"}]\n```\n');
  assert.match(r.html, /class="kpi k-ok"/);
  assert.match(r.html, /368/);
  assert.match(r.html, /5 days/);
  assert.match(renderBody('```kpi\nnot json\n```\n').html, /block-err/);
  assert.match(renderKpi([{ label: '<x>', value: 1 }]), /&lt;x&gt;/);
});

test('charts: every type renders SVG with labels; unknown type throws', () => {
  for (const type of ['bar', 'hbar', 'donut']) {
    const h = renderChart({ type, title: 'T', data: [{ label: 'alpha', value: 3 }, { label: 'beta', value: 7, status: 'bad' }] });
    assert.match(h, /<svg/);
    assert.match(h, /alpha/);
    assert.match(h, />7</);
  }
  assert.match(renderChart({ type: 'stacked', data: [{ label: 'd1', parts: [{ label: 'queue', value: 4 }, { label: 'direct', value: 6 }] }] }), /legend/);
  assert.throws(() => renderChart({ type: 'pie3d', data: [] }));
});

test('flow and timeline diagrams render boxes, arrows and dots', () => {
  const full = renderFlow({ steps: ['branch', 'queue', { label: 'cloud check', status: 'ok' }, 'main', 'deploy'] });
  assert.match(full, /v-narrow/); // phone version rendered too
  const f = full.split('v-narrow')[0];
  assert.equal((f.match(/class="fbox/g) || []).length, 5);
  assert.equal((f.match(/class="arr"/g) || []).length, 4);
  const t = renderTimeline({ events: [{ date: '12-02', label: 'start', status: 'done' }, { date: '12-06', label: 'red' }] }).split('v-narrow')[0];
  assert.equal((t.match(/<circle/g) || []).length, 2);
  assert.match(t, /s-done/);
});

test('badges: status word table cells and inline [[x]], not inside code', () => {
  const r = renderBody('| a | b |\n|---|---|\n| x | Done |\n| y | maybe |\n\nSee [[blocked]] and `[[ok]]` and [[nope]].\n');
  assert.match(r.html, /<td><span class="badge b-done">done<\/span><\/td>/);
  assert.match(r.html, /<td>maybe<\/td>/);
  assert.match(r.html, /badge b-blocked/);
  assert.match(r.html, /<code>\[\[ok\]\]<\/code>/);
  assert.match(r.html, /\[\[nope\]\]/);
});

test('tables are wrapped for scroll; details passes through with markdown inside', () => {
  const r = renderBody('<details>\n<summary>Rows</summary>\n\n| a |\n|---|\n| 1 |\n\n</details>\n');
  assert.match(r.html, /<details>[\s\S]*<div class="tbl"><table>[\s\S]*<\/details>/);
});

test('full page is self-contained: no external script or link tags, outline present', () => {
  const html = renderReport('# R\n\n## One\n\n## Two\n', { now: new Date('2026-12-07T10:00:00Z') });
  assert.doesNotMatch(html, /<script[^>]+src=/);
  assert.doesNotMatch(html, /<link[^>]+stylesheet/);
  assert.match(html, /07-12 10:00 UTC/);
  assert.match(html, /data-id="two"/);
  assert.match(html, /function findAnchor/);
});

test('anchors survive re-rendering: re-found by quote + context, preferring own section', () => {
  const text = 'Intro. The queue landed 178 items. Later: the queue landed 178 items again.';
  const s = text.indexOf('queue', 30);
  const a = makeAnchor(text, s, s + 5, 'later');
  const changed = 'NEW LINE ADDED. ' + text;
  const r = findAnchor(changed, a);
  assert.equal(changed.slice(r.start, r.end), 'queue');
  assert.equal(r.start, changed.indexOf('queue', 50));
  // context gone: falls back to the quote inside its section
  const t2 = 'A: queue. B: queue.';
  const r2 = findAnchor(t2, { quote: 'queue', prefix: 'zz', suffix: 'yy', headingId: 'b' }, [{ id: 'a', start: 0, end: 9 }, { id: 'b', start: 10, end: 19 }]);
  assert.equal(r2.start, 13);
  assert.equal(findAnchor('nothing here', a), null);
});

test('store: add, reply, edit, delete, resolve, reopen', () => {
  const d = { threads: [] };
  apply(d, { op: 'add', anchor: { quote: 'q', headingId: 'h' }, text: 'hi', author: 'you' });
  const t = d.threads[0];
  assert.equal(t.status, 'open');
  apply(d, { op: 'reply', threadId: t.id, text: 'answer', author: 'claude' });
  assert.equal(t.messages[1].author, 'claude');
  apply(d, { op: 'edit', threadId: t.id, messageId: t.messages[0].id, text: 'hi2' });
  assert.equal(t.messages[0].text, 'hi2');
  apply(d, { op: 'resolve', threadId: t.id });
  assert.equal(t.status, 'resolved');
  apply(d, { op: 'reopen', threadId: t.id });
  assert.equal(t.status, 'open');
  apply(d, { op: 'delete', threadId: t.id, messageId: t.messages[1].id });
  assert.ok(t.messages[1].deleted); // soft: still in the file
  apply(d, { op: 'delete', threadId: t.id, messageId: t.messages[0].id });
  assert.equal(d.threads.length, 1);
  assert.equal(t.status, 'deleted');
  apply(d, { op: 'restore', threadId: t.id });
  assert.equal(t.status, 'open');
  assert.throws(() => apply(d, { op: 'add', anchor: {}, text: 'x' }));
  assert.throws(() => apply(d, { op: 'reply', threadId: 'nope', text: 'x' }));
  assert.throws(() => apply({ threads: [] }, { op: 'add', anchor: { quote: 'q' }, text: '  ' }));
});

test('server: GET page, GET/POST comments writes <report>.comments.json; CLI list/reply/resolve', async () => {
  const d = tmp();
  const report = path.join(d, 'r.html');
  fs.writeFileSync(report, '<html>hello</html>');
  const srv = createServer(report).listen(0, '127.0.0.1');
  await new Promise((r) => srv.once('listening', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    assert.match(await (await fetch(base + '/')).text(), /hello/);
    assert.deepEqual(await (await fetch(base + '/comments')).json(), { threads: [] });
    const post = (b) => fetch(base + '/comments', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
    const doc = await (await post({ op: 'add', anchor: { quote: 'hello', headingId: 'x' }, text: 'Why?' })).json();
    assert.equal(doc.threads.length, 1);
    assert.equal((await post({ op: 'bogus' })).status, 400);
    const file = commentsPathFor(report);
    assert.equal(file, path.join(d, 'r.comments.json'));
    const cli = (...a) => execFileSync('node', [path.join(dir, '..', 'comments.mjs'), ...a], { encoding: 'utf8' });
    const id = doc.threads[0].id;
    assert.match(cli('list', file), /quote: "hello"[\s\S]*you \(.* UTC\): Why\?/);
    cli('reply', file, id, 'Because', 'reasons');
    assert.equal(load(file).threads[0].messages[1].author, 'claude');
    assert.equal(load(file).threads[0].messages[1].text, 'Because reasons');
    cli('resolve', file, id);
    assert.match(cli('list', file), /No open comments/);
    assert.match(cli('list', file, '--all'), /resolved/);
  } finally {
    srv.close();
  }
});

test('page never scrolls itself when commenting: no scrollIntoView on the composer, focus without scroll', () => {
  const tpl = fs.readFileSync(path.join(dir, '..', '..', 'templates', 'report.html'), 'utf8');
  assert.doesNotMatch(tpl, /composer\.scrollIntoView/);
  assert.doesNotMatch(tpl, /\.focus\(\)/);
  assert.match(tpl, /focus\(\{preventScroll:true\}\)/);
});

test('a saved action always redraws the comments (an open editor elsewhere cannot leave stale cards)', () => {
  const tpl = fs.readFileSync(path.join(dir, '..', '..', 'templates', 'report.html'), 'utf8');
  assert.match(tpl, /state=clean\(d\);render\(true\)/); // api response forces a redraw
  assert.match(tpl, /if\(!force&&editingNow\(\)\)return/); // only the poll defers to an open editor
  assert.doesNotMatch(tpl, /if\(editing\)return/);
});

test('server: full lifecycle persists after each step, across fresh loads of the file', async () => {
  const d = tmp();
  const report = path.join(d, 'r.html');
  fs.writeFileSync(report, '<html></html>');
  const srv = createServer(report).listen(0, '127.0.0.1');
  await new Promise((r) => srv.once('listening', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const post = async (b) => { const r = await fetch(base + '/comments', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }); assert.equal(r.status, 200, JSON.stringify(await r.clone().json())); return r.json(); };
  const disk = () => load(commentsPathFor(report)).threads;
  try {
    const t = (await post({ op: 'add', anchor: { quote: 'q' }, text: 'one' })).threads[0];
    assert.equal(disk()[0].id, t.id);
    const r = await post({ op: 'reply', threadId: t.id, text: 'two' });
    const [m1, m2] = r.threads[0].messages;
    await post({ op: 'edit', threadId: t.id, messageId: m1.id, text: 'one!' });
    assert.equal(disk()[0].messages[0].text, 'one!');
    assert.equal((await (await fetch(base + '/comments')).json()).threads.length, 1); // poll
    await post({ op: 'resolve', threadId: t.id });
    assert.equal(disk()[0].status, 'resolved');
    await post({ op: 'reopen', threadId: t.id });
    assert.equal(disk()[0].status, 'open');
    await post({ op: 'delete', threadId: t.id, messageId: m2.id });
    assert.ok(disk()[0].messages[1].deleted);
    await post({ op: 'delete', threadId: t.id, messageId: m1.id });
    assert.equal(disk()[0].status, 'deleted');
    const log = fs.readFileSync(path.join(d, 'r.comments.log.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
    assert.deepEqual(log.map((x) => x.op.op), ['add', 'reply', 'edit', 'resolve', 'reopen', 'delete', 'delete']);
    assert.equal(log[0].created.length, 2); // thread id + first message id
    assert.equal((await fetch(base + '/comments', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ threads: [] }) })).status, 400); // no whole-file replace
    assert.equal(disk().length, 1);
  } finally {
    srv.close();
  }
});

test('lint warns on long sentences, paragraphs and bullets outside <details> only', () => {
  const long = Array(22).fill('word').join(' ') + '.';
  const w = lintReport(`# T\n\n${long}\n\n- ${Array(30).fill('b').join(' ')}\n\n<details>\n<summary>x</summary>\n\n${long}\n\n</details>\n\nShort one.\n`);
  assert.ok(w.some((x) => x.line === 3 && /sentence has 22 words/.test(x.msg)));
  assert.ok(w.some((x) => x.line === 5 && /bullet has 30 words/.test(x.msg)));
  assert.ok(!w.some((x) => x.line > 6));
  const para = Array(9).fill('Five words in this one.').join(' ');
  assert.ok(lintReport(para).some((x) => /paragraph has 45 words/.test(x.msg)));
});

test('two tabs with stale state cannot wipe each other; purge only via CLI', async () => {
  const d = tmp();
  const report = path.join(d, 'r.html');
  fs.writeFileSync(report, '<html></html>');
  const srv = createServer(report).listen(0, '127.0.0.1');
  await new Promise((r) => srv.once('listening', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const post = (b) => fetch(base + '/comments', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }).then((r) => r.json());
  try {
    const tabB = await (await fetch(base + '/comments')).json(); // tab B loads: empty
    const a = await post({ op: 'add', anchor: { quote: 'qa' }, text: 'from tab A' });
    assert.equal(tabB.threads.length, 0); // B is stale
    await post({ op: 'add', anchor: { quote: 'qb' }, text: 'from tab B' }); // B acts on stale view
    await post({ op: 'purge' }).then((r) => assert.match(r.error, /one op/));
    const file = commentsPathFor(report);
    assert.deepEqual(load(file).threads.map((t) => t.messages[0].text), ['from tab A', 'from tab B']);
    await post({ op: 'delete', threadId: a.threads[0].id });
    const cli = (...x) => execFileSync('node', [path.join(dir, '..', 'comments.mjs'), ...x], { encoding: 'utf8' });
    assert.doesNotMatch(cli('list', file, '--all'), /from tab A/); // hidden
    assert.equal(load(file).threads.length, 2); // still stored
    assert.match(cli('purge', file), /purged 1/);
    assert.equal(load(file).threads.length, 1);
  } finally {
    srv.close();
  }
});

// ---- comment sweep fixes ----
const TPL = fs.readFileSync(new URL('../../templates/report.html', import.meta.url), 'utf8');
test('sweep 1: phone nav peeks the sheet and scrolls the highlight above it', () => {
  assert.match(TPL, /aside\.margin\.peek\{max-height:38vh\}/);
  assert.match(TPL, /openSheet\(true,true\)/);
  assert.match(TPL, /innerHeight\*0\.18/);
});
test('sweep 2+3: charts, diagrams and images take whole-block comments; no dead Comment button', async () => {
  assert.match(TPL, /function blockButtons\(\)/);
  assert.match(TPL, /figure\.chart:not\(\.checklist\):not\(\.decision\),main\.doc img/);
  assert.match(TPL, /if\(!r\|\|!\(selOffsets\(r\)\.ok\|\|vizSel\(r\)\)\)\{cbtn\.style\.display='none'/);
  const doc = apply({ threads: [] }, { op: 'add', author: 'you', text: 'x', anchor: { headingId: 'h', quote: '[flow] Release', block: 'flow-release' } });
  assert.equal(doc.threads[0].anchor.block, 'flow-release');
});
test('sweep 5: table sort and filter re-place the cards', () => {
  assert.match(TPL, /body\.appendChild\(r\)\}\);if\(placed\)place\(\)/);
  assert.match(TPL, /shown\+' of '\+n:'';if\(placed\)place\(\)/);
});
test('sweep 6: the poll compares clean server data (marks kept apart)', () => {
  assert.doesNotMatch(TPL, /_mark/);
  assert.match(TPL, /marks\[t\.id\]=/);
});
test('panels: solid sticky comments header, quiet Reply link on inactive cards, Arc tinted panels', () => {
  assert.match(TPL, /\.mhead\{background:var\(--sbg\)!important/);
  assert.match(TPL, /\.th:not\(\.act\):not\(\.drafting\)>\.rin\{display:none\}/);
  assert.match(TPL, /el\('button','rlink','Reply…'\)/);
  assert.doesNotMatch(TPL, /\.th textarea,#composer/);
  assert.match(TPL, /nav\.outline\{background:var\(--sbg\)/);
  assert.match(TPL, /aside\.margin\{background:var\(--sbg\)/);
});
test('composer regression: the new-comment card always shows its input; quiet panels; full outline', () => {
  assert.match(TPL, /#threads \.th:not\(\.act\):not\(\.drafting\)>\.rin\{display:none\}/);
  assert.match(TPL, /el\('div','th act newc'\)/);
  assert.match(TPL, /\.newc \.rin \.row\{display:flex!important\}/);
  assert.match(TPL, /aside\.margin\{background:none!important/);
  assert.match(TPL, /nav\.outline\{max-height:none!important;overflow:visible!important\}/);
  assert.doesNotMatch(TPL, /lis\.forEach\(function\(l\)\{if\(l\._kids\)setOpen\(l,l===top\)\}\)/);
});
test('comments counter bar stays sticky: the comments column spans the full page height', () => {
  assert.match(TPL, /@media \(min-width:1101px\)\{aside\.margin\{align-self:stretch!important\}\}/);
});
