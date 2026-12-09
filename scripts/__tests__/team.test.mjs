// Team sync: two clones (A, B) of a local bare repo. No network, no GitHub.
import test from 'node:test';
import assert from 'node:assert/strict';
import './tmp-clean.mjs'; // removes this file's temp dirs on exit
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-team-'));
// isolate from the user's git config (signing, hooks, default branch)
fs.writeFileSync(path.join(tmp, 'gitconfig'), '[init]\n\tdefaultBranch = main\n');
process.env.GIT_CONFIG_GLOBAL = path.join(tmp, 'gitconfig');
process.env.GIT_CONFIG_NOSYSTEM = '1';
process.env.REPORT_TEAM_SYNC = 'off';
process.env.REPORT_TEAM_AGENTS = 'off'; // never list the real `claude agents` from tests
process.env.REPORT_MACHINE_ID = 'test-machine'; // never create ~/.config/report-hub/machine.json from tests
process.env.REPORT_TEAM_GH = 'off';

const { init, join, sync, status, rebuild } = await import('../team.mjs');
const { addReport } = await import('../hub.mjs');
const { hubOp, loadHub, paths } = await import('../hub-store.mjs');
const { applyToFile: comment, load: loadComments } = await import('../comments-store.mjs');
const { applyToFile: highlight, load: loadHighlights } = await import('../highlights-store.mjs');
const { checkToFile, loadChecklist } = await import('../checklist-store.mjs');
const { readOp } = await import('../needs-you.mjs');

const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
let n = 0;
async function pair() {
  const root = path.join(tmp, `case${++n}`);
  const bare = path.join(root, 'remote.git');
  fs.mkdirSync(bare, { recursive: true });
  git(bare, 'init', '-q', '--bare', '-b', 'main');
  const A = path.join(root, 'A');
  fs.mkdirSync(A);
  git(A, 'init', '-q', '-b', 'main');
  git(A, 'config', 'user.name', 'Alice Ng'); git(A, 'config', 'user.email', 'alice@example.com');
  const md = path.join(root, 'r.md');
  fs.writeFileSync(md, '# Plan\n\nIntro line.\n\n## Risks\n\nSome risk here.\n');
  const id = addReport(A, md, { title: 'Plan', author: 'lane-a' });
  const r = init(A, bare);
  assert.equal(r.error, null);
  const B = path.join(root, 'B');
  const j = await join(bare, { dir: B, configure: false });
  assert.equal(j.dir, B);
  git(B, 'config', 'user.name', 'Bob Tran'); git(B, 'config', 'user.email', 'bob@example.com');
  return { A, B, bare, id, root };
}
const cf = (dir, id, f = 'comments.json') => path.join(paths(dir).report(id), f);
const anchor = { headingId: 'risks', quote: 'Some risk' };
const canon = (v) => JSON.stringify(v, (k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((key) => [key, x[key]])) : x));

test('team: B joins and sees the report; JSON views are rebuilt, not cloned; report.html is committed', async () => {
  const { B, id } = await pair();
  assert.ok(loadHub(B).reports.some((r) => r.id === id));
  assert.ok(fs.existsSync(path.join(paths(B).report(id), 'report.html')));
  const tracked = git(B, 'ls-files');
  assert.doesNotMatch(tracked, /hub\.json|comments\.json/);
  assert.match(tracked, /report\.html/, 'committed for the private Pages shell');
  const md = path.join(paths(B).report(id), 'report.md');
  fs.utimesSync(md, new Date(Date.now() + 60000), new Date(Date.now() + 60000)); // force a re-render on B
  assert.deepEqual((await rebuild(B)).rendered, [id]);
  assert.equal(git(B, 'status', '--porcelain'), '', 'a re-render on another machine is byte-identical (no churn)');
  assert.match(tracked, /hub\.log\.jsonl/);
  assert.match(fs.readFileSync(path.join(B, '.gitattributes'), 'utf8'), /\*\.log\.jsonl merge=union/);
});

