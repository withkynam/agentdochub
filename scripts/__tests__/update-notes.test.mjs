// Update notes: the hub's "this section was added / changed / removed" notes (update-notes.mjs, comments-core op 'note').
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './tmp-clean.mjs'; // removes this file's temp dirs on exit
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
process.env.REPORT_TZ = 'UTC';
process.env.REPORT_TZ_LABEL = 'UTC';
const { diffSections, sectionsOf, applyUpdateNotes, matchNotes, noteFlags, summarize, overview, ITEM_MAX, noteText, readBase, TOP } = await import('../update-notes.mjs');
const { apply, isNote } = await import('../comments-core.mjs');
const { load, applyToFile, replayLog, logPathFor } = await import('../comments-store.mjs');
const { needsYou } = await import('../needs-you.mjs');
const { compactRef } = await import('../agent-link.mjs');
const { hubView } = await import('../serve-report.mjs');
const { reanchorFile } = await import('../reanchor.mjs');
const { reportTemplate } = await import('../report-lib.mjs');

const here = path.dirname(fileURLToPath(import.meta.url));
const HUB = path.join(here, '..', 'hub.mjs');
const DEMO = fs.readFileSync(path.join(here, '..', '..', 'examples', 'demo-report.md'), 'utf8');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'un-'));
const cli = (store, ...a) => execFileSync('node', [HUB, ...a], { encoding: 'utf8', env: { ...process.env, REPORT_HUB_DIR: store, REPORT_DELIVER_ALLOW: 'fake-lane', REPORT_AGENT_SESSION: '', CLAUDE_SESSION_NAME: '' } });

const A = '# Rollout plan\n\nIntro line one.\n\n## TL;DR\n\nUpdated 10:00. All good.\n\n## Risks\n\n- Disk may fill up.\n- Tests are slow.\n\n## Old stuff\n\nThis part will be removed later on, it is long enough.\n\n## Timeline\n\nShip on Friday.\n';
const B = '# Rollout plan\n\nIntro line one.\n\n## TL;DR\n\nUpdated 10:30. All good.\n\n## Risks\n\n- Disk may fill up.\n- Tests are slow.\n- Memory is tight.\n\n## New findings\n\nSomething brand new here.\n\n## Timeline\n\nShip on Friday.\n';
const WHO = { name: 'fake-lane', sessionId: 'sid-0001' };
const AT = new Date('2026-12-09T14:32:00Z');

test('diff: one item per added, changed and removed section, anchored at its heading; unchanged sections give nothing', () => {
  const d = diffSections(A, B);
  assert.deepEqual(d.map((x) => `${x.type}:${x.id}`), ['changed:tl-dr', 'changed:risks', 'added:new-findings', 'removed:old-stuff']);
  const [tl, risks, added, removed] = d;
  assert.equal(tl.anchor.quote, 'TL;DR');
  assert.equal(tl.anchor.headingId, 'tl-dr');
  assert.equal(tl.summary, '"Updated 10:00. All good." → "Updated 10:30. All good."');
  assert.equal(risks.summary, 'added "Memory is tight."');
  assert.equal(added.anchor.quote, 'New findings');
  // removed: anchored at the nearest heading that is still there (the one before it), old text kept
  assert.equal(removed.heading, 'Old stuff');
  assert.equal(removed.anchor.headingId, 'risks');
  assert.equal(removed.anchor.quote, 'Risks');
  assert.match(removed.removed, /^Old stuff\nThis part will be removed later on/);
  assert.deepEqual(diffSections(A, A), []);
  assert.deepEqual(diffSections(B, B), []);
});

