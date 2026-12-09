// The matcher behind "Search inside a report" (templates/report/search.js, part 1): exact, accent, stem, typo,
// sound-alike and many-word queries, snippets, and speed on a 30,000-word report.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { performance } from 'node:perf_hooks';
import { reportTemplate } from '../report-lib.mjs';

// the same file the page inlines; without a document it only defines the matcher
const SRC = fs.readFileSync(new URL('../../templates/report/search.js', import.meta.url), 'utf8');
const box = { performance };
box.globalThis = box;
vm.runInNewContext(SRC, box);
const S = box.ReportSearch;

const DOCS = [
  'The pricing page ships next week.',                 // 0
  'Giá vé đã được cập nhật cho sự kiện Hà Nội.',       // 1
  'We are running the migration tonight.',             // 2
  'The rollout plan needs a canary group first.',      // 3
  'Call me on the phone before the night shift.',      // 4
  'Tests passed: 412 of 412. Flaky tests were fixed.', // 5
  'Résumé of the café meeting.',                       // 6
  'Nothing here matches at all.',                      // 7
  'The plan for the canary rollout is ready.',         // 8
  'Plain text only.',                                  // 9
  'A photo of the whole team.',                        // 10
].map((text) => ({ text }));
const idx = S.buildIndex(DOCS);
const ids = (q) => Array.from(S.search(idx, q).hits, (h) => h.i);

test('search: exact word, any letter case', () => {
  assert.deepEqual(ids('pricing'), [0]);
  assert.deepEqual(ids('PRICING'), [0]);
  assert.deepEqual(ids('412'), [5]);
});

test('search: accents fold both ways (Vietnamese, French)', () => {
  assert.equal(S.foldText('Giá vé ĐÃ được'), 'gia ve da duoc');
  assert.deepEqual(ids('gia ve'), [1]);
  assert.deepEqual(ids('ha noi'), [1]);
  assert.deepEqual(ids('Hà Nội'), [1]);
  assert.deepEqual(ids('resume'), [6]);
  assert.deepEqual(ids('café'), [6]);
  assert.deepEqual(ids('cafe'), [6]);
});

test('search: word stems meet (run / running, test / tests, ship / ships)', () => {
  assert.equal(S.stem('running'), 'run');
  assert.equal(S.stem('pricing'), S.stem('price'));
  assert.equal(S.stem('tests'), 'test');
  assert.equal(ids('run')[0], 2);
  assert.equal(ids('runs')[0], 2);
  assert.equal(ids('test')[0], 5);
  assert.equal(ids('shipped')[0], 0);
  assert.equal(ids('migrations')[0], 2);
});

test('search: typos still find the word (one edit for 4-6 letters, more for long words)', () => {
  assert.equal(ids('pricng')[0], 0);
  assert.equal(ids('migartion')[0], 2);
  assert.equal(ids('canray')[0] === 3 || ids('canray')[0] === 8, true);
  assert.equal(ids('rolout')[0] === 3 || ids('rolout')[0] === 8, true);
  assert.equal(S.editDistance('pricng', 'pricing', 1), 1);
  assert.equal(S.editDistance('abc', 'xyz', 1), 2); // gives up past the limit
  assert.equal(S.editDistance('plna', 'plan', 1), 1); // two swapped letters are one typo
  assert.equal(ids('plna').includes(3) && ids('plna').includes(8), true);
  assert.deepEqual(ids('zzzzqq'), []);
});

test('search: look-alikes show only when the word itself is not in the report', () => {
  assert.equal(ids('test').includes(9), false); // "test" is there, so "text" stays out
  assert.equal(ids('text').includes(5), false);
  const both = ids('tezt'); // in neither: one edit from both
  assert.equal(both.includes(5) && both.includes(9), true);
  assert.equal(ids('plan').includes(9), false); // "plain" is one edit from "plan", but "plan" is there
});

test('search: sound-alike spellings (fone / phone, foto / photo), kept to words spelled nearly the same', () => {
  assert.equal(S.phoneticKey('phone'), S.phoneticKey('fone'));
  assert.equal(S.phoneticKey('night'), S.phoneticKey('nite'));
  assert.deepEqual(ids('fone'), [4]);
  assert.deepEqual(ids('foto'), [10]);
  assert.deepEqual(ids('nite'), []); // same sound as "night", "need" and "not", but too far in spelling: no guess
});