test('team: A comments + syncs, B syncs and sees it with A\'s author', async () => {
  const { A, B, id } = await pair();
  comment(cf(A, id), { op: 'add', anchor, text: 'Is this real?', author: 'you' });
  const sa = await sync(A);
  assert.equal(sa.error, null);
  const sb = await sync(B);
  assert.equal(sb.error, null);
  const t = loadComments(cf(B, id)).threads;
  assert.equal(t.length, 1);
  assert.equal(t[0].messages[0].text, 'Is this real?');
  assert.deepEqual(t[0].messages[0].by, { name: 'Alice Ng', email: 'alice@example.com' });
  assert.equal(status(B).me.initials, 'BT');
});

test('team: concurrent comments on the same report both survive (union merge + rebuild), docs identical', async () => {
  const { A, B, id } = await pair();
  comment(cf(A, id), { op: 'add', anchor, text: 'from A', author: 'you' });
  comment(cf(B, id), { op: 'add', anchor, text: 'from B', author: 'you' });
  await sync(A);
  const sb = await sync(B); // B rebases onto A: both appended to comments.log.jsonl
  assert.equal(sb.error, null);
  await sync(A);
  // reply on A's thread from B after seeing it
  const ta = loadComments(cf(B, id)).threads.find((x) => x.messages[0].text === 'from A');
  comment(cf(B, id), { op: 'reply', threadId: ta.id, text: 'B replies', author: 'you' });
  comment(cf(A, id), { op: 'add', anchor, text: 'A again', author: 'you' });
  await sync(B); await sync(A); await sync(B);
  const a = loadComments(cf(A, id)), b = loadComments(cf(B, id));
  assert.deepEqual(a.threads.map((t) => t.messages[0].text).sort(), ['A again', 'from A', 'from B']);
  assert.equal(canon(a), canon(b));
  assert.equal(a.threads.find((t) => t.id === ta.id).messages[1].by.name, 'Bob Tran');
  assert.ok(!fs.readFileSync(cf(A, id, 'comments.log.jsonl'), 'utf8').includes('<<<<<<<'));
});

test('team: decisions, checklist and highlights merge the same way', async () => {
  const { A, B, id } = await pair();
  checkToFile(cf(A, id, 'decisions.json'), { op: 'decide', id: 'd1', choice: 'a', action: 'approve' });
  checkToFile(cf(B, id, 'decisions.json'), { op: 'decide', id: 'd2', choice: 'b', action: 'pick' });
  checkToFile(cf(B, id, 'checklist.json'), { op: 'check', list: 'l', item: 'x', done: true });
  const ha = highlight(cf(A, id, 'highlights.json'), { op: 'add', anchor, color: 'yellow' });
  highlight(cf(B, id, 'highlights.json'), { op: 'add', anchor: { quote: 'Intro line' }, color: 'blue' });
  highlight(cf(A, id, 'highlights.json'), { op: 'note', id: ha.id, text: 'why?', author: 'you' });
  await sync(A); await sync(B); await sync(A);
  for (const f of ['decisions.json', 'checklist.json', 'highlights.json', 'comments.json']) {
    assert.equal(canon(JSON.parse(fs.readFileSync(cf(A, id, f), 'utf8'))), canon(JSON.parse(fs.readFileSync(cf(B, id, f), 'utf8'))), f);
  }
  const d = loadChecklist(cf(A, id, 'decisions.json')).decisions;
  assert.deepEqual(Object.keys(d).sort(), ['d1', 'd2']);
  assert.equal(d.d2.by.name, 'Bob Tran');
  const hs = loadHighlights(cf(B, id, 'highlights.json')).highlights;
  assert.equal(hs.length, 2);
  const noted = hs.find((h) => h.id === ha.id);
  assert.ok(noted.threadId && loadComments(cf(B, id)).threads.some((t) => t.id === noted.threadId), 'note thread synced and linked');
});

test('team: a teammate\'s own agent-session pick (my-agent) stays on their clone; the report default is shared', async () => {
  const { A, B, id } = await pair();
  hubOp({ op: 'owner', id, owner: 'alice-agent' }, A);
  hubOp({ op: 'my-agent', id, name: 'bob-side-session' }, B);
  await sync(B); await sync(A); await sync(B);
  assert.doesNotMatch(git(A, 'log', '-p', '--all'), /"op":"my-agent"/, 'a pick is never committed');
  const ra = loadHub(A).reports.find((r) => r.id === id), rb = loadHub(B).reports.find((r) => r.id === id);
  assert.equal(ra.owner, 'alice-agent'); assert.equal(rb.owner, 'alice-agent', 'the default is shared');
  assert.ok(!ra.myAgent, 'Bob\'s pick does not reach Alice');
  assert.equal(rb.myAgent.name, 'bob-side-session');
  await rebuild(B);
  assert.equal(loadHub(B).reports.find((r) => r.id === id).myAgent.name, 'bob-side-session', 'kept through a rebuild');
});

