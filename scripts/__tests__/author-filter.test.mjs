// The author filter of the comments column: who counts as an author of a thread, and what the chips count.
// templates/report/author-filter.js is plain browser code with no DOM; it is run here as it is, after the author
// registry (templates/report/authors.js), which names the agent kinds.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { reportTemplate } from '../report-lib.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const T = path.join(here, '..', '..', 'templates');
const box = {}; vm.createContext(box);
for (const f of ['authors.js', 'author-filter.js']) vm.runInContext(fs.readFileSync(path.join(T, 'report', f), 'utf8'), box);
const A = box.AuthorFilter;
const plain = (x) => JSON.parse(JSON.stringify(x));

const ME = { name: 'Alice Ng', email: 'alice@example.com' };
const mine = (m) => !m.by || m.by.email === ME.email;
const me = (text) => ({ author: 'you', text, by: ME });
const mai = (text) => ({ author: 'you', text, by: { name: 'Mai Tran', email: 'mai@example.com' }, who: { login: 'mai', name: 'Mai Tran', avatar: 'a.png' } });
const bo = (text) => ({ author: 'you', text, by: { name: 'Bo Le', email: 'Bo@Example.com' } }); // no GitHub login: keyed by email
const cl = (text, name = 'lane-a') => ({ author: 'claude', text, agent: { name, sessionId: 's-' + name } });
const th = (id, status, messages, extra = {}) => ({ id, status, messages, anchor: { quote: id }, ...extra });
const THREADS = [
  th('t1', 'open', [me('q'), cl('a')]),                              // mine, Claude replied
  th('t2', 'open', [mai('q')]),                                      // Mai alone
  th('t3', 'resolved', [mai('q'), me('r')]),                         // Mai's, I replied
  th('t4', 'open', [cl('Changed: x', 'lane-b')], { kind: 'update' }), // an update note = Claude's
  th('t5', 'resolved', [cl('note')], { kind: 'update' }),
  th('t6', 'open', [bo('q'), { ...cl('gone'), deleted: true }]),      // Claude's reply was deleted: not an author here
];

test('author key: agents by kind, me, other people by login, else email, else name', () => {
  assert.equal(A.keyOf(cl('x'), mine), 'agent:claude');
  assert.equal(A.keyOf(me('x'), mine), 'me');
  assert.equal(A.keyOf({ author: 'you', text: 'x' }, mine), 'me');          // solo store: no "by"
  assert.equal(A.keyOf(mai('x'), mine), 'h:mai');
  assert.equal(A.keyOf(bo('x'), mine), 'h:bo@example.com');
  assert.equal(A.keyOf({ author: 'you', by: { name: 'Zed' } }, mine), 'h:zed');
  assert.equal(A.keyOf(mai('x')), 'me');                                     // no way to tell people apart: all "me"
  // agent kinds come from the registry: a reply that names another registered agent app is that agent's
  assert.equal(A.keyOf({ author: 'claude', agent: { app: 'codex', name: 'x' } }, mine), 'agent:codex');
  assert.equal(A.keyOf({ author: 'claude', agent: { app: 'no-such-agent' } }, mine), 'agent:claude');
  assert.equal(A.KINDS, undefined);                                          // no second list of kinds here
});

test('author list: me first, people in order of first message, agents last; n = threads they started or replied in', () => {
  const l = A.list(THREADS, mine);
  assert.deepEqual(plain(l.map((a) => [a.key, a.kind, a.n])), [['me', 'me', 2], ['h:mai', 'human', 2], ['h:bo@example.com', 'human', 1], ['agent:claude', 'agent', 3]]);
  assert.equal(l[1].who.login, 'mai');
  assert.equal(l[3].agent, 'claude');
  assert.deepEqual(plain(l[3].agents.map((g) => g.name)), ['lane-a', 'lane-b', 'lane-a']); // the deleted reply is left out
  assert.deepEqual(plain(A.list([], mine)), []);
});

test('a thread counts for an author who started it OR replied in it; several authors = any of them', () => {
  const ids = (sel) => THREADS.filter((t) => A.match(t, sel, mine)).map((t) => t.id);
  assert.deepEqual(ids([]), ['t1', 't2', 't3', 't4', 't5', 't6']);          // none selected = everyone
  assert.deepEqual(ids(['me']), ['t1', 't3']);                               // t3: I only replied
  assert.deepEqual(ids(['agent:claude']), ['t1', 't4', 't5']);               // update notes are Claude's; t6's reply is deleted
  assert.deepEqual(ids(['h:mai']), ['t2', 't3']);
  assert.deepEqual(ids(['me', 'agent:claude']), ['t1', 't3', 't4', 't5']);
  assert.deepEqual(ids(['h:bo@example.com', 'h:mai']), ['t2', 't3', 't6']);
});

