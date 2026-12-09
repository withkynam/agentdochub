import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fuzzy, fuzzyScore, suggestSkills, suggestFiles, clearSuggestCache } from '../suggest.mjs';
import { addReport } from '../hub.mjs';
import { createHubServer } from '../serve-report.mjs';
import './tmp-clean.mjs'; // removes this file's temp dirs on exit

const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
function fakeRepo() {
  const repo = tmp('sgrepo-'), home = tmp('sghome-');
  for (const [root, name, fm] of [[repo, 'vc-debug', 'name: vc-debug\ndescription: Debug systematically with root-cause analysis.'], [repo, 'vc-scout', 'name: vc-scout\ndescription: "Fast codebase scouting."'], [home, 'my-tool', 'name: my-tool\ndescription: A user skill.'], [home, 'vc-debug', 'name: vc-debug\ndescription: duplicate in home']]) {
    const d = path.join(root, '.claude', 'skills', name); fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, 'SKILL.md'), `---\n${fm}\n---\n# ${name}\n`);
  }
  fs.mkdirSync(path.join(repo, 'scripts'), { recursive: true });
  for (const f of ['scripts/agent-link.mjs', 'scripts/serve-report.mjs', 'README.md', 'src/app/page.tsx']) { fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true }); fs.writeFileSync(path.join(repo, f), 'x'); }
  execFileSync('git', ['init', '-q'], { cwd: repo }); execFileSync('git', ['add', '.'], { cwd: repo });
  return { repo, home };
}

test('fuzzy: in-order chars, basename and word starts win; no match = 0', () => {
  assert.equal(fuzzyScore('xyz', 'scripts/agent-link.mjs'), 0);
  assert.ok(fuzzyScore('agli', 'scripts/agent-link.mjs') > 0);
  const r = fuzzy(['docs/serve.md', 'scripts/serve-report.mjs', 'scripts/agent-link.mjs'], 'serve-rep', (x) => x);
  assert.equal(r[0], 'scripts/serve-report.mjs');
});

test('skills: repo + ~/.claude skills, name + one-line description, repo wins a duplicate; files: git ls-files, absolute paths, top 20', () => {
  clearSuggestCache();
  const { repo, home } = fakeRepo();
  const all = suggestSkills('', { repo, home });
  assert.deepEqual(all.map((s) => s.name), ['my-tool', 'vc-debug', 'vc-scout']);
  assert.equal(all.find((s) => s.name === 'vc-debug').desc, 'Debug systematically with root-cause analysis.');
  assert.equal(all.find((s) => s.name === 'vc-scout').desc, 'Fast codebase scouting.');
  assert.equal(suggestSkills('scout', { repo, home })[0].name, 'vc-scout');
  const f = suggestFiles('agentlink', { repo });
  assert.equal(f[0].path, 'scripts/agent-link.mjs'); assert.equal(f[0].abs, path.join(fs.realpathSync(repo), 'scripts/agent-link.mjs'));
});

test('GET /suggest: four kinds, behind the local guard, cached calls well under 50 ms', async () => {
  clearSuggestCache();
  const { repo } = fakeRepo();
  const dir = tmp('sghub-'); const md = path.join(dir, 'r.md'); fs.writeFileSync(md, '# P\n\nAlpha.\n');
  const id = addReport(dir, md, { author: 'agent one' });
  const srv = createHubServer(dir, { live: false, repo, sessions: async () => ({ list: [{ pid: 5, name: 'agent one', sessionId: 'S1', status: 'idle', state: 'done' }, { pid: 6, name: 'other', sessionId: 'S2', status: 'busy', state: 'working' }] }) }).listen(0);
  await new Promise((ok) => srv.once('listening', ok));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const get = (q) => fetch(`${base}/suggest?${q}`).then((r) => r.json());
  assert.ok((await get('kind=skills&q=deb')).some((s) => s.name === 'vc-debug'));
  assert.equal((await get('kind=files&q=page')).at(0).path, 'src/app/page.tsx');
  const ses = await get(`kind=sessions&q=&report=${id}`);
  assert.ok(ses.find((s) => s.name === 'agent one').isReportAgent);
  assert.ok(Array.isArray(await get('kind=people&q=')));
  assert.equal((await fetch(`${base}/suggest?kind=nope`)).status, 400);
  // cached: repeated calls are fast
  const t0 = performance.now(); for (let i = 0; i < 10; i++) await get('kind=files&q=serve'); const per = (performance.now() - t0) / 10;
  assert.ok(per < 50, `files suggest ${per.toFixed(1)} ms per call`);
  // the local guard: a foreign Host header is refused
  const http = await import('node:http');
  const status = await new Promise((ok) => http.get({ host: '127.0.0.1', port: srv.address().port, path: '/suggest?kind=skills&q=', headers: { host: 'evil.example' } }, (res) => { res.resume(); ok(res.statusCode); }).on('error', () => ok(0)));
  assert.ok(status >= 400, `blocked by the local guard (got ${status})`);
  srv.close();
});