test('team: hub ops sync; personal state (pins, opened, handled, reads, inbox) never committed', async () => {
  const { A, B, id } = await pair();
  hubOp({ op: 'rename', id, title: 'Plan v2' }, A);
  hubOp({ op: 'folder-add', name: 'Q4' }, A);
  hubOp({ op: 'pin', id }, A);
  hubOp({ op: 'opened', id }, A);
  hubOp({ op: 'handled', id, key: 'abc123' }, A);
  comment(cf(A, id), { op: 'add', anchor, text: 'x', author: 'claude' });
  readOp(A, id, { op: 'read', threadId: loadComments(cf(A, id)).threads[0].id });
  fs.mkdirSync(path.join(A, 'inbox'), { recursive: true });
  fs.writeFileSync(path.join(A, 'inbox', 'lane-a.jsonl'), '{}\n');
  await sync(A); await sync(B);
  const tracked = git(A, 'ls-files');
  for (const f of ['hub.json', 'hub.local.log.jsonl', 'reads.json', 'reads.log.jsonl', 'inbox/', 'comments.json', '.lock']) assert.ok(!tracked.includes(f), `${f} must not be committed`);
  assert.doesNotMatch(git(A, 'log', '-p', '--all'), /"op":"(pin|opened|handled)"/);
  const hb = loadHub(B), rb = hb.reports.find((r) => r.id === id);
  assert.equal(rb.title, 'Plan v2');
  const qa = loadHub(A).folders.find((f) => f.name === 'Q4'), qb = hb.folders.find((f) => f.name === 'Q4');
  assert.equal(qb.id, qa.id, 'folder ids replay identically');
  assert.ok(!rb.pinned && !rb.opened && !rb.handled, 'B does not get A\'s personal state');
  // A keeps its own personal state through a rebuild
  await rebuild(A);
  const ra = loadHub(A).reports.find((r) => r.id === id);
  assert.ok(ra.pinned && ra.opened && ra.handled.abc123);
});

test('team: offline sync fails quietly (status error, no throw), keeps local commits', async () => {
  const { A, id } = await pair();
  git(A, 'remote', 'set-url', 'origin', path.join(tmp, 'nowhere.git'));
  comment(cf(A, id), { op: 'add', anchor, text: 'offline', author: 'you' });
  const s = await sync(A);
  assert.equal(s.enabled, true);
  assert.ok(s.error, 'error reported');
  assert.equal(s.error, "Can't reach the team repo right now (offline?). Your changes are saved here and will sync by themselves when the connection is back.", 'plain words, not a git dump');
  assert.doesNotMatch(s.error, /fatal|git/i);
  assert.ok(s.errorDetail, 'the raw git text is kept for debugging');
  const { syncHelp } = await import('../team.mjs');
  assert.match(syncHelp('fatal: Authentication failed for https://github.com/acme/r.git', 'acme/r'), /^GitHub refused access to acme\/r\. Run "gh auth login"/);
  assert.match(syncHelp('could not finish the rebase'), /Nothing was lost/);
  assert.match(syncHelp('weird thing'), /Your changes are saved here/);
  assert.match(git(A, 'log', '-1', '--format=%s'), /^hub: sync/);
  assert.equal(loadComments(cf(A, id)).threads.length, 1);
});

