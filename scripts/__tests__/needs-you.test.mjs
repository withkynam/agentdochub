import { test } from 'node:test';
import assert from 'node:assert/strict';
import './tmp-clean.mjs'; // removes this file's temp dirs on exit
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addReport } from '../hub.mjs';
import { hubOp, loadHub, paths } from '../hub-store.mjs';
import { applyToFile } from '../comments-store.mjs';
import { checkToFile } from '../checklist-store.mjs';
import { needsYou, readOp, calloutKey, calloutsOf } from '../needs-you.mjs';
import { createHubServer } from '../serve-report.mjs';
import { createLive } from '../live.mjs';
process.env.REPORT_TZ = 'UTC';

const MD = '# Plan\n\nIntro.\n\n> [!needs-you] Approve the rollout window\n\n```decision\n{"id":"gate","question":"Enforce the e2e gate?","options":["Yes","Not yet"],"recommended":"Yes","why":"Stops untested UI."}\n```\n';
function setup(md = MD, o = { owner: 'lane-x' }) {
  const store = fs.mkdtempSync(path.join(os.tmpdir(), 'ny-'));
  const src = path.join(store, 'p.md'); fs.writeFileSync(src, md);
  const id = addReport(store, src, o);
  return { store, id, d: paths(store).report(id) };
}
const kinds = (r) => r.items.map((i) => i.kind).sort();

test('needs-you: new report, decision and callout show up with owner, title, age, target', () => {
  const { store, id } = setup();
  const r = needsYou(store);
  assert.deepEqual(kinds(r), ['callout', 'decision', 'new-report']);
  assert.equal(r.count, 3);
  for (const i of r.items) { assert.equal(i.report, id); assert.equal(i.title, 'Plan'); assert.equal(i.owner, 'lane-x'); assert.ok(Date.parse(i.at)); }
  assert.deepEqual(r.items.find((i) => i.kind === 'decision').target, { type: 'decision', id: 'gate' });
  const c = r.items.find((i) => i.kind === 'callout');
  assert.equal(c.text, 'Approve the rollout window');
  assert.deepEqual(c.target, { type: 'callout', id: calloutKey('Approve the rollout window') });
});

test('needs-you: opened (hub op, logged) and page seen list drop the new-report item', () => {
  const { store, id } = setup();
  assert.ok(!kinds(needsYou(store, { seen: [id] })).includes('new-report'));
  hubOp({ op: 'opened', id }, store);
  assert.ok(!kinds(needsYou(store)).includes('new-report'));
  // personal op: logged to the local (never synced) log, not the shared one
  assert.match(fs.readFileSync(paths(store).localLog, "utf8"), /"op":"opened"/);
  assert.doesNotMatch(fs.readFileSync(paths(store).log, "utf8"), /"op":"opened"/);
});

test('needs-you: decision drops off once answered (any action)', () => {
  const { store, d } = setup();
  checkToFile(path.join(d, 'decisions.json'), { op: 'decide', id: 'gate', action: 'ignore' });
  assert.ok(!kinds(needsYou(store)).includes('decision'));
});

test('needs-you: callout handled by hub op or by a resolved thread on its text', () => {
  const a = setup();
  const key = calloutKey('Approve the rollout window');
  hubOp({ op: 'handled', id: a.id, key }, a.store);
  assert.ok(!kinds(needsYou(a.store)).includes('callout'));
  hubOp({ op: 'unhandled', id: a.id, key }, a.store);
  assert.ok(kinds(needsYou(a.store)).includes('callout'));
  const cf = path.join(a.d, 'comments.json');
  const doc = applyToFile(cf, { op: 'add', anchor: { quote: 'rollout window' }, text: 'ok' });
  applyToFile(cf, { op: 'resolve', threadId: doc.threads[0].id });
  assert.ok(!kinds(needsYou(a.store)).includes('callout'));
  assert.deepEqual(calloutsOf('> [!needs-you] one\n> two\n\n> [!tip] x').map((c) => c.text), ['one two']);
});

test('needs-you: agent reply shows until read; a new reply shows again; resolved drops it', () => {
  const { store, id, d } = setup('# R\n\ntext here\n');
  hubOp({ op: 'opened', id }, store);
  const cf = path.join(d, 'comments.json');
  const t = applyToFile(cf, { op: 'add', anchor: { quote: 'text' }, text: 'why?' }).threads[0];
  assert.equal(needsYou(store).count, 0, 'user message last: nothing pending');
  applyToFile(cf, { op: 'reply', threadId: t.id, text: 'Because\nreasons', author: 'claude' });
  assert.deepEqual(needsYou(store).items.map((i) => [i.kind, i.text, i.target.id]), [['reply', 'Because reasons', t.id]]);
  readOp(store, id, { op: 'read', threadId: t.id });
  assert.equal(needsYou(store).count, 0);
  assert.match(fs.readFileSync(path.join(d, 'reads.log.jsonl'), 'utf8'), /"op":"read"/);
  applyToFile(cf, { op: 'reply', threadId: t.id, text: 'more', author: 'claude' });
  assert.equal(needsYou(store).count, 1);
  applyToFile(cf, { op: 'resolve', threadId: t.id });
  assert.equal(needsYou(store).count, 0);
  assert.throws(() => readOp(store, id, { op: 'read', threadId: 'nope' }), /no thread/);
});