test('diff: a new section at the top does not mark the sections below it (their ids and numbers move, their content does not)', () => {
  assert.deepEqual(diffSections(DEMO, DEMO), []);
  const first = DEMO.indexOf('\n## ');
  const withNew = DEMO.slice(0, first) + '\n## Brand new part\n\nFresh words here.\n\n```checklist\n{"title":"New list","items":[{"text":"one"},{"text":"two"}]}\n```\n' + DEMO.slice(first);
  const d = diffSections(DEMO, withNew);
  assert.deepEqual(d.map((x) => `${x.type}:${x.id}`), ['added:brand-new-part'], JSON.stringify(d.map((x) => [x.type, x.id, x.summary])));
});

test('diff: a renamed heading is one change; text above the first heading is "Top of the report"; a removed first section anchors forward', () => {
  const ren = diffSections(A, A.replace('## Old stuff', '## Legacy notes'));
  assert.deepEqual(ren.map((x) => `${x.type}:${x.id}`), ['changed:legacy-notes']);
  assert.match(ren[0].summary, /heading renamed from 'Old stuff'/);
  const top = diffSections(A, A.replace('Intro line one.', 'Intro line two.'));
  assert.deepEqual(top.map((x) => [x.type, x.id, x.heading]), [['changed', '', TOP]]);
  assert.equal(top[0].anchor.quote, 'Intro line two.');
  assert.equal(top[0].anchor.headingId, '');
  const noTl = diffSections('# T\n\n## First\n\nGone soon, long enough text.\n\n## Second\n\nStays.\n', '# T\n\n## Second\n\nStays.\n');
  assert.deepEqual(noTl.map((x) => [x.type, x.anchor.quote]), [['removed', 'Second']]);
  // a chart whose data changed but whose words did not is still a change
  const c1 = '# T\n\n## Numbers\n\n```chart\n{"type":"bar","title":"Runs","data":[{"label":"a","value":1},{"label":"b","value":2}]}\n```\n';
  const cd = diffSections(c1, c1.replace('"value":2', '"value":9'));
  assert.equal(cd.length, 1);
  assert.equal(cd[0].type, 'changed');
});

test('summaries: the changed lines\' own words first, the line counts after; long lines shown from where they differ', () => {
  assert.equal(summarize(['a b'], ['a b', 'c d']), 'added "c d"');
  assert.equal(summarize(['a b', 'c d'], ['a b']), 'removed "c d"');
  // many changes: 3 quoted items at most, then "+N more", then the counts
  assert.equal(summarize(['one', 'two'], ['x', 'y', 'z']), 'added "x"; added "y"; added "z"; +2 more (3 lines added, 2 removed)');
  assert.equal(summarize(['keep'], ['keep', 'n1', 'n2', 'n3']), 'added "n1"; added "n2"; added "n3" (3 lines added)');
  assert.equal(summarize(['keep', 'o1', 'o2', 'o3', 'o4'], ['keep']), 'removed "o1"; removed "o2"; removed "o3"; +1 more (4 lines removed)');
  assert.equal(summarize(['x'], ['x'], { textSame: true }), 'a chart, diagram or layout changed');
  assert.equal(summarize(['first line', 'second line'], ['second line', 'first line']), 'moved "second line"');
  const long = 'The rollout of the new gate to every lane is planned for ';
  assert.match(summarize([long + 'Friday'], [long + 'Monday']), /^"….*Friday" → "….*Monday"$/);
  // one quoted item is about 120 characters
  const big = summarize(['keep'], ['keep', 'word '.repeat(80).trim()]);
  assert.match(big, /^added "(word ){10,}.*…"$/);
  assert.ok(big.length <= ITEM_MAX + 'added ""'.length, String(big.length));
  // counts alone ONLY when the diff has no words to quote
  assert.equal(summarize(['—', '–'], ['***', '---', '—']), '2 lines added, 1 removed');
  assert.equal(summarize(['a'], ['a', '—']), '1 line added');
  for (const s of [summarize(['a b'], ['a b', 'c d']), summarize(['one', 'two'], ['x', 'y', 'z']), summarize(['o1', 'o2', 'o3'], ['n1'])]) assert.doesNotMatch(s, /^\d+ lines? (added|removed)/, s);
  assert.equal(overview(['First.', '—', 'Second.', 'Third.', 'Fourth.', 'Fifth.']), '"First."; "Second."; "Third."; +2 more');
  assert.equal(noteText({ type: 'added' }, '', '14:32'), 'Added this section (14:32)');
  assert.equal(noteText({ type: 'added', summary: '"First."' }, '', '14:32'), 'Added this section: "First." (14:32)');
  assert.equal(noteText({ type: 'added', summary: '"First."' }, 'the load test part', '14:32'), 'Added this section: the load test part · "First." (14:32)');
  assert.equal(noteText({ type: 'changed', summary: 'added "x"' }, '', '14:32'), 'Changed: added "x" (14:32)');
  // --note given: the agent's words first, the diff summary after them
  assert.equal(noteText({ type: 'changed', summary: 'added "x"' }, 'my words', '14:32'), 'Changed: my words · added "x" (14:32)');
  assert.equal(noteText({ type: 'removed', heading: 'Old stuff' }, '', '14:32'), "Removed section 'Old stuff' (14:32)");
});

