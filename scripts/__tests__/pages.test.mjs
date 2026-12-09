// Pages + browser ops: static build, op-append payload, and the full phone -> hub -> agent -> phone round trip.
// GitHub is faked by fakeGitHub() over a local bare repo (ref ETags, raw contents, create-only PUT).
import test from 'node:test';
import assert from 'node:assert/strict';
import './tmp-clean.mjs'; // removes this file's temp dirs on exit
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-pages-'));
fs.writeFileSync(path.join(tmp, 'gitconfig'), '[init]\n\tdefaultBranch = main\n');
process.env.GIT_CONFIG_GLOBAL = path.join(tmp, 'gitconfig');
process.env.GIT_CONFIG_NOSYSTEM = '1';
process.env.REPORT_TEAM_SYNC = 'off';
process.env.REPORT_TEAM_AGENTS = 'off'; // never list the real `claude agents` from tests
process.env.REPORT_MACHINE_ID = 'test-machine'; // never create ~/.config/report-hub/machine.json from tests
process.env.REPORT_TEAM_GH = 'off';
const { fakeGitHub } = await import('./fake-github.mjs');

const { init, sync, status } = await import('../team.mjs');
const { buildSite, publish, setPages } = await import('../pages.mjs');
const { startShell, openReport } = await import('../shell.mjs');
const { createClient, installPage } = await import('../static-client.mjs');
const { addReport } = await import('../hub.mjs');
const { paths } = await import('../hub-store.mjs');
const { applyToFile: comment, load: loadComments } = await import('../comments-store.mjs');
const { pending } = await import('../agent-link.mjs');

const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const tryGit = (cwd, ...a) => { try { return git(cwd, ...a); } catch { return null; } };
let n = 0;
function hub() {
  const root = path.join(tmp, `c${++n}`);
  const bare = path.join(root, 'remote.git');
  fs.mkdirSync(bare, { recursive: true });
  git(bare, 'init', '-q', '--bare', '-b', 'main');
  const A = path.join(root, 'A');
  fs.mkdirSync(A);
  git(A, 'init', '-q', '-b', 'main');
  git(A, 'config', 'user.name', 'Alice Ng'); git(A, 'config', 'user.email', 'alice@example.com');
  git(A, 'config', 'hub.pagesRepo', 'acme/reports');
  const md = path.join(root, 'r.md');
  fs.writeFileSync(md, '# Quokka Plan\n\nIntro line.\n\n## Risks\n\nSome risk here. Zebra secret line.\n');
  const id = addReport(A, md, { title: 'Quokka Plan', author: 'lane-a' });
  comment(path.join(paths(A).report(id), 'comments.json'), { op: 'add', anchor: { quote: 'Intro' }, text: 'seed-secret-xyz', author: 'you' });
  assert.equal(init(A, bare).error, null);
  return { root, bare, A, id };
}