test('chip counts follow the selected authors', () => {
  const unread = (t) => t.id === 't1' || t.id === 't4';
  assert.deepEqual(plain(A.counts(THREADS, [], mine, unread)), { open: 4, unread: 2, resolved: 2, all: 6 });
  assert.deepEqual(plain(A.counts(THREADS, ['me'], mine, unread)), { open: 1, unread: 1, resolved: 1, all: 2 });
  assert.deepEqual(plain(A.counts(THREADS, ['agent:claude'], mine, unread)), { open: 2, unread: 2, resolved: 1, all: 3 });
  assert.deepEqual(plain(A.counts(THREADS, ['h:mai'], mine, unread)), { open: 1, unread: 0, resolved: 1, all: 2 });
  assert.deepEqual(plain(A.counts(THREADS, ['me', 'agent:claude'], mine, unread)), { open: 2, unread: 2, resolved: 2, all: 4 });
  assert.deepEqual(plain(A.counts(THREADS, ['h:mai'], mine)), { open: 1, unread: 0, resolved: 1, all: 2 }); // no unread test given
});

test('the saved choice: toggling adds and removes; authors with no comments here are dropped', () => {
  assert.deepEqual(plain(A.toggle([], 'me')), ['me']);
  assert.deepEqual(plain(A.toggle(['me'], 'agent:claude')), ['me', 'agent:claude']);
  assert.deepEqual(plain(A.toggle(['me', 'agent:claude'], 'me')), ['agent:claude']);
  const l = A.list(THREADS, mine);
  assert.deepEqual(plain(A.effective(['h:gone', 'me', 'me', 'agent:claude'], l)), ['me', 'agent:claude']);
  assert.deepEqual(plain(A.effective(null, l)), []);
});

test('page: one chip row without Updates, the author grid above it, and the filtered set drives the column', () => {
  const REP = reportTemplate();
  const chips = [...REP.match(/<span class="chips" id="cfilter"[\s\S]*?<\/span>/)[0].matchAll(/data-f="(\w+)"/g)].map((m) => m[1]);
  assert.deepEqual(chips, ['open', 'unread', 'resolved', 'all']);
  assert.match(REP, /<span class="cauthors" id="cauthors" role="group" aria-label="Show comments by author" hidden><\/span><span class="chips" id="cfilter"/);
  assert.match(REP, /#cfilter\{flex-wrap:nowrap;/);
  assert.match(REP, /function inFilter\(t\)\{return byAuthor\(t\)&&\(/);
  assert.match(REP, /var cnt=AuthorFilter\.counts\(scoped\(\),aeff,isMine,isUnread\)/);
  assert.match(REP, /function setAll\(on\)\{visNow\.forEach\(/);          // Collapse all: the threads shown
  assert.match(REP, /resolveBar\(cf!=='resolved'\?vis\.filter\(/);        // Resolve all: the open threads shown (vis = status chip + authors)
  assert.match(REP, /var AKEY='cauth:'\+location\.pathname/);              // remembered per report
  assert.doesNotMatch(REP, /cf==='updates'|data-f="updates"/);
});

test('one shared avatar grid: the hub sidebar and the report both draw PeopleGrid, with one stylesheet', () => {
  const hub = fs.readFileSync(path.join(T, 'hub.html'), 'utf8'), REP = reportTemplate();
  assert.match(hub, /<link rel="stylesheet" href="ui\/people-grid\.css">/);
  assert.match(hub, /<script src="ui\/people-grid\.js"><\/script>/);
  assert.match(hub, /g\.appendChild\(PeopleGrid\.grid\(ppl,/);
  assert.doesNotMatch(hub, /\.pav\{|el\('button','pav'/);                   // no private copy of the avatar in the hub
  assert.match(REP, /PeopleGrid\.grid\(ps,/);
  assert.equal(REP.split('.pav{position:relative').length - 1, 1);
  assert.equal(REP.split('root.PeopleGrid=').length - 1, 1);
  // colours only through the author registry: the grid stamps each avatar, its stylesheet reads --k / --kbg / --kmark
  const css = fs.readFileSync(path.join(T, 'report', 'people-grid.css'), 'utf8'), js = fs.readFileSync(path.join(T, 'report', 'people-grid.js'), 'utf8');
  assert.match(js, /root\.Authors\.stamp\(b,o\.stamp\)/);
  assert.match(REP, /stamp:function\(p\)\{return p\.sample\}/);
  assert.match(css, /\.pav\.pav-agent\[data-kind\] \.in\{[^}]*var\(--kbg\) var\(--kmark\)/);
  assert.doesNotMatch(css + js, /--k-[a-z]|data-kind="|--claude|--spark|#D97757/i);
  const serve = fs.readFileSync(path.join(here, '..', 'serve-report.mjs'), 'utf8');
  assert.match(serve, /p === '\/ui\/people-grid\.css' \|\| p === '\/ui\/people-grid\.js'/);
});