const TBL = (rows, bullets) => `# T\n\n## Live now\n\n| Part | State |\n|---|---|\n${rows.map((r) => `| ${r[0]} | ${r[1]} |`).join('\n')}\n\n${bullets.map((b) => `- ${b}`).join('\n')}\n`;
const T0 = TBL([['Search', 'wip'], ['Switch', 'done']], ['Disk may fill up on long runs.', 'Tests are slow.']);
const one = (a, b) => { const d = diffSections(a, b); assert.equal(d.length, 1, JSON.stringify(d.map((x) => x.summary))); return d[0].summary; };

test('summariser: a table row added is quoted as one row ("cell | cell"), not as loose cells', () => {
  assert.equal(one(T0, TBL([['Search', 'wip'], ['Switch', 'done'], ['Export dropdown', 'PDF and Markdown, live']], ['Disk may fill up on long runs.', 'Tests are slow.'])), 'added "Export dropdown | PDF and Markdown, live"');
  assert.equal(one(T0, TBL([['Switch', 'done']], ['Disk may fill up on long runs.', 'Tests are slow.'])), 'removed "Search | wip"');
  // the same row with a new state is ONE change of that row (matched by its first cell)
  assert.equal(one(T0, TBL([['Search', 'done, with keyboard'], ['Switch', 'done']], ['Disk may fill up on long runs.', 'Tests are slow.'])), '"Search | wip" → "Search | done, with keyboard"');
});

test('summariser: a bullet edited is old words → new words; an edited bullet and an edited row together add the counts', () => {
  assert.equal(one(T0, T0.replace('on long runs.', 'on short runs too.')), '"Disk may fill up on long runs." → "Disk may fill up on short runs too."');
  assert.equal(one(T0, TBL([['Search', 'done'], ['Switch', 'done']], ['Disk may fill up on short runs too.', 'Tests are slow.'])),
    '"Search | wip" → "Search | done"; "Disk may fill up on long runs." → "Disk may fill up on short runs too." (2 lines added, 2 removed)');
});