test('pages: PUBLIC mode builds the full site, works without a server (index, report pages, data, vendored libs, read-only shim)', async () => {
  const { A, id, root } = hub();
  const out = path.join(root, 'site');
  const b = await buildSite(A, out, { repo: 'acme/reports', mode: 'public' });
  assert.deepEqual(b.reports, [id]);
  const index = fs.readFileSync(path.join(out, 'index.html'), 'utf8');
  assert.match(index, new RegExp(`href="r/${id}/"`));
  assert.match(index, /name="viewport"/);
  const page = fs.readFileSync(path.join(out, 'r', id, 'index.html'), 'utf8');
  assert.match(page, /window\.__hubPage/);
  assert.match(page, /id="hub-gh-bar"/);
  assert.doesNotMatch(page, /['"]\/vendor\//, 'no absolute (server) vendor paths');
  for (const f of ['oplog-core.mjs', 'comments-core.mjs', 'static-client.mjs']) assert.ok(fs.existsSync(path.join(out, 'lib', f)), f);
  // the lib copied into the site must not import Node built-ins
  for (const f of fs.readdirSync(path.join(out, 'lib'))) assert.doesNotMatch(fs.readFileSync(path.join(out, 'lib', f), 'utf8'), /from 'node:/, f);
  const data = JSON.parse(fs.readFileSync(path.join(out, 'data', `${id}.json`), 'utf8'));
  assert.equal(data.comments.threads[0].messages[0].text, 'seed-secret-xyz');
  assert.match(page, /Zebra secret line/, 'public mode contains the content');
  // signed out: the page shim answers GET from the built data; a POST says to sign in
  const win = { localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, document: { hidden: false, getElementById: () => null, addEventListener() {} }, setTimeout: () => 0 };
  const pg = installPage({ id, repo: 'acme/reports', branch: 'main', data, win });
  assert.equal((await (await pg.handle('comments', {})).json()).threads.length, 1);
  const post = await pg.handle('comments', { method: 'POST', body: JSON.stringify({ op: 'add', anchor: { quote: 'x' }, text: 'hi' }) });
  assert.equal(post.status, 401);
  assert.equal((await post.json()).error, 'Sign in with GitHub to comment');
  // publish to gh-pages (plumbing, no checkout) and it lands on the remote
  const p = publish(A, out);
  assert.ok(p.changed);
  assert.match(git(A, 'ls-tree', '-r', '--name-only', 'origin/gh-pages'), new RegExp(`r/${id}/index.html`));
  assert.equal(git(A, 'rev-parse', '--abbrev-ref', 'HEAD'), 'main', 'working branch untouched');
  assert.equal(publish(A, out).changed, false, 'same tree: no new commit');
});

test('pages: browser op payload = one new file per op (create-only), same log line format, author = GitHub login', async () => {
  const { A, bare, root, id } = hub();
  const gh = fakeGitHub(bare, root);
  const c = createClient({ repo: 'acme/reports', token: 't0k', fetch: gh.fetch });
  const d = await c.append(id, 'comments', { op: 'add', anchor: { headingId: 'risks', quote: 'Some risk' }, text: 'from phone', author: 'you' });
  assert.equal(d.threads.length, 2);
  const put = gh.log.find((r) => r.method === 'PUT');
  assert.match(put.path, new RegExp(`^/repos/acme/reports/contents/reports/${id}/ops/\\d{4}-.+\\.json$`));
  const body = JSON.parse(put.body);
  assert.equal(body.branch, 'main');
  assert.ok(!('sha' in body), 'never an update of an existing file');
  assert.equal(put.h.authorization, 'Bearer t0k');
  const op = JSON.parse(Buffer.from(body.content, 'base64').toString('utf8'));
  assert.equal(op.kind, 'comments');
  assert.deepEqual(Object.keys(op.line).sort(), ['at', 'by', 'oid', 'op']);
  assert.deepEqual(op.line.by, { name: 'octo', email: 'octo@users.noreply.github.com', gh: 'octo' });
  assert.equal(op.line.op.op, 'add');
  assert.ok(op.line.op.tid && op.line.op.mid);
  // a bad op is refused before anything is written
  await assert.rejects(c.append(id, 'comments', { op: 'reply', threadId: 'nope', text: 'x' }), /no thread/);
  assert.equal(gh.log.filter((r) => r.method === 'PUT').length, 1);
  await assert.rejects(c.append(id, 'comments', { threads: [] }), /one op/);
  // decisions and highlights (with a note -> comment thread) use the same path
  await c.append(id, 'decisions', { op: 'decide', id: 'd1', choice: 'a', action: 'approve' });
  const hl = await c.append(id, 'highlights', { op: 'add', anchor: { quote: 'Intro line' }, color: 'green' });
  const after = await c.append(id, 'highlights', { op: 'note', id: hl.id, text: 'why?' });
  assert.ok(after.highlights.find((h) => h.id === hl.id).threadId);
});

test('pages: round trip phone @claude by a teammate -> hub sync -> NOT delivered, a mention in Alice\'s Inbox -> her agent replies -> sync -> phone poller sees it (ETag 304s)', async (t) => {
  const { A, bare, root, id } = hub();
  setPages(A, true);
  const gh = fakeGitHub(bare, root);
  const T = {};
  let clock = Date.now();
  const phone = createClient({ repo: 'acme/reports', token: 't', fetch: gh.fetch, now: () => clock });
  await phone.load(id);
  let s0 = performance.now();
  const d = await phone.append(id, 'comments', { op: 'add', anchor: { quote: 'Some risk' }, text: '@claude what is the risk?' });
  T.phoneWrite = performance.now() - s0;
  const tid = d.threads.find((x) => x.messages[0].text.startsWith('@claude')).id;
  assert.equal(phone.interval(), 3000, 'fast polling right after your own write');

  s0 = performance.now();
  const s1 = await sync(A);
  T.hubSyncIn = performance.now() - s0;
  assert.equal(s1.error, null);
  // octo cannot address Alice's agent: nothing is delivered; it is a mention of Alice (owner of the report's agent)
  assert.deepEqual(s1.routed, []);
  assert.equal(pending(A, 'lane-a').length, 0);
  assert.ok(!fs.existsSync(path.join(A, 'inbox', '.pending')));
  const { needsYou } = await import('../needs-you.mjs');
  const m = needsYou(A).items.find((i) => i.kind === 'mention');
  assert.deepEqual([m.who.login, m.via, m.target.id], ['octo', 'agent-tag', tid]);
  const th = loadComments(path.join(paths(A).report(id), 'comments.json')).threads.find((x) => x.id === tid);
  assert.equal(th.messages[0].by.gh, 'octo');
  assert.equal(git(A, 'ls-tree', '-r', '--name-only', 'origin/main', `reports/${id}/ops`), '', 'op files folded into the log');
  assert.equal((await sync(A)).routed.length, 0);
  assert.match(git(A, 'ls-tree', '-r', '--name-only', 'origin/gh-pages'), /index\.html/, 'pages pushed on a sync with changes');
  assert.equal(status(A).pages.enabled, true);

  // the agent answers (what comments.mjs reply does), the hub syncs it out
  comment(path.join(paths(A).report(id), 'comments.json'), { op: 'reply', threadId: tid, text: 'The risk is the migration.', author: 'claude' });
  s0 = performance.now();
  await sync(A);
  T.hubSyncOut = performance.now() - s0;

  // phone poll: the ref moved -> reload -> reply visible; next poll is a cheap 304
  clock += 120000;
  assert.equal(phone.interval(), 20000, 'back to 20 s once the write is old');
  s0 = performance.now();
  const got = await phone.poll(id);
  T.phonePoll = performance.now() - s0;
  const t2 = got.comments.threads.find((x) => x.id === tid);
  assert.deepEqual(t2.messages.map((m) => m.author), ['you', 'claude']);
  assert.equal(t2.messages[1].text, 'The risk is the migration.');
  assert.equal(await phone.poll(id), null);
  assert.equal(gh.log.at(-1).status, 304);
  t.diagnostic(`timing ms: ${JSON.stringify(Object.fromEntries(Object.entries(T).map(([k, v]) => [k, Math.round(v)])))}`);
});

// every file under a folder, as one string
const allText = (dir) => fs.readdirSync(dir, { recursive: true }).map((f) => path.join(dir, f)).filter((f) => fs.statSync(f).isFile()).map((f) => fs.readFileSync(f, 'utf8')).join('\n');
function fakeWin(token, ids = ['gate', 'list', 'msg', 'signin', 'signout', 'repo']) {
  const els = Object.fromEntries(ids.map((i) => [i, { id: i, hidden: false, innerHTML: '', textContent: '', className: '', on: {}, addEventListener(ev, fn) { this.on[ev] = fn; } }]));
  const store = new Map(token ? [['hub.gh.token', token]] : []);
  const written = [], blobs = [];
  // after document.write, the images the page holds (parsed from what was written), like querySelectorAll would see
  const imgs = () => [...(written.join('').matchAll(/<(?:img|video)\b[^>]*data-hub-asset="([^"]+)"[^>]*>/g))].map((m) => ({ src: '', getAttribute: (k) => (k === 'data-hub-asset' ? m[1] : null) }));
  let cached = null;
  const win = {
    els, written, blobs, reloads: 0, images: () => cached,
    localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) },
    location: { search: '', href: '', reload() { win.reloads++; } },
    document: { hidden: false, title: '', getElementById: (i) => els[i] || null, addEventListener() {}, open() {}, write: (h) => written.push(h), close() {}, querySelectorAll: () => (cached = imgs()) },
    URL: { createObjectURL: (b) => { blobs.push(b); return `blob:fake/${blobs.length}`; } },
    setTimeout: () => 0, prompt: () => null,
    // postMessage between this window and its report frame (a separate fake window with NO token)
    _on: [], addEventListener(ev, fn) { if (ev === 'message') win._on.push(fn); }, removeEventListener(ev, fn) { win._on = win._on.filter((f) => f !== fn); },
    _deliver(data, source) { for (const f of win._on) f({ data: structuredClone(data), source }); },
  };
  // the report frame: getElementById('report-frame') -> {srcdoc, contentWindow}; contentWindow.parent posts here
  let frame = null;
  const byId = win.document.getElementById;
  win.document.getElementById = (i) => {
    if (i !== 'report-frame') return byId(i);
    if (!frame) {
      const fw = fakeWin(null, []);
      const parent = { postMessage: (d) => Promise.resolve().then(() => win._deliver(d, fw)) };
      fw.postMessage = (d) => Promise.resolve().then(() => fw._deliver(d, parent));
      fw.parent = parent;
      frame = { srcdoc: '', contentWindow: fw };
    }
    return frame;
  };
  win.postMessage = (d) => Promise.resolve().then(() => win._deliver(d, null));
  return win;
}
// run the report page's frame glue inside the fake frame window, as the frame's module script would
async function runFrame(o, id) {
  const { proxyClient } = await import('../static-client.mjs');
  const { loadAssets } = await import('../shell.mjs');
  const fw = o.frame.contentWindow;
  fw.written.push(o.frame.srcdoc);
  const c = proxyClient(fw.parent, fw);
  return { fw, c, images: await loadAssets(fw, c, id) };
}

test('pages: PRIVATE mode publishes only the sign-in shell: no report text, title, id or comment anywhere in the build', async () => {
  const { A, id, root, bare } = hub();
  setPages(A, true, 'private');
  const out = path.join(root, 'site');
  const b = await buildSite(A, out, { repo: 'acme/reports' });
  assert.equal(b.mode, 'private');
  const files = fs.readdirSync(out, { recursive: true }).map(String);
  assert.ok(files.includes('index.html') && files.includes('r.html') && files.includes(path.join('lib', 'shell.mjs')));
  assert.ok(!files.some((f) => f.startsWith('data') || f.startsWith('r' + path.sep)), 'no per-report files');
  const text = allText(out);
  for (const secret of ['Zebra secret line', 'Quokka', 'quokka', id, 'seed-secret-xyz', 'lane-a', 'Some risk']) assert.ok(!text.includes(secret), `build leaks ${secret}`);
  assert.match(fs.readFileSync(path.join(out, 'index.html'), 'utf8'), /Sign in with GitHub/);
  // the full sync path publishes the same shell
  await sync(A);
  const pub = path.join(root, 'pub');
  fs.mkdirSync(pub);
  for (const f of git(bare, 'ls-tree', '-r', '--name-only', 'gh-pages').split('\n')) {
    fs.mkdirSync(path.dirname(path.join(pub, f)), { recursive: true });
    fs.writeFileSync(path.join(pub, f), execFileSync('git', ['show', `gh-pages:${f}`], { cwd: bare, maxBuffer: 1 << 28 }));
  }
  const ptext = allText(pub);
  for (const secret of ['Zebra secret line', 'Quokka', id, 'seed-secret-xyz']) assert.ok(!ptext.includes(secret), `gh-pages leaks ${secret}`);
  // a visitor with no token sees only the sign-in gate
  const w0 = fakeWin(null);
  assert.equal((await startShell({ win: w0, cfg: { repo: 'acme/reports', branch: 'main' } })).state, 'signed-out');
  assert.equal(w0.els.list.innerHTML, '');
  // a token GitHub refuses: still nothing, token forgotten
  const gh = fakeGitHub(bare, root);
  const deny = async (u, o) => (new URL(u).pathname.startsWith('/repos/') ? new Response('{"message":"Not Found"}', { status: 404 }) : gh.fetch(u, o));
  const w1 = fakeWin('bad');
  const r1 = await startShell({ win: w1, fetch: deny, cfg: { repo: 'acme/reports', branch: 'main' } });
  assert.equal(r1.state, 'no-access');
  assert.equal(w1.els.list.innerHTML, '');
  assert.equal(w1.localStorage.getItem('hub.gh.token'), null);
});

test('pages: PRIVATE mode, a token holder sees the tabs, opens a report from the repo and can comment', async () => {
  const { A, id, root, bare } = hub();
  comment(path.join(paths(A).report(id), 'comments.json'), { op: 'add', anchor: { quote: 'Some risk' }, text: '@octo please look', author: 'you' });
  await sync(A); // report.html committed on sync
  const gh = fakeGitHub(bare, root);
  const cfg = { repo: 'acme/reports', branch: 'main' };
  const w = fakeWin('t0k');
  const r = await startShell({ win: w, fetch: gh.fetch, cfg });
  assert.equal(r.state, 'signed-in');
  assert.deepEqual(r.reports, [id]);
  assert.match(w.els.list.innerHTML, new RegExp(`r\\.html\\?id=${id}`));
  assert.match(w.els.list.innerHTML, /Quokka Plan/);
  // the signed-in user's mentions: badge + list (author Alice), counted once
  assert.equal(r.mentions.length, 1);
  assert.equal(r.unseen, 1);
  assert.match(w.els.list.innerHTML, /<h2>Mentions <span class="n">1<\/span><\/h2>/);
  assert.match(w.els.list.innerHTML, /Alice Ng: @octo please look/);
  assert.equal((await startShell({ win: w, fetch: gh.fetch, cfg })).unseen, 0, 'seen after the first view');
  const rw = fakeWin('t0k');
  const o = await openReport({ win: rw, fetch: gh.fetch, cfg, id });
  assert.equal(o.state, 'shown');
  // the shell page holds only a sandboxed frame (scripts, no same origin); the report runs inside it
  assert.match(rw.written[0], /<iframe id="report-frame"[^>]*sandbox="allow-scripts[^"]*"/);
  assert.doesNotMatch(rw.written[0], /allow-same-origin/);
  assert.doesNotMatch(rw.written[0], /Zebra secret line/);
  assert.match(o.frame.srcdoc, /Zebra secret line/);
  assert.match(o.frame.srcdoc, /window\.__hubPage/);
  assert.doesNotMatch(o.frame.srcdoc, /['"]\/vendor\//);
  assert.match(o.frame.srcdoc, /'\.\/lib\/static-client\.mjs'/);
  assert.match(o.frame.srcdoc, /proxyClient\(window\.parent/);
  assert.doesNotMatch(o.frame.srcdoc, /t0k/, 'the token never reaches the report');
  // the frame (no token, no localStorage of the shell) reads and writes through the shell, for its own report only
  {
    const { fw, c } = await runFrame(o, id);
    assert.equal(fw.localStorage.getItem('hub.gh.token'), null);
    const fpg = installPage({ id, ...cfg, data: null, win: fw, client: c });
    await fpg.refresh();
    assert.equal((await (await fpg.handle('comments', {})).json()).threads[0].messages[0].text, 'seed-secret-xyz');
    const fr = await fpg.handle('comments', { method: 'POST', body: JSON.stringify({ op: 'add', anchor: { quote: 'Some risk' }, text: 'from the frame' }) });
    assert.equal(fr.status, 200);
    await assert.rejects(c.load('some-other-report'), /only reach its own report/);
    await assert.rejects(c.asset('some-other-report', 'assets/x.png'), /only reach its own report/);
    o.stop();
  }
  // the page glue (signed in, no built data) reads live from the repo and writes an op file
  const pg = installPage({ id, ...cfg, data: null, win: fakeWin('t0k'), fetch: gh.fetch });
  await pg.refresh();
  assert.equal((await (await pg.handle('comments', {})).json()).threads[0].messages[0].text, 'seed-secret-xyz');
  const res = await pg.handle('comments', { method: 'POST', body: JSON.stringify({ op: 'add', anchor: { quote: 'Some risk' }, text: 'from phone' }) });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).threads.length, 4); // seed + @octo + the frame's + this one
  assert.ok(gh.log.some((x) => x.method === 'PUT' && x.path.includes(`/reports/${id}/ops/`)));
  await sync(A);
  assert.ok(loadComments(path.join(paths(A).report(id), 'comments.json')).threads.some((t) => t.messages[0].text === 'from phone' && t.messages[0].by.gh === 'octo'));
});

test('pages: default host = a separate PUBLIC <repo>-hub shell repo; it holds no report content; team.json names the data repo', async () => {
  const { A, id, root, bare } = hub();
  const shellBare = path.join(root, 'reports-hub.git');
  fs.mkdirSync(shellBare);
  git(shellBare, 'init', '-q', '--bare', '-b', 'main');
  // what `team setup` does, with a stand-in `gh` that only records its arguments
  const ghLog = path.join(root, 'gh.log'), ghBin = path.join(root, 'gh');
  fs.writeFileSync(ghBin, `#!/bin/sh\necho "$@" >> ${JSON.stringify(ghLog)}\n`, { mode: 0o755 });
  const { enablePages } = await import('../team.mjs');
  const r = await enablePages(A, { gh: ghBin, repo: 'acme/reports', mode: 'private', shellUrl: shellBare });
  assert.equal(r.error, null);
  assert.deepEqual([r.mode, r.shellRepo, r.url], ['private', 'acme/reports-hub', 'https://acme.github.io/reports-hub/']);
  const calls = fs.readFileSync(ghLog, 'utf8');
  assert.match(calls, /^repo create acme\/reports-hub --public /m);
  assert.match(calls, /^api -X POST repos\/acme\/reports-hub\/pages -f source\[branch\]=gh-pages/m);
  assert.doesNotMatch(calls, /repos\/acme\/reports\/pages/, 'no Pages on the private data repo');
  await sync(A);
  // the shell repo got the shell; the private data repo got no gh-pages branch at all
  assert.equal(tryGit(bare, 'rev-parse', '-q', '--verify', 'refs/heads/gh-pages'), null);
  const pub = path.join(root, 'shell-files');
  for (const f of git(shellBare, 'ls-tree', '-r', '--name-only', 'gh-pages').split('\n')) {
    fs.mkdirSync(path.dirname(path.join(pub, f)), { recursive: true });
    fs.writeFileSync(path.join(pub, f), execFileSync('git', ['show', `gh-pages:${f}`], { cwd: shellBare, maxBuffer: 1 << 28 }));
  }
  assert.ok(fs.existsSync(path.join(pub, 'index.html')) && fs.existsSync(path.join(pub, 'r.html')));
  const text = allText(pub);
  for (const secret of ['Zebra secret line', 'Quokka', id, 'seed-secret-xyz', 'lane-a']) assert.ok(!text.includes(secret), `shell repo leaks ${secret}`);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(pub, 'team.json'), 'utf8')), { repo: 'acme/reports', branch: 'main' });
  assert.equal(status(A).pages.shellRepo, 'acme/reports-hub');
});