test('search: prefix while typing', () => {
  assert.equal(ids('pri')[0], 0);
  assert.equal(ids('migr')[0], 2);
});

test('search: many words; a block with every word comes first, the exact phrase first of all', () => {
  const r = Array.from(S.rank(idx, S.search(idx, 'canary rollout')), (h) => h.i);
  assert.deepEqual(r.slice(0, 2), [8, 3]); // 8 holds the phrase "canary rollout"; 3 holds both words apart
  const two = ids('pricing migration'); // no block holds both: each still shows (words are joined with OR)
  assert.deepEqual([...two].sort(), [0, 2]);
  assert.equal(ids('plan canary pricing').length, 3);
  assert.equal(S.search(idx, 'canary  rollout canary').words, 2); // repeated words count once
});

// ---- "smart" search: match as many of the typed words as possible ----
const MEM = [
  'You can send an image from the phone.',                                             // 0  both words, 3 words apart
  'The image is sharp.',                                                               // 1  image only
  'Sending works again after the fix.',                                                // 2  send only (as "Sending")
  'Image send is the new button.',                                                     // 3  the exact phrase
  'An image was added on Monday. ' + 'Filler words go here. '.repeat(12) + 'We sent it to the team.', // 4  both, far apart ("sent")
  'Nothing to see.',                                                                   // 5
  'A table of images, sorted by date.',                                                // 6  image only (plural)
].map((text) => ({ text }));
const mem = S.buildIndex(MEM);
const ranked = (q) => Array.from(S.rank(mem, S.search(mem, q)), (h) => ({ i: h.i, n: h.n, phrase: h.phrase, span: h.span }));

test('smart search: ANY typed word matches; nothing is hidden because another block holds more words', () => {
  const got = Array.from(S.search(mem, 'image send').hits, (h) => h.i).sort();
  assert.deepEqual(got, [0, 1, 2, 3, 4, 6]); // every block with "image" OR "send" (5 has neither)
  assert.equal(S.search(mem, 'image send').words, 2);
});

test('smart search: ranked by distinct words matched, then exact phrase, then closeness', () => {
  const r = ranked('image send');
  assert.deepEqual(r.map((x) => x.i).slice(0, 3), [3, 0, 4]); // phrase, then near, then far
  assert.deepEqual(r.slice(0, 3).map((x) => x.n), [2, 2, 2]);
  assert.equal(r[0].phrase, true);
  assert.equal(r[1].phrase, false);
  assert.ok(r[1].span < r[2].span, `near ${r[1].span} < far ${r[2].span}`);
  assert.deepEqual(r.slice(3).map((x) => x.n), [1, 1, 1]); // the one-word blocks come after every two-word block
  assert.deepEqual(r.slice(3).map((x) => x.i).sort(), [1, 2, 6]);
  // word order typed does not matter for "how many words", only for the phrase
  const back = ranked('send image');
  assert.deepEqual(back.slice(0, 3).map((x) => x.n), [2, 2, 2]);
  assert.equal(back.some((x) => x.phrase), false);
  // three words: 2 of 3 beats 1 of 3
  const three = ranked('image send zebra');
  assert.ok(three.slice(0, 3).every((x) => x.n === 2) && three.slice(3).every((x) => x.n === 1));
});

test('smart search: prefix, word forms and irregular forms (send -> sending, sent), one typo on 5+ letters', () => {
  const hit = (q) => Array.from(S.search(mem, q).hits, (h) => h.i).sort();
  assert.deepEqual(hit('send'), [0, 2, 3, 4]);   // send, Sending, send, sent
  assert.deepEqual(hit('sent'), [0, 2, 3, 4]);   // the other way round too
  assert.deepEqual(hit('sen'), [0, 2, 3, 4]);    // prefix while typing ("sent" via "sen…")
  assert.deepEqual(hit('imgae'), [0, 1, 3, 4, 6]); // one typo (a swap) on a 5-letter word
  assert.deepEqual(hit('imagr'), [0, 1, 3, 4, 6]);
  assert.deepEqual(hit('phome'), [0]);            // 5 letters, one typo: phone
  assert.deepEqual(hit('fxi'), []);               // 3 letters: no typo allowed
  // a 5+ letter word that IS in the text still finds its one-typo neighbours, ranked below the real word
  const t = S.buildIndex([{ text: 'the table is wide' }, { text: 'a cable is here' }, { text: 'tables and more' }]);
  assert.equal(S.search(t, 'table').hits[0].i === 0 || S.search(t, 'table').hits[0].i === 2, true);
  assert.equal(Array.from(S.search(t, 'table').hits, (h) => h.i).includes(1), false); // first letter differs: not a typo of "table"
});

