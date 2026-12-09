// The local servers answer only to themselves: Host allowlist (DNS rebinding), own Origin only (CSRF + SSE),
// JSON-only writes (form posts), and never a CORS header.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './tmp-clean.mjs'; // removes this file's temp dirs on exit
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { addReport } from '../hub.mjs';
import { createHubServer, createServer } from '../serve-report.mjs';
import { checkRequest } from '../local-guard.mjs';

const store = () => fs.mkdtempSync(path.join(os.tmpdir(), 'guard-'));
const md = (dir, name, body) => { const f = path.join(dir, name); fs.writeFileSync(f, body); return f; };
// raw request so the test can set Host / Origin like a hostile page would
function req(port, p, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((ok, no) => {
    const r = http.request({ host: '127.0.0.1', port, path: p, method, headers: { host: `127.0.0.1:${port}`, ...headers } }, (res) => {
      let s = ''; res.on('data', (c) => { s += c; if (headers.accept === 'text/event-stream' && s) res.destroy(); });
      const done = () => ok({ status: res.statusCode, headers: res.headers, body: s });
      res.on('end', done); res.on('close', done);
    });
    r.on('error', no); if (body !== undefined) r.write(body); r.end();
  });
}
const listen = (srv) => new Promise((r) => srv.listen(0, '127.0.0.1', () => r(srv.address().port)));
const json = (o) => ({ 'content-type': 'application/json' });

async function hub(opts = {}) {
  const dir = store();
  const id = addReport(dir, md(dir, 'r.md', '# Plan\n\nAlpha beta.\n'), { author: 'me' });
  const srv = createHubServer(dir, { live: false, sessions: async () => ({ list: [] }), ...opts });
  const port = await listen(srv);
  return { dir, id, srv, port };
}

test('guard: a DNS-rebinding Host gets 403 on every read (hub.json, report page, comments, phone)', async () => {
  const { id, srv, port } = await hub();
  try {
    for (const p of ['/hub.json', `/r/${id}/`, `/r/${id}/comments`, '/team/phone']) {
      const own = await req(port, p);
      assert.notEqual(own.status, 403, `${p} works for the hub itself`);
      for (const host of [`evil.example:${port}`, 'attacker.test', `127.0.0.1:${port + 1}`, `localhost.evil.test:${port}`]) {
        const r = await req(port, p, { headers: { host } });
        assert.equal(r.status, 403, `${p} with Host ${host}`);
        assert.match(JSON.parse(r.body).error, /only answers at http:\/\/127\.0\.0\.1:/);
      }
    }
    for (const host of [`localhost:${port}`, `[::1]:${port}`]) assert.equal((await req(port, '/hub.json', { headers: { host } })).status, 200, host);
  } finally { srv.close(); }
});

test('guard: a foreign Origin gets 403 on writes (comments, hub ops, phone token, team setup); the own origin passes', async () => {
  const { dir, id, srv, port } = await hub();
  try {
    const writes = [
      [`/r/${id}/comments`, { op: 'add', author: 'you', text: 'hi', anchor: { quote: 'Alpha beta.' } }],
      ['/hub', { op: 'pin', id }],
      ['/team/phone/token', { useGh: true, confirm: true }],
      ['/team/setup', {}],
    ];
    for (const [p, b] of writes) {
      for (const origin of ['https://evil.example', 'null', `http://127.0.0.1:${port + 1}`, `https://127.0.0.1:${port}`]) {
        const r = await req(port, p, { method: 'POST', headers: { ...json(), origin }, body: JSON.stringify(b) });
        assert.equal(r.status, 403, `${p} from ${origin}`);
      }
      // a plain HTML form post (no Origin check bypass): not JSON -> refused
      const form = await req(port, p, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'a=1' });
      assert.equal(form.status, 415, `${p} form post`);
      const tp = await req(port, p, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: JSON.stringify(b) });
      assert.equal(tp.status, 415, `${p} text/plain`);
    }
    // nothing was written by the blocked requests
    assert.equal(fs.existsSync(path.join(dir, '.git', 'hub-phone-token.json')), false, 'no token stored');
    const docs = JSON.parse((await req(port, `/r/${id}/comments`)).body);
    assert.equal((docs.threads || []).length, 0, 'no comment added');
    // the hub's own origin (and no Origin, like curl or the CLI) still writes
    for (const origin of [`http://127.0.0.1:${port}`, `http://localhost:${port}`, undefined]) {
      const h = { ...json(), ...(origin ? { origin } : {}) };
      const r = await req(port, `/r/${id}/comments`, { method: 'POST', headers: h, body: JSON.stringify(writes[0][1]) });
      assert.equal(r.status, 200, `own origin ${origin}`);
      assert.equal((await req(port, '/hub', { method: 'POST', headers: h, body: JSON.stringify({ op: 'pin', id }) })).status, 200);
    }
    // a write without a body (Sync now, Send comments to agent) needs no content type, but still the own origin
    assert.equal((await req(port, `/r/${id}/send`, { method: 'POST', headers: { origin: 'https://evil.example' } })).status, 403);
  } finally { srv.close(); }
});