test('pages: PRIVATE mode images load through the API (blob -> object URL), never from the Pages site', async () => {
  const { A, root, bare } = hub();
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4530000000049454e44ae426082', 'hex');
  fs.writeFileSync(path.join(root, 'chart.png'), png);
  fs.writeFileSync(path.join(root, 'img.md'), '# Picture report\n\nSee ![the chart](chart.png) here.\n');
  const id2 = addReport(A, path.join(root, 'img.md'), { title: 'Picture report', author: 'lane-a' });
  await sync(A);
  assert.ok(git(bare, 'ls-tree', '-r', '--name-only', 'main').includes(`reports/${id2}/assets/chart.png`));
  const gh = fakeGitHub(bare, root);
  const w = fakeWin('t0k');
  const o = await openReport({ win: w, fetch: gh.fetch, cfg: { repo: 'acme/reports', branch: 'main' }, id: id2 });
  assert.equal(o.state, 'shown');
  assert.doesNotMatch(o.html, /src=["']assets\//, 'no image src pointing at the Pages site');
  assert.match(o.html, /data-hub-asset="assets\/chart\.png"/);
  const { fw, images } = await runFrame(o, id2);
  assert.deepEqual(images, { loaded: 1, failed: 0 });
  assert.equal(fw.images()[0].src, 'blob:fake/1');
  assert.deepEqual(Buffer.from(await fw.blobs[0].arrayBuffer()), png, 'the exact bytes from the private repo');
  assert.ok(gh.log.some((x) => x.path.startsWith(`/repos/acme/reports/contents/reports/${id2}/assets/chart.png`) && x.h.authorization === 'Bearer t0k'));
  // a path outside assets/ is refused before any request
  const { createClient } = await import('../static-client.mjs');
  await assert.rejects(createClient({ repo: 'acme/reports', token: 't', fetch: gh.fetch }).asset(id2, '../../hub.log.jsonl'), /bad asset path/);
});

test('pages: PRIVATE report video and comment attachments load through the API with the token (attachments)', async () => {
  const { A, root, bare } = hub();
  const mp4 = Buffer.from('00000018667479706d703432', 'hex'), att = Buffer.from('attached-bytes');
  fs.writeFileSync(path.join(root, 'clip.mp4'), mp4);
  fs.writeFileSync(path.join(root, 'vid.md'), '# Video report\n\n![A clip](clip.mp4)\n');
  const id3 = addReport(A, path.join(root, 'vid.md'), { title: 'Video report', author: 'lane-a' });
  fs.mkdirSync(path.join(A, 'reports', id3, 'assets', 'att'), { recursive: true });
  fs.writeFileSync(path.join(A, 'reports', id3, 'assets', 'att', '0123456789abcdef.png'), att);
  fs.writeFileSync(path.join(A, 'reports', id3, 'assets', 'att', '.up-1-abc'), 'half an upload');
  await sync(A);
  const tree = git(bare, 'ls-tree', '-r', '--name-only', 'main');
  assert.ok(tree.includes(`reports/${id3}/assets/clip.mp4`) && tree.includes(`reports/${id3}/assets/att/0123456789abcdef.png`), 'report media and attachments sync');
  assert.ok(!tree.includes('.up-1-abc'), 'a half-finished upload never syncs');
  // a symlink in the store (could point anywhere on this disk) is removed, never synced
  fs.symlinkSync('/etc/hosts', path.join(A, 'reports', id3, 'assets', 'att', 'fedcba9876543210.png'));
  await sync(A);
  assert.ok(!git(bare, 'ls-tree', '-r', '--name-only', 'main').includes('fedcba9876543210'), 'symlink not synced');
  assert.ok(!fs.existsSync(path.join(A, 'reports', id3, 'assets', 'att', 'fedcba9876543210.png')), 'symlink removed from the store');
  const gh = fakeGitHub(bare, root);
  const w = fakeWin('t0k');
  const o = await openReport({ win: w, fetch: gh.fetch, cfg: { repo: 'acme/reports', branch: 'main' }, id: id3 });
  assert.equal(o.state, 'shown');
  assert.match(o.html, /<video[^>]*data-hub-asset="assets\/clip\.mp4#t=0\.1"/);
  assert.doesNotMatch(o.html, /src=["']assets\//);
  const { fw, images } = await runFrame(o, id3);
  assert.deepEqual(images, { loaded: 1, failed: 0 });
  assert.equal(fw.images()[0].src, 'blob:fake/1#t=0.1', 'poster hint kept');
  assert.equal(await fw.__assetUrl('assets/att/0123456789abcdef.png'), 'blob:fake/2');
  assert.deepEqual(Buffer.from(await fw.blobs[1].arrayBuffer()), att);
});

test('pages: sign-in screen asks for a fine-grained token for that one repo, kept in this browser; Sign out clears it', async () => {
  const { shellIndex } = await import('../site-core.mjs');
  const html = shellIndex();
  for (const s of ['fine-grained token', 'scoped to only the reports repo', 'Contents: Read and write', 'kept only in this browser', 'id="signout"', 'personal-access-tokens/new']) assert.ok(html.includes(s), s);
  const { A, root, bare } = hub();
  await sync(A);
  const gh = fakeGitHub(bare, root);
  const cfg = { repo: 'acme/reports', branch: 'main' };
  const w0 = fakeWin(null);
  await startShell({ win: w0, fetch: gh.fetch, cfg });
  assert.equal(w0.els.signout.hidden, true, 'no Sign out when signed out');
  assert.equal(w0.els.repo.textContent, 'acme/reports', 'the screen names the repo to scope the token to');
  const w = fakeWin('t0k');
  w.localStorage.setItem('hub.mentions.seen', '["x"]');
  const r = await startShell({ win: w, fetch: gh.fetch, cfg });
  assert.equal(r.state, 'signed-in');
  assert.equal(w.els.signout.hidden, false);
  w.els.signout.on.click();
  assert.equal(w.localStorage.getItem('hub.gh.token'), null, 'token removed');
  assert.equal(w.localStorage.getItem('hub.mentions.seen'), null);
  assert.equal(w.reloads, 1, 'back to the sign-in screen');
});