test('summariser: many changes are 3 items, "+N more" and the counts; never the counts alone when there are words', () => {
  const s = one(T0, TBL([['Search', 'done'], ['Export', 'live'], ['Phone', 'new']], ['Memory is tight.', 'New bullet two', 'New bullet three']));
  assert.equal(s, '"Search | wip" → "Search | done"; added "Export | live"; added "Phone | new"; +6 more (6 lines added, 4 removed)');
  // the old 4-and-4 case from the user's screenshot: words first, counts last
  const old4 = ['Alpha gate is red', 'Beta lane waits', 'Gamma is queued', 'Delta has no owner'], new4 = ['Export ships Monday', 'Phone QR is live', 'Hub restarts itself', 'Nine tests were added'];
  const s4 = summarize(['same', ...old4], ['same', ...new4]);
  assert.match(s4, /^added "Export ships Monday"; added "Phone QR is live"; added "Hub restarts itself"; \+5 more \(4 lines added, 4 removed\)$/);
  // end to end: no note of a wordy diff is only a line count
  const d = tmp();
  applyUpdateNotes(d, A, B.replace('- Disk may fill up.\n- Tests are slow.\n- Memory is tight.', '- Disk is fine now.\n- Suite takes 4 minutes.\n- Memory is tight.\n- Ports are picked free.'), { who: WHO, now: AT });
  const texts = load(path.join(d, 'comments.json')).threads.flatMap((t) => t.messages.map((m) => m.text));
  assert.ok(texts.length >= 3);
  for (const t of texts) assert.doesNotMatch(t, /^(Changed|Added this section): \d+ lines? (added|removed)/, t);
  assert.ok(texts.some((t) => /^Changed: added "Disk is fine now\."/.test(t) && /\(\d lines added, \d removed\) \(14:32\)$/.test(t)), texts.join(' || '));
});

test('old notes are never re-worded: a note written under the old rule stays as it is, and the same change adds nothing', () => {
  const d = tmp(), file = path.join(d, 'comments.json');
  const it = diffSections(A, B).find((x) => x.id === 'risks');
  applyToFile(file, { op: 'note', tid: 'old1', mid: 'om1', anchor: it.anchor, text: 'Changed: 4 lines added, 4 lines removed (22:39)', note: { type: 'changed', sec: 'risks', heading: 'Risks', key: it.key }, agent: WHO });
  const r = applyUpdateNotes(d, A, B, { who: WHO, now: AT });
  assert.equal(r.skipped, 1);
  const risks = load(file).threads.find((t) => t.id === 'old1');
  assert.equal(risks.messages[0].text, 'Changed: 4 lines added, 4 lines removed (22:39)');
  assert.equal(risks.messages.filter((m) => m.note && m.note.type === 'changed').length, 1);
});

test('--note: repeatable, matched to a changed section by heading (case-free, headings with ":" too); the rest is reported', () => {
  assert.deepEqual(noteFlags(['id', 'f.md', '--note', 'Risks: a', '--job', 'e1', '--note', 'TL;DR: b', '--note']), ['Risks: a', 'TL;DR: b']);
  const items = diffSections(A, B);
  const m = matchNotes(items, ['risks: memory risk added', 'TL;DR: new time', 'Timeline: nothing changed there', 'no colon here']);
  assert.equal(m.by.get('risks'), 'memory risk added');
  assert.equal(m.by.get('tl-dr'), 'new time');
  assert.deepEqual(m.unmatched, ['Timeline: nothing changed there', 'no colon here']);
  const colon = matchNotes([{ id: 'plan-a', heading: 'Plan: A' }, { id: 'plan', heading: 'Plan' }], ['Plan: A: reworded']);
  assert.equal(colon.by.get('plan-a'), 'reworded');
  assert.equal(matchNotes([{ id: '', heading: TOP }], ['top: new intro']).by.get(''), 'new intro');
});