test('guard: the live event stream (SSE) checks Origin as well as Host', async () => {
  const { srv, port } = await hub({ live: true, teamSync: false });
  try {
    const sse = { accept: 'text/event-stream' };
    assert.equal((await req(port, '/events', { headers: { ...sse, origin: 'https://evil.example' } })).status, 403);
    assert.equal((await req(port, '/events', { headers: { ...sse, host: `evil.example:${port}` } })).status, 403);
    const own = await req(port, '/events', { headers: { ...sse, origin: `http://127.0.0.1:${port}` } });
    assert.equal(own.status, 200);
    assert.match(own.headers['content-type'], /text\/event-stream/);
  } finally { srv.close(); }
});

test('guard: no response carries a CORS header (hub, report, SSE, errors); no source file sets one', async () => {
  const { id, srv, port } = await hub();
  try {
    for (const [p, o] of [['/hub.json'], [`/r/${id}/`], [`/r/${id}/comments`], ['/team/phone'], ['/hub.json', { headers: { origin: 'https://evil.example' } }], ['/nope'],
      [`/r/${id}/comments`, { method: 'OPTIONS', headers: { origin: 'https://evil.example', 'access-control-request-method': 'POST' } }]]) {
      const r = await req(port, p, o);
      for (const k of Object.keys(r.headers)) assert.ok(!k.startsWith('access-control-'), `${p}: ${k}`);
    }
  } finally { srv.close(); }
  const here = path.dirname(new URL(import.meta.url).pathname);
  for (const f of fs.readdirSync(path.join(here, '..')).filter((f) => f.endsWith('.mjs'))) {
    assert.doesNotMatch(fs.readFileSync(path.join(here, '..', f), 'utf8'), /access-control-allow/i, f);
  }
});

test('guard: single-report server mode has the same guard', async () => {
  const dir = store();
  const f = md(dir, 'one.html', '<html><body><p>Hi</p></body></html>');
  const srv = createServer(f);
  const port = await listen(srv);
  try {
    assert.equal((await req(port, '/')).status, 200);
    assert.equal((await req(port, '/', { headers: { host: `evil.example:${port}` } })).status, 403);
    assert.equal((await req(port, '/comments', { headers: { host: `evil.example:${port}` } })).status, 403);
    const add = JSON.stringify({ op: 'add', author: 'you', text: 'x', anchor: { quote: 'Hi' } });
    assert.equal((await req(port, '/comments', { method: 'POST', headers: { ...json(), origin: 'https://evil.example' }, body: add })).status, 403);
    assert.equal((await req(port, '/comments', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: add })).status, 415);
    assert.equal((await req(port, '/comments', { method: 'POST', headers: { ...json(), origin: `http://127.0.0.1:${port}` }, body: add })).status, 200);
  } finally { srv.close(); }
});

test('guard: checkRequest unit cases', () => {
  const r = (h, method = 'GET') => checkRequest({ method, headers: h }, 4790);
  assert.equal(r({ host: '127.0.0.1:4790' }), null);
  assert.equal(r({ host: 'LOCALHOST:4790' }), null);
  assert.equal(r({ host: '127.0.0.1' }).status, 403, 'port must match');
  assert.equal(r({}).status, 403, 'no Host');
  assert.equal(r({ host: '127.0.0.1:4790', origin: 'http://127.0.0.1:4790.evil.test' }).status, 403);
  assert.equal(r({ host: '127.0.0.1:4790', 'content-length': '3' }, 'POST').status, 415);
  assert.equal(r({ host: '127.0.0.1:4790', 'content-length': '3', 'content-type': 'application/json; charset=utf-8' }, 'POST'), null);
  assert.equal(r({ host: '127.0.0.1:4790' }, 'POST'), null, 'no body, no origin (CLI) ok');
});
