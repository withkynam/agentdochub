// Test helper: a fake `gh` CLI (only `gh api ...`) backed by a JSON state file, logging every call.
//   makeFakeGh(dir, state) -> { bin, log(), state(), set(state) }   use as REPORT_GH_BIN=<bin>
// state: { user:{login,name,avatar_url}, users:{login:{name}}, repos:{ 'o/r': { collaborators:[{login,avatar_url}],
//          contributors:[...], invitations:[{invitee:{login}}], denyCollaborators?:true, denyWrite?:true } } }
import fs from 'node:fs';
import path from 'node:path';

const SCRIPT = `#!/usr/bin/env node
const fs = require('fs');
const S = process.env.FAKE_GH_STATE || __dirname + '/state.json', L = process.env.FAKE_GH_LOG || __dirname + '/log.jsonl';
const a = process.argv.slice(2);
fs.appendFileSync(L, JSON.stringify(a) + '\\n');
const st = JSON.parse(fs.readFileSync(S, 'utf8'));
// gh repo create <owner/name> --private|--public: a local bare repo under FAKE_GH_REPOS/<owner>/<name>.git
// (point git at it with url.<FAKE_GH_REPOS>/.insteadOf https://github.com/)
if (a[0] === 'repo' && a[1] === 'create') {
  const name = a[2];
  if ((st.repos || {})[name]) { process.stderr.write('GraphQL: Name already exists on this account (createRepository)'); process.exit(1); }
  const dir = require('path').join(process.env.FAKE_GH_REPOS || __dirname + '/repos', name + '.git');
  fs.mkdirSync(dir, { recursive: true });
  require('child_process').execFileSync('git', ['init', '-q', '--bare', '-b', 'main', dir]);
  (st.repos ||= {})[name] = { private: !a.includes('--public'), collaborators: [], invitations: [] };
  fs.writeFileSync(S, JSON.stringify(st));
  process.stdout.write('https://github.com/' + name + '\\n'); process.exit(0);
}
if (a[0] !== 'api') { process.stderr.write('fake gh: only api and repo create'); process.exit(1); }
if (a.includes('-X') && a[a.indexOf('-X') + 1] === 'POST' && /\\/pages$/.test(a.find((x) => /^repos\\//.test(x)) || '')) { process.stdout.write('{}'); process.exit(0); }
let method = 'GET', ep = null;
for (let i = 1; i < a.length; i++) { if (a[i] === '-X') method = a[++i]; else if (a[i] === '-f') i++; else if (!ep) ep = a[i]; }
const fail = (code) => { process.stderr.write('gh: HTTP ' + code); process.exit(1); };
const jq = a.includes('--jq') ? a[a.indexOf('--jq') + 1] : null; // only ".field"
const out = (v) => { process.stdout.write(jq ? String(v && v[jq.replace(/^\\./, '')]) : JSON.stringify(v)); process.exit(0); };
if (a.includes('--jq')) ep = a.slice(1).find((x, i, all) => !x.startsWith('-') && all[i - 1] !== '--jq' && all[i - 1] !== '-X' && all[i - 1] !== '-f');
const path0 = ep.split('?')[0];
if (path0 === 'user') { if (!st.user) fail(401); out(st.user); }
let rm = path0.match(/^repos\\/([^/]+\\/[^/]+)$/);
if (rm) { const r = (st.repos || {})[rm[1]]; if (!r) fail(404); out({ full_name: rm[1], private: r.private !== false }); }
let m = path0.match(/^users\\/([^/]+)$/);
if (m) out({ login: m[1], name: (st.users || {})[m[1].toLowerCase()] ? st.users[m[1].toLowerCase()].name : null });
m = path0.match(/^repos\\/([^/]+\\/[^/]+)\\/(collaborators|contributors|invitations)(?:\\/([^/]+))?$/);
if (!m) fail(404);
const repo = (st.repos || {})[m[1]];
if (!repo) fail(404);
if (method === 'GET') {
  if (m[2] === 'collaborators' && repo.denyCollaborators) fail(403);
  // GitHub pages lists: per_page (default 30, max 100) and page (default 1)
  const q = new URLSearchParams(ep.split('?')[1] || ''), per = Math.min(Number(q.get('per_page') || 30), 100), pg = Number(q.get('page') || 1);
  out((repo[m[2]] || []).slice((pg - 1) * per, pg * per));
}
if (repo.denyWrite) fail(403);
if (m[2] === 'collaborators' && method === 'PUT') { (repo.invitations ||= []).push({ invitee: { login: m[3] } }); fs.writeFileSync(S, JSON.stringify(st)); out({}); }
if (m[2] === 'collaborators' && method === 'DELETE') { repo.collaborators = (repo.collaborators || []).filter((c) => c.login.toLowerCase() !== m[3].toLowerCase()); fs.writeFileSync(S, JSON.stringify(st)); process.exit(0); }
fail(404);
`;

export function makeFakeGh(dir, state) {
  fs.mkdirSync(dir, { recursive: true });
  const bin = path.join(dir, 'gh.cjs');
  fs.writeFileSync(bin, SCRIPT, { mode: 0o755 });
  const S = path.join(dir, 'state.json'), L = path.join(dir, 'log.jsonl');
  fs.writeFileSync(S, JSON.stringify(state)); fs.writeFileSync(L, '');
  return {
    bin,
    log: () => fs.readFileSync(L, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)),
    state: () => JSON.parse(fs.readFileSync(S, 'utf8')),
    set: (s) => fs.writeFileSync(S, JSON.stringify(s)),
    clearLog: () => fs.writeFileSync(L, ''),
  };
}