test('team: report.md edited on both clones -> last writer wins, older kept in history, notice listed', async () => {
  const { A, B, id } = await pair();
  try { // fixed commit dates are process-wide: always cleared, even when an assert fails
  const md = (d) => path.join(paths(d).report(id), 'report.md');
  // A edits first (older commit), B edits later and syncs first; A syncs after -> B (newer) wins
  fs.writeFileSync(md(A), '# Plan\n\nA version.\n');
  process.env.GIT_COMMITTER_DATE = process.env.GIT_AUTHOR_DATE = '2026-01-01T10:00:00Z';
  git(A, 'remote', 'set-url', 'origin', path.join(tmp, 'nowhere.git')); // A is offline: commits locally only
  await sync(A);
  fs.writeFileSync(md(B), '# Plan\n\nB version.\n');
  process.env.GIT_COMMITTER_DATE = process.env.GIT_AUTHOR_DATE = '2026-01-01T11:00:00Z';
  const sb = await sync(B);
  delete process.env.GIT_COMMITTER_DATE; delete process.env.GIT_AUTHOR_DATE;
  assert.equal(sb.error, null);
  git(A, 'remote', 'set-url', 'origin', path.join(path.dirname(A), 'remote.git'));
  const mine = git(A, 'rev-parse', 'HEAD');
  const sa = await sync(A);
  assert.equal(sa.error, null);
  assert.equal(fs.readFileSync(md(A), 'utf8'), '# Plan\n\nB version.\n');
  assert.equal(sa.replaced.length, 1);
  assert.deepEqual([sa.replaced[0].file, sa.replaced[0].report, sa.replaced[0].kept], [`reports/${id}/report.md`, id, 'theirs']);
  assert.ok(git(A, 'for-each-ref', '--format=%(objectname)', 'refs/hub-replaced').includes(mine), 'A version kept in git');
  assert.ok(status(A).notices.some((x) => x.file.endsWith('report.md')));
  assert.match(fs.readFileSync(path.join(paths(A).report(id), 'report.html'), 'utf8'), /B version/);

  // now A edits (newer) and B's older edit loses on B's side: A wins on both
  fs.writeFileSync(md(B), '# Plan\n\nB2.\n');
  process.env.GIT_COMMITTER_DATE = process.env.GIT_AUTHOR_DATE = '2026-01-02T10:00:00Z';
  git(B, 'add', '-A'); git(B, 'commit', '-q', '-m', 'b2');
  fs.writeFileSync(md(A), '# Plan\n\nA2.\n');
  process.env.GIT_COMMITTER_DATE = process.env.GIT_AUTHOR_DATE = '2026-01-02T12:00:00Z';
  await sync(A);
  delete process.env.GIT_COMMITTER_DATE; delete process.env.GIT_AUTHOR_DATE;
  const s2 = await sync(B);
  assert.equal(fs.readFileSync(md(B), 'utf8'), '# Plan\n\nA2.\n');
  assert.equal(s2.replaced[0].kept, 'theirs');
  assert.match(fs.readFileSync(path.join(paths(B).report(id), 'report.html'), 'utf8'), /A2\./, 'B re-renders the winning report.md');
  } finally { delete process.env.GIT_COMMITTER_DATE; delete process.env.GIT_AUTHOR_DATE; }
});

test('team: init on an old store seeds a base so a rebuild keeps everything', async () => {
  const root = path.join(tmp, 'old');
  const A = path.join(root, 'A');
  fs.mkdirSync(path.join(A, 'reports', 'old-1'), { recursive: true });
  // hub.json and comments.json with no matching logs (pre-log store)
  fs.writeFileSync(path.join(A, 'hub.json'), JSON.stringify({ folders: [{ id: 'f1', name: 'Old' }], reports: [{ id: 'old-1', title: 'Old', folder: 'f1', pinned: true }], top: [] }));
  fs.writeFileSync(path.join(A, 'reports', 'old-1', 'report.md'), '# Old\n\nbody\n');
  fs.writeFileSync(path.join(A, 'reports', 'old-1', 'comments.json'), JSON.stringify({ threads: [{ id: 't1', anchor: { quote: 'body' }, status: 'open', messages: [{ id: 'm1', author: 'you', text: 'old c', at: '2025-01-01T00:00:00Z' }] }] }));
  const bare = path.join(root, 'r.git');
  fs.mkdirSync(bare, { recursive: true });
  git(bare, 'init', '-q', '--bare', '-b', 'main');
  git(root, 'init', '-q', '-b', 'main', A);
  git(A, 'config', 'user.name', 'Old Timer');
  const r = init(A, bare);
  assert.ok(r.seeded.includes('hub.log.jsonl') && r.seeded.includes('reports/old-1/comments.log.jsonl'));
  await rebuild(A);
  const h = loadHub(A);
  assert.equal(h.reports[0].title, 'Old');
  assert.equal(h.reports[0].pinned, true, 'personal pin moved to the local log');
  assert.equal(loadComments(path.join(A, 'reports', 'old-1', 'comments.json')).threads[0].messages[0].text, 'old c');
  const B = path.join(root, 'B');
  await join(bare, { dir: B, configure: false });
  assert.equal(loadComments(path.join(B, 'reports', 'old-1', 'comments.json')).threads.length, 1);
  assert.ok(!loadHub(B).reports[0].pinned);
});

