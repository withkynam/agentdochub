// "Sign in on phone": desktop hub (QR, token stored locally, localhost only) + phone app (fragment once, 2 min,
// one use per nonce, Sign out). The hub runs as a child process so its stdout/stderr are the "server log".
import test from 'node:test';
import assert from 'node:assert/strict';
import './tmp-clean.mjs'; // removes this file's temp dirs on exit
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url)), S = path.join(here, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-phone-'));
fs.writeFileSync(path.join(tmp, 'gitconfig'), '[init]\n\tdefaultBranch = main\n[user]\n\tname = Alice Ng\n\temail = alice@example.com\n');
const ENV = { GIT_CONFIG_GLOBAL: path.join(tmp, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1', REPORT_TEAM_SYNC: 'off', REPORT_TEAM_GH: 'off', REPORT_TEAM_AGENTS: 'off', REPORT_MACHINE_ID: 'test-machine' };
Object.assign(process.env, ENV);
const { init, sync } = await import('../team.mjs');
const { setPages } = await import('../pages.mjs');
const { addReport } = await import('../hub.mjs');
const { phoneLink, isLocalRequest, GH_WARNING, qrSvg } = await import('../phone.mjs');
const { startShell, takeFragment } = await import('../shell.mjs');
const { fakeGitHub } = await import('./fake-github.mjs');

const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const TOKEN = 'github_pat_11AAAATESTONLY0' + 'x'.repeat(60);
const GHTOKEN = 'gho_FAKECLITOKEN' + 'y'.repeat(24);

async function hub() {
  const root = fs.mkdtempSync(path.join(tmp, 'c-'));
  const bare = path.join(root, 'remote.git'), shell = path.join(root, 'hub.git'), A = path.join(root, 'A');
  for (const b of [bare, shell]) { fs.mkdirSync(b); git(b, 'init', '-q', '--bare', '-b', 'main'); }
  fs.mkdirSync(A); git(A, 'init', '-q', '-b', 'main');
  git(A, 'config', 'hub.pagesRepo', 'acme/reports'); git(A, 'config', 'hub.pagesHostRepo', 'acme/reports-hub');
  fs.writeFileSync(path.join(root, 'r.md'), '# Plan\n\nIntro line.\n');
  addReport(A, path.join(root, 'r.md'), { title: 'Plan', owner: 'lane-a' });
  init(A, bare);
  setPages(A, true, 'private', { remote: shell });
  await sync(A);
  // a stand-in `gh` on PATH (the CLI fallback): prints a fake token
  const bin = path.join(root, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'gh'), `#!/bin/sh\n[ "$1 $2" = "auth token" ] && echo ${GHTOKEN}\n`, { mode: 0o755 });
  // a port the OS says is free, and the server is used only after IT says it listens there (another process on
  // the machine may hold any fixed port: talking to it would be a false result)
  const p = await new Promise((ok) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const q = s.address().port; s.close(() => ok(q)); }); });
  const log = [];
  const srv = spawn('node', [path.join(S, 'serve-report.mjs'), '--hub', '--port', String(p)], { env: { ...process.env, ...ENV, REPORT_HUB_DIR: A, REPORT_DELIVER_ALLOW: '' /* this scratch hub delivers to no agent session */, PATH: `${bin}:${process.env.PATH}` }, stdio: ['ignore', 'pipe', 'pipe'] });
  srv.stdout.on('data', (d) => log.push(String(d))); srv.stderr.on('data', (d) => log.push(String(d)));
  const base = `http://127.0.0.1:${p}/`;
  for (let i = 0; i < 100 && !log.join('').includes(`report hub: ${base}`); i++) await new Promise((r) => setTimeout(r, 100));
  assert.ok(log.join('').includes(`report hub: ${base}`), `our hub did not start on ${p}: ${log.join('').slice(0, 300)}`);
  return { root, bare, A, base, log, stop: () => srv.kill(), port: p };
}
const J = async (r) => ({ status: r.status, ...(await r.json()) });
const post = (url, body, method = 'POST') => fetch(url, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(J);

function phoneWin(hash = '') {
  const els = Object.fromEntries(['gate', 'list', 'msg', 'signin', 'signout', 'repo', 'phoneNote'].map((i) => [i, { id: i, hidden: false, innerHTML: '', textContent: '', className: '', on: {}, addEventListener(ev, fn) { this.on[ev] = fn; } }]));
  const ls = new Map();
  const events = [];
  const win = {
    els, events, reloads: 0,
    localStorage: { getItem: (k) => (ls.has(k) ? ls.get(k) : null), setItem: (k, v) => ls.set(k, v), removeItem: (k) => ls.delete(k) },
    location: { hash, pathname: '/reports-hub/', search: '', href: '', reload() { win.reloads++; } },
    history: { replaceState: (_s, _t, url) => { events.push('replaceState'); win.location.hash = ''; win.location.replaced = url; } },
    document: { hidden: false, title: '', getElementById: (i) => els[i] || null, addEventListener() {} },
    setTimeout: () => 0, prompt: () => null,
  };
  return win;
}

test('phone: the hub stores a fine-grained token locally (never committed), makes a 2-minute QR, only for localhost', async () => {
  const h = await hub();
  try {
    let s = await J(await fetch(h.base + 'team/phone'));
    assert.deepEqual([s.team, s.pages, s.hasToken, s.pagesUrl], [true, true, false, 'https://acme.github.io/reports-hub/']);
    assert.match(s.tokenUrl, /^https:\/\/github\.com\/settings\/personal-access-tokens\/new\?/);
    assert.match(decodeURIComponent(s.tokenUrl), /target_name=acme.*contents=write/);
    assert.equal((await post(h.base + 'team/phone/link')).status, 400, 'no token yet');
    const bad = await post(h.base + 'team/phone/token', { token: 'ghp_classic123' });
    assert.equal(bad.status, 400);
    assert.match(bad.error, /fine-grained/);
    s = await post(h.base + 'team/phone/token', { token: TOKEN });
    assert.deepEqual([s.hasToken, s.kind], [true, 'fine-grained']);
    const f = path.join(h.A, '.git', 'hub-phone-token.json');
    assert.equal(fs.statSync(f).mode & 0o777, 0o600);
    assert.ok(!git(h.A, 'ls-files').includes('hub-phone-token'), 'never committed (it lives in .git)');
    const l = await post(h.base + 'team/phone/link');
    assert.equal(l.status, 200);
    assert.match(l.svg, /^<svg [^>]*role="img"/);
    assert.ok(!('url' in l), 'the page gets only the picture');
    assert.ok(!JSON.stringify(l).includes(TOKEN.slice(12)), 'the token is not in the answer as text');
    assert.ok(Math.abs(Date.parse(l.expiresAt) - Date.now() - 120000) < 5000);
    // the QR target: Pages app + token in the FRAGMENT only
    const { url } = phoneLink(h.A, { withUrl: true, now: 1796300000000 });
    assert.match(url, /^https:\/\/acme\.github\.io\/reports-hub\/#t=github_pat_[^&]+&ts=1796300000000&n=[0-9a-f]{16}$/);
    assert.equal(new URL(url).search, '');
    // localhost only: a request carrying another Host header is refused
    const status = await new Promise((ok) => http.get({ host: '127.0.0.1', port: h.port, path: '/team/phone', headers: { host: 'evil.example' } }, (r) => { r.resume(); ok(r.statusCode); }));
    assert.equal(status, 403);
    assert.equal(isLocalRequest({ socket: { remoteAddress: '192.168.1.20' }, headers: { host: '127.0.0.1:4790' } }), false);
    assert.equal(isLocalRequest({ socket: { remoteAddress: '127.0.0.1' }, headers: { host: 'localhost:4790' } }), true);
    // forget
    assert.equal((await post(h.base + 'team/phone/token', null, 'DELETE')).hasToken, false);
    assert.ok(!fs.existsSync(f));
    assert.ok(!h.log.join('').includes(TOKEN) && !h.log.join('').includes('#t='), 'nothing about the token in the server log');
  } finally { h.stop(); }
});

test('phone: the gh CLI token is a fallback only after an explicit warning', async () => {
  const h = await hub();
  try {
    const w = await post(h.base + 'team/phone/token', { useGh: true });
    assert.deepEqual([w.status, w.needsConfirm, w.error], [409, true, GH_WARNING]);
    assert.match(GH_WARNING, /broad access/);
    const s = await post(h.base + 'team/phone/token', { useGh: true, confirm: true });
    assert.deepEqual([s.hasToken, s.kind, s.warning], [true, 'gh', GH_WARNING]);
    assert.ok(!h.log.join('').includes(GHTOKEN));
  } finally { h.stop(); }
});

test('phone: the app takes the fragment once, clears it at once, signs in; the fragment is never sent or logged', async () => {
  const h = await hub();
  try {
    await post(h.base + 'team/phone/token', { token: TOKEN });
    const now = 1796300000000;
    const { url } = phoneLink(h.A, { withUrl: true, now });
    const hash = url.slice(url.indexOf('#'));
    const nonce = hash.match(/n=([0-9a-f]+)/)[1];
    const gh = fakeGitHub(h.bare, h.root);
    const w = phoneWin(hash);
    const watched = async (u, o) => { w.events.push('fetch'); return gh.fetch(u, o); };
    const r = await startShell({ win: w, fetch: watched, cfg: { repo: 'acme/reports', branch: 'main' }, now: now + 30000 });
    assert.equal(r.state, 'signed-in');
    assert.deepEqual(r.qr, { ok: true });
    assert.equal(w.events[0], 'replaceState', 'the fragment is cleared before any request');
    assert.equal(w.location.hash, '');
    assert.equal(w.location.replaced, '/reports-hub/');
    assert.equal(w.localStorage.getItem('hub.gh.token'), TOKEN);
    assert.equal(w.els.phoneNote.hidden, false);
    // never sent: no request URL or body carries the fragment, the nonce, or the token
    const wire = gh.log.map((x) => `${x.path} ${x.body || ''}`).join('\n');
    for (const s of ['#t=', `n=${nonce}`, nonce, `ts=${now}`, TOKEN]) assert.ok(!wire.includes(s), `request carries ${s}`);
    assert.ok(gh.log.every((x) => !x.h.authorization || x.h.authorization === `Bearer ${TOKEN}`), 'the token travels only as the API auth header');
    assert.ok(!h.log.join('').includes(nonce) && !h.log.join('').includes(TOKEN), 'not in the hub log');
    // Sign out clears it
    w.els.signout.on.click();
    assert.equal(w.localStorage.getItem('hub.gh.token'), null);
    assert.equal(w.reloads, 1);
    // the same link again (same phone): refused, even within 2 minutes
    const w2 = phoneWin(hash);
    w2.localStorage.setItem('hub.nonces', w.localStorage.getItem('hub.nonces'));
    const r2 = await startShell({ win: w2, fetch: watched, cfg: { repo: 'acme/reports', branch: 'main' }, now: now + 40000 });
    assert.equal(r2.state, 'signed-out');
    assert.match(r2.qr.reason, /already used/);
    assert.equal(w2.localStorage.getItem('hub.gh.token'), null);
    assert.match(w2.els.msg.textContent, /already used/);
  } finally { h.stop(); }
});

test('phone: an expired link (over 2 minutes) is rejected and still cleared from the address bar', () => {
  const now = 1796300000000;
  const w = phoneWin(`#t=${TOKEN}&ts=${now - 121000}&n=abcdef0123456789`);
  const r = takeFragment(w, { now });
  assert.deepEqual([r.ok, /expired/.test(r.reason)], [false, true]);
  assert.equal(w.events[0], 'replaceState');
  assert.equal(w.localStorage.getItem('hub.gh.token'), null);
  const fut = phoneWin(`#t=${TOKEN}&ts=${now + 10 * 60000}&n=abcdef0123456780`);
  assert.equal(takeFragment(fut, { now }).ok, false, 'a link from the future is refused too');
  assert.equal(takeFragment(phoneWin('#x=1'), { now }), null, 'other fragments are left alone');
  assert.match(qrSvg('hello'), /<path d="M/);
});