test('notes: written by Claude with the session name and id, one thread per heading, kind "update"; the same update twice adds nothing', () => {
  const d = tmp(), file = path.join(d, 'comments.json');
  const r = applyUpdateNotes(d, A, B, { who: WHO, now: AT, notes: ['Risks: memory risk added after the load test'] });
  assert.deepEqual([r.added, r.changed, r.removed, r.skipped, r.own], [1, 2, 1, 0, 1]);
  const doc = load(file);
  assert.equal(doc.threads.length, 3); // TL;DR, Risks (changed + the removed neighbour), New findings
  assert.ok(doc.threads.every((t) => isNote(t) && t.status === 'open'));
  const by = Object.fromEntries(doc.threads.map((t) => [t.anchor.headingId, t]));
  assert.deepEqual(by['tl-dr'].messages.map((m) => m.text), ['Changed: "Updated 10:00. All good." → "Updated 10:30. All good." (14:32)']);
  assert.deepEqual(by.risks.messages.map((m) => m.text), ['Changed: memory risk added after the load test · added "Memory is tight." (14:32)', "Removed section 'Old stuff' (14:32)"]);
  assert.match(by.risks.messages[1].note.removed, /This part will be removed later on/);
  assert.deepEqual(by['new-findings'].messages.map((m) => m.text), ['Added this section: "Something brand new here." (14:32)']);
  for (const t of doc.threads) for (const m of t.messages) { assert.equal(m.author, 'claude'); assert.equal(m.agent.name, 'fake-lane'); assert.equal(m.agent.sessionId, 'sid-0001'); }
  // identical update again: nothing new (same text -> nothing; same diff replayed -> skipped by key)
  assert.deepEqual(applyUpdateNotes(d, B, B, { who: WHO, now: AT }).ids, []);
  const again = applyUpdateNotes(d, A, B, { who: WHO, now: AT });
  assert.deepEqual([again.added + again.changed + again.removed, again.skipped], [0, 4]);
  assert.equal(JSON.stringify(load(file)), JSON.stringify(doc));
  // a later change of the same section: one more line in the same open thread, not a second card
  applyUpdateNotes(d, B, B.replace('Updated 10:30', 'Updated 11:00'), { who: WHO, now: new Date('2026-12-09T15:02:00Z') });
  const d2 = load(file);
  assert.equal(d2.threads.length, 3);
  assert.equal(d2.threads.find((t) => t.anchor.headingId === 'tl-dr').messages.length, 2);
  // the append-only log replays to the same document (team sync)
  const rp = replayLog(logPathFor(file));
  assert.equal(rp.skipped, 0);
  assert.deepEqual(rp.doc.threads.map((t) => [t.id, t.kind, t.messages.length]), d2.threads.map((t) => [t.id, t.kind, t.messages.length]));
});

test('core: resolve-notes resolves every open note and no comment; reopen-notes undoes exactly those; a note line needs a note thread', () => {
  const doc = { threads: [] };
  apply(doc, { op: 'add', anchor: { quote: 'x' }, text: 'mine', tid: 't1', mid: 'm1' });
  apply(doc, { op: 'note', anchor: { quote: 'Risks', headingId: 'risks' }, text: 'Changed: a (14:32)', note: { type: 'changed', sec: 'risks', heading: 'Risks', key: 'k1' }, agent: { name: 's', sessionId: 'i' }, tid: 'n1', mid: 'nm1' });
  apply(doc, { op: 'note', anchor: { quote: 'New', headingId: 'new' }, text: 'Added this section (14:32)', note: { type: 'added', sec: 'new', heading: 'New', key: 'k2' }, tid: 'n2', mid: 'nm2' });
  assert.throws(() => apply(doc, { op: 'note', threadId: 't1', text: 'x', note: {} }), /not an update note/);
  apply(doc, { op: 'resolve', threadId: 'n2' }); // resolved by hand before: "Undo" must not reopen it
  apply(doc, { op: 'reopen', threadId: 'n2' });
  apply(doc, { op: 'resolve-notes' });
  assert.deepEqual(doc.threads.map((t) => t.status), ['open', 'resolved', 'resolved']);
  apply(doc, { op: 'reopen-notes', ids: ['n1', 't1'] });
  assert.deepEqual(doc.threads.map((t) => t.status), ['open', 'open', 'resolved']);
});