test('team: two syncs at once (double click, focus + timer) share one run; nothing is committed twice', async () => {
  const { A, id } = await pair();
  comment(cf(A, id), { op: 'add', anchor, text: 'once', author: 'you' });
  const before = Number(git(A, 'rev-list', '--count', 'HEAD'));
  const [s1, s2] = await Promise.all([sync(A), sync(A)]);
  assert.equal(s1.error, null);
  assert.deepEqual(s1, s2, 'the second call got the same run');
  assert.equal(Number(git(A, 'rev-list', '--count', 'HEAD')) - before, 1, 'one commit');
  assert.equal(loadComments(cf(A, id)).threads.length, 1);
});

// A sync killed part-way (laptop closed, hub restarted) leaves one of these behind. The next sync must recover
// with nothing lost: (1) committed but never pushed, (2) a rebase stopped half-way, (3) a stale .git/index.lock.
test('team: a sync killed mid-push / mid-rebase / with a stale index.lock -> the next sync recovers, nothing lost', async () => {
  const texts = (d, id) => loadComments(cf(d, id)).threads.map((t) => t.messages[0].text).sort();
  // (1) killed after the commit, before the push
  {
    const { A, B, id } = await pair();
    comment(cf(A, id), { op: 'add', anchor, text: 'committed, not pushed', author: 'you' });
    git(A, 'add', '-A'); git(A, 'commit', '-q', '-m', 'hub: sync (killed before push)');
    const s = await sync(A);
    assert.equal(s.error, null);
    assert.equal(git(A, 'rev-parse', 'HEAD'), git(A, 'rev-parse', 'origin/main'), 'pushed on the next sync');
    await sync(B);
    assert.deepEqual(texts(B, id), ['committed, not pushed']);
  }
  // (2) killed while rebasing onto a teammate's work (stopped on a conflict, rebase-merge left in .git)
  {
    const { A, B, id } = await pair();
    const md = (d) => path.join(paths(d).report(id), 'report.md');
    comment(cf(B, id), { op: 'add', anchor, text: 'from B', author: 'you' });
    fs.writeFileSync(md(B), '# Plan\n\nB edit.\n');
    await sync(B);
    comment(cf(A, id), { op: 'add', anchor, text: 'from A', author: 'you' });
    fs.writeFileSync(md(A), '# Plan\n\nA edit.\n');
    git(A, 'add', '-A'); git(A, 'commit', '-q', '-m', 'hub: sync A');
    const mine = git(A, 'rev-parse', 'HEAD');
    git(A, 'fetch', '-q', 'origin');
    try { git(A, 'rebase', '-q', 'origin/main'); } catch {} // stops on report.md (edited on both sides)
    assert.ok(fs.existsSync(path.join(A, '.git', 'rebase-merge')) || fs.existsSync(path.join(A, '.git', 'rebase-apply')), 'left mid-rebase');
    const s = await sync(A);
    assert.equal(s.error, null, s.errorDetail || '');
    assert.ok(!fs.existsSync(path.join(A, '.git', 'rebase-merge')) && !fs.existsSync(path.join(A, '.git', 'rebase-apply')), 'rebase finished');
    await sync(B);
    assert.deepEqual(texts(A, id), ['from A', 'from B']);
    assert.deepEqual(texts(B, id), ['from A', 'from B']);
    assert.ok(!fs.readFileSync(cf(A, id, 'comments.log.jsonl'), 'utf8').includes('<<<<<<<'));
    assert.equal(fs.readFileSync(md(A), 'utf8'), fs.readFileSync(md(B), 'utf8'), 'both clones agree on report.md');
    assert.doesNotMatch(fs.readFileSync(md(A), 'utf8'), /<<<<<<<|>>>>>>>/);
    // the losing edit is still in git (history or refs/hub-replaced), never lost
    const kept = git(A, 'log', '--all', '-p', '--', `reports/${id}/report.md`) + git(A, 'for-each-ref', '--format=%(objectname)', 'refs/hub-replaced');
    assert.ok(/A edit\./.test(kept) || kept.includes(mine), 'A edit kept in git');
    assert.match(kept, /B edit\./);
  }
  // (3) killed while git held the index lock: a stale .git/index.lock (older than a minute) is cleared
  {
    const { A, B, id } = await pair();
    comment(cf(A, id), { op: 'add', anchor, text: 'after a crash', author: 'you' });
    const lock = path.join(A, '.git', 'index.lock');
    fs.writeFileSync(lock, '');
    const old = new Date(Date.now() - 5 * 60000); fs.utimesSync(lock, old, old);
    const s = await sync(A);
    assert.equal(s.error, null, s.errorDetail || '');
    assert.ok(!fs.existsSync(lock));
    await sync(B);
    assert.deepEqual(texts(B, id), ['after a crash']);
  }
});