test('needs-you: newest first across reports; archived skipped', async () => {
  const a = setup('# Old\n\n> [!needs-you] old one\n');
  await new Promise((r) => setTimeout(r, 15));
  const src = path.join(a.store, 'n.md'); fs.writeFileSync(src, '# New\n\n> [!needs-you] new one\n');
  const b = addReport(a.store, src, {});
  const r = needsYou(a.store);
  const at = r.items.map((i) => i.at);
  assert.deepEqual(at, [...at].sort().reverse());
  assert.equal(r.items[0].report, b);
  hubOp({ op: 'archive', id: b }, a.store);
  assert.ok(needsYou(a.store).items.every((i) => i.report === a.id));
});

test('server: GET /needs-you, POST opened/handled/read, bad ops rejected; live emits needs-you', async () => {
  const { store, id, d } = setup();
  const cf = path.join(d, 'comments.json');
  const t = applyToFile(cf, { op: 'add', anchor: { quote: 'Intro' }, text: 'q' }).threads[0];
  applyToFile(cf, { op: 'reply', threadId: t.id, text: 'a', author: 'claude' });
  const srv = createHubServer(store, { live: false }).listen(0, '127.0.0.1');
  await new Promise((r) => srv.once('listening', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const post = (b) => fetch(base + '/needs-you', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
  try {
    assert.equal((await (await fetch(base + '/needs-you')).json()).count, 4);
    assert.equal((await (await fetch(`${base}/needs-you?seen=${id}`)).json()).count, 3);
    assert.equal((await (await post({ op: 'opened', id })).json()).count, 3);
    assert.equal((await (await post({ op: 'handled', id, key: calloutKey('Approve the rollout window') })).json()).count, 2);
    assert.equal((await (await post({ op: 'read', id, threadId: t.id })).json()).count, 1);
    assert.equal((await post({ op: 'delete', id })).status, 400);
    assert.equal((await post({ op: 'read', id, threadId: 'x' })).status, 400);
    assert.ok(loadHub(store).reports[0].opened);
  } finally { srv.close(); }
  const lv = createLive(store);
  const got = [];
  lv.route({ on() {} }, { writeHead() {}, write(l) { if (l.startsWith('data:')) got.push(JSON.parse(l.slice(5))); } });
  lv.tick();
  readOp(store, id, { op: 'read', threadId: t.id, count: 0 });
  const f = path.join(d, 'reads.json'), tm = new Date(Date.now() + 5000); fs.utimesSync(f, tm, tm);
  lv.tick();
  assert.ok(got.some((e) => e.type === 'reads' && e.id === id) && got.some((e) => e.type === 'needs-you'), JSON.stringify(got));
  lv.stop();
});

test('hub page: Needs you item, list panel, live refetch, actions, g n key', () => {
  const hub = fs.readFileSync(new URL('../../templates/hub.html', import.meta.url), 'utf8');
  assert.match(hub, /<div id="needs" hidden/);
  // the contributor avatar grid and the team-access link (with its marker comment) may sit between
  assert.match(hub, /<div id="inboxSlot"><\/div>\n\s*(<div id="peopleGrid"[^>]*><\/div>\n\s*)?(<!--[^\n]*-->\n\s*<div id="accessBox"[^\n]*<\/div><\/div>\n\s*)?<div class="srch">/, 'Inbox sits above the search bar (the contributor avatar grid may sit between)');
  assert.match(hub, /slot\.appendChild\(nyRow\(\)\)/);
  assert.match(hub, /ev\.type==='needs-you'\)\{fetchNeeds\(\)/);
  assert.match(hub, /fetch\('needs-you\?seen='/);
  assert.match(hub, /Claude replied on /);
  assert.match(hub, /op:'reply',threadId:i\.target\.id,text:v,author:'you'/);
  assert.match(hub, /op:'decide',id:i\.target\.id,choice:o\.id/);
  assert.match(hub, /op:'handled',id:i\.report,key:i\.target\.id/);
  assert.match(hub, /op:'opened',id:r\.id/);
  assert.match(hub, /op:'read',id:i\.report,threadId:i\.target\.id/);
  assert.match(hub, /__focusThread/);
  assert.match(hub, /e\.key==='n'&&Date\.now\(\)-gAt<900/);
  assert.doesNotMatch(hub, /setInterval\(fetchNeeds/, 'no extra polling loop');
});