test('smart search: every matched word is marked; a long block shows the stretches that hold them', () => {
  const res = S.search(mem, 'image send');
  const plain = (x) => JSON.parse(JSON.stringify(x)); // the matcher runs in its own context: compare plain copies
  const words = (text) => { const ms = S.marks(text, res); return plain(S.excerpt(text, ms, 120)).map((p) => p.ranges.map((g) => p.text.slice(g[0], g[1]))); };
  assert.deepEqual(words(MEM[0].text), [['send', 'image']]);
  assert.deepEqual(words(MEM[3].text), [['Image', 'send']]);
  const far = plain(S.excerpt(MEM[4].text, S.marks(MEM[4].text, res), 120)); // the two words are 300 characters apart
  assert.equal(far.length, 2);
  assert.deepEqual(far.map((p) => p.ranges.map((g) => p.text.slice(g[0], g[1]))), [['image'], ['sent']]);
  assert.ok(far[0].text.length + far[1].text.length <= 125);
  assert.ok(far[1].head && !far[1].tail);
  // marks tell which typed word each one stands for (bit 0 = image, bit 1 = send)
  assert.deepEqual(plain(S.marks(MEM[0].text, res)).map((m) => m[2]), [2, 1]);
});

test('search: empty and symbol-only queries return nothing', () => {
  assert.deepEqual(ids(''), []);
  assert.deepEqual(ids('   '), []);
  assert.deepEqual(ids('?!'), []);
  assert.deepEqual(Array.from(S.search(S.buildIndex([]), 'plan').hits), []);
});

test('search: matched words are marked in the text, the typed form or not', () => {
  const text = 'We are running the Migration tonight; it ran twice.';
  const cut = (q) => Array.from(S.ranges(text, S.search(idx, q).keys), (r) => text.slice(r[0], r[1]));
  assert.deepEqual(cut('run'), ['running', 'ran']); // "ran" is an irregular form of "run"
  assert.deepEqual(cut('migartion'), ['Migration']);
  const vi = 'Giá vé đã được cập nhật';
  assert.deepEqual(Array.from(S.ranges(vi, S.search(idx, 'gia ve').keys), (r) => vi.slice(r[0], r[1])), ['Giá', 'vé']);
});

test('search: a snippet is cut around the first match, on word edges', () => {
  const long = 'alpha '.repeat(60) + 'the pricing page ' + 'omega '.repeat(60);
  const rs = S.ranges(long, S.search(idx, 'pricing').keys);
  const sn = S.snippet(long, rs, 150);
  assert.ok(sn.text.length <= 150);
  assert.ok(sn.head && sn.tail);
  assert.equal(sn.text.slice(sn.ranges[0][0], sn.ranges[0][1]), 'pricing');
  assert.ok(!/^\s|\s$/.test(sn.text.slice(0, 1)));
  const short = S.snippet('short text', [], 150);
  assert.deepEqual([short.text, short.head, short.tail], ['short text', false, false]);
});

// ---- speed: under 50 ms a keystroke on a 30,000-word report ----
function bigReport() {
  let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const syl = ['ta', 'ri', 'mo', 'ken', 'lu', 'sa', 've', 'do', 'pi', 'nor', 'ba', 'che', 'ző', 'điệ', 'gra', 'ti', 'on', 'er', 'ing', 'ed', 'ly', 'ment'];
  const vocab = []; for (let i = 0; i < 5000; i++) { let w = ''; const n = 2 + Math.floor(rnd() * 3); for (let k = 0; k < n; k++) w += syl[Math.floor(rnd() * syl.length)]; vocab.push(w); }
  vocab.push('pricing', 'migration', 'rollout', 'canary', 'deployment', 'performance');
  const docs = []; let words = 0;
  while (words < 30000) { const n = 8 + Math.floor(rnd() * 40), ws = []; for (let k = 0; k < n; k++) ws.push(vocab[Math.floor(Math.pow(rnd(), 2) * vocab.length)]); words += n; docs.push({ text: ws.join(' ') + '.' }); }
  return { docs, words };
}