test('core: resolve-many resolves exactly the given open threads (notes and comments); reopen-many undoes exactly those', () => {
  const doc = { threads: [] };
  apply(doc, { op: 'add', anchor: { quote: 'x' }, text: 'a', tid: 't1', mid: 'm1' });
  apply(doc, { op: 'add', anchor: { quote: 'y' }, text: 'b', tid: 't2', mid: 'm2' });
  apply(doc, { op: 'note', anchor: { quote: 'Risks', headingId: 'risks' }, text: 'Changed: a (14:32)', note: { type: 'changed', sec: 'risks', heading: 'Risks', key: 'k1' }, tid: 'n1', mid: 'nm1' });
  apply(doc, { op: 'add', anchor: { quote: 'z' }, text: 'c', tid: 't3', mid: 'm3' });
  apply(doc, { op: 'resolve', threadId: 't3' });
  assert.throws(() => apply(doc, { op: 'resolve-many', ids: [] }), /ids are required/);
  apply(doc, { op: 'resolve-many', ids: ['t1', 'n1', 't3'] });
  assert.deepEqual(doc.threads.map((t) => t.status), ['resolved', 'open', 'resolved', 'resolved']);
  apply(doc, { op: 'reopen-many', ids: ['t1', 'n1'] });
  assert.deepEqual(doc.threads.map((t) => t.status), ['open', 'open', 'open', 'resolved']);
  // a reply on a note is a normal reply
  apply(doc, { op: 'reply', threadId: 'n1', text: 'why?', author: 'you' });
  assert.equal(doc.threads[2].messages.length, 2);
});

test('notes: not in per-report counts, never sent, not "needs you" until someone replies; then like any comment', () => {
  const store = tmp(), f = path.join(store, 'a.md');
  fs.writeFileSync(f, A);
  const id = cli(store, 'add', f, '--author', 'fake-lane').match(/^added (\S+)/)[1];
  fs.writeFileSync(f, B);
  cli(store, 'update', id, f, '--agent-session', 'fake-lane');
  const cf = path.join(store, 'reports', id, 'comments.json');
  assert.equal(hubView(store).reports.find((r) => r.id === id).open, 0);
  assert.match(cli(store, 'list'), /0 open comments/);
  assert.match(compactRef(store, id), /0 open comments/);
  assert.equal(needsYou(store, { seen: [id], scope: 'all' }).items.filter((i) => i.report === id && i.kind === 'reply').length, 0);
  const n = load(cf).threads[0];
  applyToFile(cf, { op: 'reply', threadId: n.id, text: 'Why did this change?', author: 'you' });
  assert.match(compactRef(store, id), /1 open comment:/);
  assert.equal(hubView(store).reports.find((r) => r.id === id).open, 1);
  assert.match(cli(store, 'list'), /1 open comments/);
  assert.match(compactRef(store, id, [n.id]), new RegExp(`#${n.id} `));
  assert.match(execFileSync('node', [path.join(here, '..', 'comments.mjs'), 'list', cf], { encoding: 'utf8' }), /UPDATE NOTE \(the user replied: answer it\)/);
});

test('update output + counts: an unreplied note is not counted per report and not sent; the same update twice adds nothing', () => {
  const store = tmp(), f = path.join(store, 'a.md');
  fs.writeFileSync(f, A);
  const id = cli(store, 'add', f, '--author', 'fake-lane').match(/^added (\S+)/)[1];
  fs.writeFileSync(f, B);
  const out = cli(store, 'update', id, f, '--agent-session', 'fake-lane', '--note', 'Risks: memory risk added', '--note', 'Nope: x');
  assert.match(out, /update notes: 1 added, 2 changed, 1 removed \(1 in your words\)/);
  assert.match(out, /--note ignored .*"Nope: x"/);
  assert.match(out, /3 sections got a plain diff summary/);
  const cf = path.join(store, 'reports', id, 'comments.json');
  assert.equal(load(cf).threads.length, 3);
  const ny = needsYou(store, { seen: [id], scope: 'all' });
  assert.equal(ny.items.filter((i) => i.kind === 'reply' || i.kind === 'mention').length, 0);
  assert.match(compactRef(store, id), /0 open comments/);
  assert.equal(hubView(store).reports.find((r) => r.id === id).open, 0);
  assert.match(cli(store, 'list'), /0 open comments/);
  applyToFile(cf, { op: 'add', anchor: { quote: 'Ship on Friday' }, text: 'Which Friday?' });
  assert.equal(hubView(store).reports.find((r) => r.id === id).open, 1);
  assert.match(compactRef(store, id), /1 open comment:/);
  // the same file again: nothing new
  const before = fs.readFileSync(cf, 'utf8');
  assert.doesNotMatch(cli(store, 'update', id, f), /update notes/);
  assert.equal(fs.readFileSync(cf, 'utf8'), before);
});