test('team: a fresh index.lock (another git running right now) is left alone; sync reports it in plain words', async () => {
  const { A, id } = await pair();
  comment(cf(A, id), { op: 'add', anchor, text: 'x', author: 'you' });
  const lock = path.join(A, '.git', 'index.lock');
  fs.writeFileSync(lock, '');
  try {
    const s = await sync(A);
    assert.ok(s.error, 'not synced while another git holds the lock');
    assert.doesNotMatch(s.error, /fatal|index\.lock/);
    assert.ok(fs.existsSync(lock), 'a live lock is never removed');
  } finally { fs.rmSync(lock, { force: true }); }
  assert.equal((await sync(A)).error, null, 'syncs once the other git is done');
});

test('team: auto-sync timer: syncs at start, after a change (debounced) and every 30 s (fake timers)', async (t) => {
  const { A, B, id } = await pair();
  const { startAutoSync } = await import('../team.mjs');
  const prev = process.env.REPORT_TEAM_SYNC; delete process.env.REPORT_TEAM_SYNC;
  t.mock.timers.enable({ apis: ['setInterval', 'Date'], now: Date.now() });
  const runs = [];
  let wake = null;
  const next = () => new Promise((r) => { wake = r; });
  const auto = startAutoSync(A, { every: 30000, debounce: 5000, poll: 2000, onSync: (s) => { runs.push(s); if (wake) { const w = wake; wake = null; w(); } } });
  try {
    assert.equal(auto.enabled, true);
    await next(); // the start-up sync (real git, real promises)
    assert.equal(runs.length, 1);
    // a change: the poll sees it dirty, waits the 5 s debounce, then syncs
    comment(cf(A, id), { op: 'add', anchor, text: 'timer', author: 'you' });
    const changed = next();
    for (let i = 0; i < 4 && runs.length < 2; i++) { t.mock.timers.tick(2000); await new Promise((r) => setImmediate(r)); await new Promise((r) => setTimeout(r, 150)); }
    await changed;
    assert.equal(runs.length, 2, 'one sync for the change');
    assert.equal(git(A, 'rev-parse', 'HEAD'), git(A, 'rev-parse', 'origin/main'), 'the change was pushed');
    // nothing dirty: the 30 s interval still syncs (to pull teammates' work)
    const idle = next();
    for (let i = 0; i < 16 && runs.length < 3; i++) { t.mock.timers.tick(2000); await new Promise((r) => setTimeout(r, 120)); }
    await idle;
    assert.equal(runs.length, 3, 'one periodic sync after 30 s');
  } finally {
    auto.stop(); t.mock.timers.reset();
    if (prev === undefined) delete process.env.REPORT_TEAM_SYNC; else process.env.REPORT_TEAM_SYNC = prev;
  }
  await sync(B);
  assert.deepEqual(loadComments(cf(B, id)).threads.map((x) => x.messages[0].text), ['timer']);
});