test('search: under 50 ms per keystroke on a 30,000-word report (and the index builds fast)', () => {
  const { docs, words } = bigReport();
  assert.ok(words >= 30000);
  const t0 = performance.now(); const big = S.buildIndex(docs); const buildMs = performance.now() - t0;
  assert.ok(buildMs < 1500, `index build took ${buildMs.toFixed(0)} ms`);
  let worst = 0;
  for (const q of ['performance', 'deploymnet rollout', 'canary pricing migration', 'tarimoken luxa', 'điệ gration']) {
    for (let n = 1; n <= q.length; n++) { // every keystroke of typing the query, cold (no memo from a run before)
      const part = q.slice(0, n); let best = Infinity;
      for (let rep = 0; rep < 25 && !(best < 25); rep++) { // best of a few: another process on a busy machine must not fail this
        big.memo.clear();
        const t = performance.now();
        const r = S.search(big, part);
        const order = S.rank(big, r); // the ranking (words matched, phrase, closeness) is part of every keystroke
        for (const h of Array.from(order).slice(0, 200)) S.excerpt(docs[h.i].text, S.marks(docs[h.i].text, r), 220); // what the page draws (up to 200 rows)
        best = Math.min(best, performance.now() - t);
      }
      worst = Math.max(worst, best);
    }
  }
  assert.ok(worst < 50, `slowest keystroke took ${worst.toFixed(1)} ms`);
  assert.ok(Array.from(S.search(big, 'deploymnet').hits).length > 0);
});

// ---- the page wiring ----
test('search: Search is its own icon button just left of the middle switch (report page and hub); inline box + in-place filter, no floating panel', () => {
  const REP = reportTemplate();
  const HUB = fs.readFileSync(new URL('../../templates/hub.html', import.meta.url), 'utf8');
  // its own icon-only button just left of the switch; the switch is Report · Decisions · Highlights
  assert.match(REP, /<button class="sbtn" id="searchBtn"[^>]*aria-label="Search inside this report" title="Search \(\/\)"><svg[^\n]*<\/svg><\/button>\n\s*<span class="vseg" id="vseg"[^\n]*id="hlBtn"[^\n]*<span class="lbl">Highlights<\/span><b>0<\/b><\/button><\/span>\n/);
  assert.match(REP, /function midPlace\(\)\{if\(inHub\)\{try\{if\(root\.parent\.__hubMid\)root\.parent\.__hubMid\(\)\}/); // centred over the report column; in the hub, the hub bar follows
  assert.match(REP, /\.sbtn\.on\{/);
  assert.equal((REP.match(/id="searchBtn"/g) || []).length, 1);
  assert.match(REP, /root\.__search=function\(v\)/);
  assert.doesNotMatch(REP, /#srch\b/); // the floating panel is gone
  assert.match(REP, /#srbar\{position:sticky/);
  assert.match(REP, /doc\.insertBefore\(resBox,doc\.firstChild\);doc\.insertBefore\(bar,resBox\)/); // inline, at the top of the content
  assert.match(REP, /html\.hlv main\.doc>#srbar:not\(\[hidden\]\)\{display:block!important\}/); // the box shows in the list views too
  assert.match(REP, /html\.srf main\.doc>:not\(#srbar\):not\(#srres\)\{display:none!important\}/); // the report gives way to the results
  assert.match(REP, /#hlview,#hlpop,#srbar,#srres'/); // comment anchors never read the search box or its results
  assert.match(REP, /@media \(hover:none\)\{#srres \.sr-j\{opacity:1/); // Jump always shown on touch
  assert.match(REP, /::highlight\(sr-hit\)/);
  assert.match(REP, /@media \(prefers-reduced-motion:reduce\)\{\.sr-flash/);
  assert.doesNotMatch(REP, /getElementById\('q'\)/); // "/" inside a report is the report's own search now
  assert.match(HUB, /<button class="sbtn" id="searchBtn"[^>]*title="Search \(\/\)"><svg[^\n]*<\/svg><\/button>\n\s*<span class="vseg" id="hubViews"[^\n]*id="hubHl"[^\n]*<span class="lbl">Highlights<\/span><b>0<\/b><\/button><\/span>\n/);
  assert.match(HUB, /window\.__hubMid=midPlace/);
  assert.equal((HUB.match(/id="searchBtn"/g) || []).length, 1);
  assert.match(HUB, /\$\('#searchBtn'\)\.onclick=function\(\)\{var w=fw\(\);if\(w&&w\.__search\)w\.__search\('toggle'\)\}/);
});