test('in-place edit of report.md: compared with the text kept at the last add / update; an edit job with the version saved when it was made', async () => {
  const store = tmp(), f = path.join(store, 'a.md');
  fs.writeFileSync(f, A);
  const id = cli(store, 'add', f, '--author', 'fake-lane').match(/^added (\S+)/)[1];
  const d = path.join(store, 'reports', id), md = path.join(d, 'report.md'), cf = path.join(d, 'comments.json');
  assert.equal(readBase(d), fs.readFileSync(md, 'utf8'));
  fs.writeFileSync(md, fs.readFileSync(md, 'utf8').replace('Ship on Friday.', 'Ship on Monday.'));
  assert.match(cli(store, 'update', id, '--agent-session', 'fake-lane'), /update notes: 1 changed/);
  assert.equal(readBase(d), fs.readFileSync(md, 'utf8'));
  assert.doesNotMatch(cli(store, 'update', id), /update notes/);
  assert.deepEqual(load(cf).threads.map((t) => t.messages.map((m) => m.text.replace(/\(\d\d:\d\d\)$/, '(T)'))), [['Changed: "Ship on Friday." → "Ship on Monday." (T)']]);
  // edit job: old = the version saved at job creation, even when the base is missing
  const ej = await import('../edit-jobs.mjs');
  const j = ej.createJob(d, { instruction: 'add a risk', quote: 'Disk may fill up.', agent: 'fake-lane' });
  fs.rmSync(path.join(d, 'update-base.md'));
  fs.writeFileSync(md, fs.readFileSync(md, 'utf8').replace('- Tests are slow.', '- Tests are slow.\n- Memory is tight.'));
  const out = cli(store, 'update', id, '--job', j.id, '--agent-session', 'fake-lane', '--note', 'Risks: added the memory risk you asked for');
  assert.match(out, /done \(version 2\)/);
  assert.match(out, /update notes: 1 changed \(1 in your words\)/);
  const risks = load(cf).threads.find((t) => t.anchor.headingId === 'risks');
  assert.match(risks.messages[0].text, /^Changed: added the memory risk you asked for · added "Memory is tight\." \(\d\d:\d\d\)$/);
  assert.equal(risks.messages[0].agent.name, 'fake-lane');
  // the job message tells the agent to pass --note
  assert.match(ej.jobMessage(j, { reportId: id, title: 'T', mdPath: md, hubCli: '/k/hub.mjs' }), /update \S+ --job \S+ --note "<heading/);
});

test('a note whose heading is later removed is resolved, never a "lost its place" card; a comment there is still detached', () => {
  const d = tmp(), file = path.join(d, 'comments.json');
  applyUpdateNotes(d, A, B, { who: WHO, now: AT });
  applyToFile(file, { op: 'add', anchor: { quote: 'Something brand new here.', headingId: 'new-findings' }, text: 'What is new?' });
  const gone = B.replace('## New findings\n\nSomething brand new here.\n\n', '');
  const ra = reanchorFile(file, gone);
  const doc = load(file), note = doc.threads.find((t) => isNote(t) && t.anchor.headingId === 'new-findings'), mine = doc.threads.find((t) => !isNote(t));
  assert.equal(note.status, 'resolved');
  assert.ok(!note.detached);
  assert.ok(mine.detached);
  assert.deepEqual(ra.detached.map((x) => x.id), [mine.id]);
});

test('sections: cut at every heading, text above the first heading is its own part, frontmatter left out', () => {
  const s = sectionsOf('---\ntitle: x\n---\n# T\n\nAbove.\n\n## One\n\nA.\n\n### Deep\n\nB.\n');
  assert.deepEqual(s.list.map((x) => [x.id, x.heading, x.lines]), [['', TOP, ['Above.']], ['one', 'One', ['A.']], ['deep', 'Deep', ['B.']]]);
});

test('page: Updates chip, note cards, Resolve all updates, anchor colours by author with the C marker and the session on hover', () => {
  const REP = reportTemplate();
  // no Updates chip (authorfilter): notes are Claude's, the Claude avatar of the author filter shows them
  assert.match(REP, /data-f="all"[^<]*All <b>0<\/b><\/button><\/span>/);
  assert.doesNotMatch(REP, /data-f="updates"/);
  assert.match(REP, /function isNote\(t\)\{return t\.kind==='update'\}/);
  // a note is a real comment: every filter, unread like any thread, the same card (only an "Update" tag + purple)
  assert.match(REP, /function inFilter\(t\)\{return byAuthor\(t\)&&\(cf==='all'\?true/);
  assert.match(REP, /function isUnread\(t\)\{var m=rd\(\);return t\.status==='open'&&agentN\(t\)>/);
  assert.doesNotMatch(REP, /noteCard|resolve-notes/);
  assert.match(REP, /var c=AU\.stamp\(el\('div','th'\+\(isNote\(t\)\?' upd':''\)\+\(isUnread\(t\)/);
  assert.match(REP, /el\('span','utag','Update'\)/);
  // Resolve all for the current filter: a text button in the stepper row, the SHARED inline confirm, one op, one Undo
  assert.match(REP, /resolveBar\(cf!=='resolved'\?vis\.filter\(function\(t\)\{return t\.status==='open'\}\):\[\]\)/);
  assert.match(REP, /el\('button','btn link cab rball','Resolve all'\)/);
  assert.match(REP, /InlineUI\.confirm\(row,\{text:'Resolve '\+n\+' '\+noun\+'\?',ok:'Resolve'\}\)/);
  assert.match(REP, /api\(\{op:'resolve-many',ids:ids\}\)[\s\S]{0,120}InlineUI\.toast\(n\+' resolved',\{undo:function\(\)\{api\(\{op:'reopen-many',ids:ids\}\)/);
  assert.doesNotMatch(REP, /id='updbar'|#updbar/);
  assert.match(REP, /'Show removed text'/);
  // authors: anchors are coloured by who wrote them, from the one registry (report/authors.js + authors.css); the
  // full guard is authors.test.mjs. Here: the note's hover text, and that the old ad-hoc classes are gone.
  assert.match(REP, /if\(f\.author==='claude'\)return \{ak:ak,title:AU\.label\(f\)\+\(ses\?' · '\+ses:''\)\+\(isNote\(t\)\?' · update note':''\)\}/);
  assert.match(REP, /mark\.cm\[data-kind\]:not\(\.res\)\{background:var\(--kbg\);border-bottom-color:var\(--k\)\}/);
  // an agent's anchor marker is its mark (Claude: the orange spark glyph, no letter); the avatar uses the same mark
  assert.match(REP, /mark\.cm\[data-ak\]:not\(\.cm-blk\)::after\{content:'';[^}]*var\(--akmark\)/);
  assert.match(REP, /\.av\.glyph\[data-kind\]\{background:var\(--kbg\) var\(--kmark\)/);
  assert.doesNotMatch(REP, /hc-claude|by-o|var MATE=|--spark|var\(--claude/);
  assert.doesNotMatch(REP, /el\('span','av claude','C'\)/);
});