test('files: secrets (.env*, *.pem, *.key, *key*.json, id_rsa*, *secret*) and symlinks are never offered; a link only for a real file inside the repo', async () => {
  clearSuggestCache();
  const { repo } = fakeRepo();
  const outside = tmp('sgout-'); fs.writeFileSync(path.join(outside, 'passwords.txt'), 'x'); fs.writeFileSync(path.join(outside, 'inner.txt'), 'x');
  const put = (f) => { fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true }); fs.writeFileSync(path.join(repo, f), 'x'); };
  const denied = ['.env', '.env.local', 'apps/web/.env.production', 'certs/server.pem', 'certs/tls.key', 'config/service-account-key.json', 'keys.json', 'ssh/id_rsa', 'ssh/id_rsa.pub', 'docs/client-secret.md', 'my-secrets/notes.txt', 'SECRET_TOKEN'];
  const kept = ['docs/keyboard.md', 'src/environment.ts', 'src/app/keys.ts'];
  for (const f of [...denied, ...kept]) put(f);
  fs.symlinkSync(path.join(outside, 'passwords.txt'), path.join(repo, 'docs/linked-notes.txt')); // a file symlink that leaves the repo
  fs.symlinkSync(path.join(repo, 'README.md'), path.join(repo, 'docs/linked-readme.md'));          // a symlink that stays inside: skipped too
  fs.symlinkSync(outside, path.join(repo, 'vendor-link'));                                           // a folder symlink that leaves the repo
  execFileSync('git', ['add', '-f', '.'], { cwd: repo });
  clearSuggestCache();
  const { secretPath, fileInRepo } = await import('../suggest.mjs');
  for (const f of denied) assert.equal(secretPath(f), true, `denied: ${f}`);
  for (const f of kept) assert.equal(secretPath(f), false, `kept: ${f}`);
  const names = (q) => suggestFiles(q, { repo }).map((x) => x.path);
  for (const [q, f] of [['env', '.env'], ['env', '.env.local'], ['envprod', 'apps/web/.env.production'], ['pem', 'certs/server.pem'], ['tls', 'certs/tls.key'], ['service', 'config/service-account-key.json'], ['keys', 'keys.json'], ['id_rsa', 'ssh/id_rsa'], ['id_rsa', 'ssh/id_rsa.pub'], ['secret', 'docs/client-secret.md'], ['notes', 'my-secrets/notes.txt'], ['secret', 'SECRET_TOKEN']]) assert.ok(!names(q).includes(f), `"${q}" must not offer ${f}: ${names(q)}`);
  assert.ok(names('keyboard').includes('docs/keyboard.md')); assert.ok(names('environment').includes('src/environment.ts')); assert.ok(names('keys').includes('src/app/keys.ts'));
  assert.ok(!names('linked').includes('docs/linked-notes.txt'), 'a symlink out of the repo is skipped');
  assert.ok(!names('linked').includes('docs/linked-readme.md'), 'a symlink is skipped even when it stays inside');
  assert.equal(names('').some((p) => p.startsWith('vendor-link')), false);
  // every offered path is a plain file under the real root
  const root = fs.realpathSync(repo);
  for (const x of suggestFiles('', { repo })) { assert.ok(x.abs.startsWith(root + path.sep)); assert.ok(fs.lstatSync(x.abs).isFile()); }
  // fileInRepo: what the page may draw as a vscode:// link
  const yes = [path.join(root, 'README.md'), path.join(root, 'src/app/page.tsx')];
  const no = ['/etc/hosts', path.join(os.homedir(), '.ssh/id_rsa'), path.join(outside, 'passwords.txt'), path.join(root, '.env'), path.join(root, 'certs/tls.key'), path.join(root, 'docs/linked-notes.txt'), path.join(root, 'docs/linked-readme.md'),
    path.join(root, 'vendor-link/inner.txt'), `${root}/src/../../etc/hosts`, `${root}/docs/../README.md`, path.join(root, 'no-such-file.ts'), root, `${root}-other/x.ts`, 'README.md', '', path.join(repo === root ? '/nope' : repo, 'README.md')];
  for (const p of yes) assert.equal(fileInRepo(p, { repo }), true, `link ok: ${p}`);
  for (const p of no) assert.equal(fileInRepo(p, { repo }), false, `no link: ${p}`);
  // the route the page asks
  const dir = tmp('sghub-');
  const srv = createHubServer(dir, { live: false, repo, sessions: async () => ({ list: [] }) }).listen(0);
  await new Promise((ok) => srv.once('listening', ok));
  const ask = (p) => fetch(`http://127.0.0.1:${srv.address().port}/suggest?kind=inrepo&p=${encodeURIComponent(p)}`).then((r) => r.json());
  assert.deepEqual(await ask(yes[0]), { ok: true }); assert.deepEqual(await ask('/etc/hosts'), { ok: false }); assert.deepEqual(await ask(path.join(root, '.env')), { ok: false });
  assert.ok(!(await fetch(`http://127.0.0.1:${srv.address().port}/suggest?kind=files&q=env`).then((r) => r.json())).some((x) => /\.env/.test(x.path)));
  srv.close();
});

