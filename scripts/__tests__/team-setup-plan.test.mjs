// `hub.mjs team setup --dry-run`: prints every gh call setup would make and every file it would push, and changes
// nothing (no repo, no push, no .git, no file written in the store). GitHub is the fake gh (read calls only allowed).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './tmp-clean.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { makeFakeGh } from './fake-gh.mjs';

const here = path.dirname(new URL(import.meta.url).pathname), S = path.join(here, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rk-plan-'));
fs.writeFileSync(path.join(tmp, 'gitconfig'), '[init]\n\tdefaultBranch = main\n[user]\n\tname = alex\n\temail = k@example.com\n');
const env0 = { ...process.env, GIT_CONFIG_GLOBAL: path.join(tmp, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1', REPORT_TEAM_SYNC: 'off', REPORT_TEAM_AGENTS: 'off', REPORT_MACHINE_ID: 'm', REPORT_TZ: 'UTC' };
delete env0.REPORT_TEAM_GH;
let n = 0;
function store(state) {
  const box = path.join(tmp, `c${++n}`), dir = path.join(box, 'store');
  fs.mkdirSync(dir, { recursive: true });
  const gh = makeFakeGh(path.join(box, 'gh'), state);
  const env = { ...env0, REPORT_HUB_DIR: dir, REPORT_GH_BIN: gh.bin, FAKE_GH_STATE: path.join(box, 'gh', 'state.json'), FAKE_GH_LOG: path.join(box, 'gh', 'log.jsonl') };
  const hub = (...a) => execFileSync('node', [path.join(S, 'hub.mjs'), ...a], { env, encoding: 'utf8' });
  const md = path.join(box, 'secret.md'); fs.writeFileSync(md, '# Zebra secret plan\n\nZebra secret line.\n');
  const id = hub('add', md).match(/^added (\S+)/m)[1];
  hub('pin', id); // personal state: must never be pushed
  fs.mkdirSync(path.join(dir, 'inbox'), { recursive: true }); fs.writeFileSync(path.join(dir, 'inbox', 'me.jsonl'), '{}\n');
  return { box, dir, gh, hub, id };
}
const snapshot = (dir) => {
  const out = {};
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else out[path.relative(dir, p)] = crypto.createHash('sha1').update(fs.readFileSync(p)).digest('hex'); } };
  walk(dir); return out;
};
const state = () => ({ user: { login: 'alexdev', name: 'alex' }, repos: {} });

test('setup --dry-run: lists every gh call and every file, changes nothing anywhere', () => {
  const { dir, gh, hub, id } = store(state());
  const before = snapshot(dir);
  const out = hub('team', 'setup', '--dry-run');
  assert.deepEqual(snapshot(dir), before, 'the store is byte-identical');
  assert.ok(!fs.existsSync(path.join(dir, '.git')) && !fs.existsSync(path.join(dir, '.gitignore')), 'no git repo, no .gitignore written');
  const calls = gh.log();
  assert.ok(calls.every((a) => !a.includes('create') && !a.includes('-X')), `only read calls: ${JSON.stringify(calls)}`);
  assert.match(out, /^DRY RUN: nothing is created, pushed or changed\./);
  assert.match(out, /Reports repo: alexdev\/agent-reports \(private\)/);
  assert.match(out, /\$ \S*gh\S* repo create alexdev\/agent-reports --private/);
  assert.match(out, /\$ \S*gh\S* repo create alexdev\/agent-reports-hub --public/);
  assert.match(out, /\$ \S*gh\S* api -X POST repos\/alexdev\/agent-reports-hub\/pages/);
  assert.match(out, /PUBLIC repo alexdev\/agent-reports-hub/);
  // the files the first push would carry: shared ones listed, personal ones never
  const pushed = out.split('Files pushed to alexdev/agent-reports (')[1].split('\n\n')[0];
  assert.match(pushed, new RegExp(`reports/${id}/report\\.md`));
  assert.match(pushed, /hub\.log\.jsonl/);
  assert.match(pushed, /\.gitignore {2}\(written by setup\)/);
  for (const personal of ['hub.json ', 'hub.local.log.jsonl', 'inbox/']) assert.ok(!pushed.includes(`  ${personal}`), `${personal} must not be pushed`);
  // the public shell gets only the app: no report text, title or id
  const shell = out.split('Files pushed to alexdev/agent-reports-hub gh-pages (')[1].split('\n\n')[0];
  assert.match(shell, /index\.html/); assert.match(shell, /lib\/shell\.mjs/); assert.match(shell, /lib\/inline-ui\.js/);
  assert.ok(!shell.includes(id), 'no report id in the shell file list');
  assert.match(out, /Teammates would join with:\n {2}node .*hub\.mjs team join alexdev\/agent-reports/);
});

test('setup --dry-run: --repo, --public and --no-pages change the plan; a name already on GitHub is flagged', () => {
  const st = state(); st.repos['acme/reports'] = { private: true };
  const { hub, gh } = store(st);
  const out = hub('team', 'setup', '--dry-run', '--repo', 'acme/reports');
  assert.match(out, /Already on GitHub: acme\/reports\. Setup would stop at "repo create"/);
  const pub = hub('team', 'setup', '--dry-run', '--repo', 'acme/open', '--public');
  assert.match(pub, /repo create acme\/open --public/);
  assert.match(pub, /full read-only site in acme\/open/);
  assert.ok(!/-hub/.test(pub), 'a public repo needs no separate shell repo');
  const nop = hub('team', 'setup', '--dry-run', '--repo', 'acme/quiet', '--no-pages');
  assert.match(nop, /Pages: off/);
  assert.ok(!/gh-pages/.test(nop));
  assert.ok(gh.log().every((a) => !a.includes('create') && !a.includes('-X')));
});

test('setup --dry-run without gh: still prints the plan, and says to sign in first', () => {
  const { hub, box } = store(state());
  const out = execFileSync('node', [path.join(S, 'hub.mjs'), 'team', 'setup', '--dry-run'], { env: { ...env0, REPORT_HUB_DIR: path.join(box, 'store'), REPORT_GH_BIN: path.join(box, 'no-gh') }, encoding: 'utf8' });
  assert.match(out, /gh is not signed in \(or not installed\): run "gh auth login" first/);
  assert.match(out, /<your-github-login>\/agent-reports/);
  void hub;
});
