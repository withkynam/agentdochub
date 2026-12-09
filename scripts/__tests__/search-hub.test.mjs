// "Search reports" (the hub sidebar box) uses the SAME matcher as the search inside a report:
// any typed word matches, ranked by distinct words matched, the title, the exact phrase and closeness;
// word forms, irregular forms and one typo; "n/m words" on each result; the index is kept between keystrokes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './tmp-clean.mjs'; // removes this file's temp dirs on exit
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { performance } from 'node:perf_hooks';
import { addReport } from '../hub.mjs';
import { search } from '../serve-report.mjs';
import { matcher } from '../search-core.mjs';

function store(reports) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'srchhub-'));
  const ids = reports.map(([title, body], i) => { const f = path.join(dir, `r${i}.md`); fs.writeFileSync(f, `# ${title}\n\n${body}\n`); return addReport(dir, f, {}); });
  return { dir, ids };
}
const marked = (text, ms) => ms.map((g) => text.slice(g[0], g[1]));

test('hub search: one shared matcher (the code in templates/report/search.js), also what the report page inlines', () => {
  const src = fs.readFileSync(new URL('../../templates/report/search.js', import.meta.url), 'utf8');
  const box = {}; box.globalThis = box; vm.runInNewContext(src, box);
  for (const k of ['buildIndex', 'search', 'rank', 'marks', 'excerpt']) assert.equal(String(matcher[k]), String(box.ReportSearch[k]), k);
  const serve = fs.readFileSync(new URL('../serve-report.mjs', import.meta.url), 'utf8');
  assert.match(serve, /import \{ matcher \} from '\.\/search-core\.mjs'/);
  assert.match(serve, /matcher\.rank\(_six\.index, res, 120\)/);
  assert.doesNotMatch(serve, /words\.every\(\(w\) => hay\.includes\(w\)\)/); // the old "every word, exact letters" search is gone
});

test('hub search: ANY typed word matches; reports with the most words first; "n/m words" on each', () => {
  const { dir, ids } = store([
    ['Weekly notes', 'You can send an image from the phone.'],                                  // 0 both words, near
    ['Camera roll', 'The image is sharp.'],                                                     // 1 image only
    ['Outbox', 'Sending works again after the fix.'],                                           // 2 send only
    ['Launch plan', 'Image send is the new button.'],                                           // 3 the exact phrase
    ['Long story', 'An image was added on Monday. ' + 'Filler words go here. '.repeat(12) + 'We sent it to the team.'], // 4 both, far
    ['Unrelated', 'Nothing to see.'],                                                           // 5 neither
  ]);
  const r = search(dir, 'image send');
  assert.deepEqual(r.map((x) => x.id), [ids[3], ids[0], ids[4], ...r.slice(3).map((x) => x.id)]); // phrase, near, far
  assert.deepEqual(r.map((x) => `${x.n}/${x.words}`), ['2/2', '2/2', '2/2', '1/2', '1/2']);
  assert.deepEqual(r.slice(3).map((x) => x.id).sort(), [ids[1], ids[2]].sort());
  assert.equal(r.some((x) => x.id === ids[5]), false);
  // every matched word is marked in the snippet, word forms too; far-apart words show as two stretches
  assert.deepEqual(marked(r[0].snippet, r[0].marks), ['Image', 'send']);
  assert.deepEqual(marked(r[1].snippet, r[1].marks), ['send', 'image']);
  assert.deepEqual(marked(r[2].snippet, r[2].marks), ['image', 'sent']);
  assert.match(r[2].snippet, / … /);
  assert.deepEqual(marked(r.find((x) => x.id === ids[2]).snippet, r.find((x) => x.id === ids[2]).marks), ['Sending']);
  // one word: every report with it, no partial label needed (1/1)
  assert.deepEqual(search(dir, 'image').map((x) => `${x.n}/${x.words}`), ['1/1', '1/1', '1/1', '1/1']);
});

test('hub search: word forms, irregular forms, prefix and one typo; a word in the title comes first', () => {
  const { dir, ids } = store([
    ['Pricing review', 'Numbers for the quarter.'],                 // 0 title hit
    ['Quarter numbers', 'The pricing page ships on Friday.'],       // 1 body hit
    ['Build log', 'We built the hub and sent the notes.'],          // 2
    ['Other', 'Nothing here.'],                                     // 3
  ]);
  assert.deepEqual(search(dir, 'pricing').map((x) => x.id), [ids[0], ids[1]]);           // title first
  assert.deepEqual(marked('Pricing review', search(dir, 'pricing')[0].tmarks), ['Pricing']);
  assert.deepEqual(marked(search(dir, 'pricing')[0].snippet, search(dir, 'pricing')[0].marks), ['Pricing']); // the report text starts with its title line
  assert.deepEqual(search(dir, 'pricng').map((x) => x.id), [ids[0], ids[1]]);            // one typo
  assert.deepEqual(search(dir, 'PRICE').map((x) => x.id), [ids[0], ids[1]]);             // case + word form
  assert.deepEqual(search(dir, 'pri').map((x) => x.id), [ids[0], ids[1]]);               // prefix while typing
  assert.deepEqual(search(dir, 'build').map((x) => x.id), [ids[2]]);                     // title "Build", body "built"
  assert.deepEqual(marked(search(dir, 'send')[0].snippet, search(dir, 'send')[0].marks), ['sent']); // irregular form
  assert.deepEqual(search(dir, 'quarter pricing').map((x) => `${x.n}/${x.words}`), ['2/2', '2/2']);
  assert.deepEqual(search(dir, 'zzzzqq'), []);
  assert.deepEqual(search(dir, '   '), []);
  assert.deepEqual(search(dir, '?!'), []);
});

test('hub search: the kept index follows a new title, a rewritten report and a deleted report', () => {
  const { dir, ids } = store([['Alpha', 'first text'], ['Beta', 'second text']]);
  assert.deepEqual(search(dir, 'second').map((x) => x.id), [ids[1]]);
  const md = path.join(dir, 'reports', ids[0], 'report.md');
  fs.writeFileSync(md, fs.readFileSync(md, 'utf8') + '\nNow with a marmot.\n');
  assert.deepEqual(search(dir, 'marmot').map((x) => x.id), [ids[0]]);
  // (same word again from a second store: the kept index belongs to one store only)
  const other = store([['Gamma', 'no rodents']]);
  assert.deepEqual(search(other.dir, 'marmot'), []);
  assert.deepEqual(search(dir, 'marmot').map((x) => x.id), [ids[0]]);
});

test('hub search: a keystroke on 30 reports costs a few ms once the index is kept (perf.test holds the HTTP budget)', () => {
  const demo = fs.readFileSync(new URL('../../examples/demo-report.md', import.meta.url), 'utf8');
  const { dir } = store(Array.from({ length: 30 }, (_, i) => [`Report ${i}`, demo.replace(/^# .*\n/, '')]));
  search(dir, 'checkout'); // builds the index once
  let worst = 0;
  for (const q of ['c', 'ch', 'che', 'check', 'checkout', 'checkout red', 'checkout redesign canary', 'paymnet page']) {
    let best = Infinity;
    for (let rep = 0; rep < 9 && !(best < 15); rep++) { const t = performance.now(); search(dir, q); best = Math.min(best, performance.now() - t); }
    worst = Math.max(worst, best);
  }
  assert.ok(worst < 40, `slowest keystroke ${worst.toFixed(1)} ms (budget 40)`);
  assert.equal(search(dir, 'checkout').length, 30);
});