test('page: a file chip is a link only after the hub confirms the path is inside the repo; other chips never wrap', () => {
  const read = (f) => fs.readFileSync(new URL(`../../templates/report/${f}`, import.meta.url), 'utf8');
  const sg = read('suggest.js'), css = read('suggest.css');
  assert.ok(sg.includes("if(r.kind==='file'&&!sgInside(r.val.slice(1)))return;"), 'no link unless sgInside');
  assert.ok(sg.indexOf("if(r.kind==='file'&&!sgInside(r.val.slice(1)))return;") < sg.indexOf('d.appendChild(document.createTextNode(v.slice(i,r.s)))'), 'skipped before any text is added (else the text before the path is drawn twice)');
  assert.ok(sg.includes("'?kind=inrepo&p='+encodeURIComponent(abs)"));
  assert.ok(sg.includes('SGIN[abs]=!!(d&&d.ok===true)'), 'only an explicit ok:true makes a link');
  assert.equal((sg.match(/vscode:\/\/file/g) || []).length, 1, 'one place builds the link');
  assert.match(css, /\.mention\{white-space:nowrap\}/);
  assert.match(css, /\.mention\.mpath\{display:inline-block;max-width:100%;overflow:hidden;text-overflow:ellipsis/);
});

test('page: one engine for every box (comment, reply, thread, Edit composer); chips for sessions, people, files, skills', () => {
  const read = (f) => fs.readFileSync(new URL(`../../templates/report/${f}`, import.meta.url), 'utf8');
  const sg = read('suggest.js'), cm = read('comments.js'), ed = read('edit.js'), html = fs.readFileSync(new URL('../../templates/report.html', import.meta.url), 'utf8');
  assert.ok(html.indexOf('include report/suggest.js') < html.indexOf('include report/comments.js'));
  assert.match(cm, /function mtext\(v,to\)\{return sgChips\(v,to\)\}/);
  assert.match(cm, /sgInput\(ta\)/); assert.match(cm, /if\(sgKey\(e,ta\)\)/);
  assert.match(ed, /attachSuggest\(ta\)/);
  for (const s of ["group:'Sessions'", "group:'People'", "group:'Files'", "group:'Skills'", "'vscode://file'+abs", "kind==='sessions'?'&report='", "e.key==='Enter'||e.key==='Tab'", "e.key==='Escape'"]) assert.ok(sg.includes(s), s);
});
