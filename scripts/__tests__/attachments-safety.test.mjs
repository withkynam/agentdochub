// Attachments re-check fixes: symlinks never served (D1), a chunked over-cap upload gets a 413 answer (D2),
// HEAD with Range sends no body (D3). The size cap is lowered to 64 KB here so nothing big is written to disk.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './tmp-clean.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

process.env.REPORT_ATTACH_MAX_BYTES = String(64 * 1024);
const { addReport } = await import('../hub.mjs');
const { createHubServer } = await import('../serve-report.mjs');
const { assetFile } = await import('../attachments.mjs');

const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
async function hub() {
  const dir = tmp('atts-');
  const f = path.join(dir, 'r.md'); fs.writeFileSync(f, '# Plan\n\nAlpha.\n');
  const id = addReport(dir, f, { author: 'test-owner (no such session)' });
  const srv = createHubServer(dir, { live: false, sessions: async () => ({ list: [] }), respawn: async () => ({ ok: false, reason: 'test' }) }).listen(0);
  await new Promise((r) => srv.once('listening', r));
  const d = path.join(dir, 'reports', id);
  fs.mkdirSync(path.join(d, 'assets', 'att'), { recursive: true });
  return { dir, id, srv, d, port: srv.address().port, base: `http://127.0.0.1:${srv.address().port}/r/${id}` };
}

test('D1: a symlink in assets/ is never served: to a file outside the store, inside the store, or a symlinked folder', async () => {
  const h = await hub();
  try {
    const secret = path.join(tmp('outside-'), 'secret.png'); fs.writeFileSync(secret, 'SECRET-OUTSIDE');
    fs.symlinkSync(secret, path.join(h.d, 'assets', 'att', '0123456789abcdef.png'));
    fs.symlinkSync(path.join(h.dir, 'hub.json'), path.join(h.d, 'assets', 'inside.png'));          // author asset, inside the store
    fs.symlinkSync(path.dirname(secret), path.join(h.d, 'assets', 'dirlink'));                       // a symlinked folder
    fs.writeFileSync(path.join(h.d, 'assets', 'real.png'), 'REAL');
    for (const rel of ['assets/att/0123456789abcdef.png', 'assets/inside.png', 'assets/dirlink/secret.png']) {
      const r = await fetch(`${h.base}/${rel}`);
      const body = await r.text();
      assert.equal(r.status, 404, rel);
      assert.ok(!body.includes('SECRET') && !body.includes('reports'), `${rel} leaked: ${body.slice(0, 60)}`);
    }
    assert.equal(assetFile(h.d, '/assets/att/0123456789abcdef.png'), null);
    assert.equal(await (await fetch(`${h.base}/assets/real.png`)).text(), 'REAL', 'a normal asset still works');
  } finally { h.srv.close(); }
});

test('D2: a chunked upload over the cap gets a 413 "too large" answer before the socket closes; no temp file left', async () => {
  const h = await hub();
  try {
    const res = await new Promise((ok, no) => {
      const req = http.request({ host: '127.0.0.1', port: h.port, method: 'POST', path: `/r/${h.id}/attachments?name=big.mov`, headers: { 'content-type': 'application/octet-stream', 'transfer-encoding': 'chunked' } }, (r) => {
        let b = ''; r.on('data', (c) => { b += c; }); r.on('end', () => ok({ status: r.statusCode, body: b }));
      });
      req.on('error', (e) => no(e));
      const chunk = Buffer.alloc(16 * 1024, 1); let n = 0;
      const pump = () => { while (n < 20) { n++; if (!req.write(chunk)) return req.once('drain', pump); } req.end(); };
      pump();
    });
    assert.equal(res.status, 413);
    assert.match(JSON.parse(res.body).error, /too large/);
    await new Promise((r) => setTimeout(r, 100));
    assert.deepEqual(fs.readdirSync(path.join(h.d, 'assets', 'att')), [], 'no temp or partial file');
  } finally { h.srv.close(); }
});

test('D3: HEAD with Range answers 206 headers and no body; HEAD without Range too', async () => {
  const h = await hub();
  try {
    fs.writeFileSync(path.join(h.d, 'assets', 'att', 'abcdef0123456789.mp4'), '0123456789');
    const raw = (headers) => new Promise((ok) => {
      const req = http.request({ host: '127.0.0.1', port: h.port, method: 'HEAD', path: `/r/${h.id}/assets/att/abcdef0123456789.mp4`, headers }, (r) => {
        let n = 0; r.on('data', (c) => { n += c.length; }); r.on('end', () => ok({ status: r.statusCode, n, range: r.headers['content-range'] }));
      });
      req.end();
    });
    const a = await raw({ range: 'bytes=2-5' });
    assert.equal(a.status, 206); assert.equal(a.range, 'bytes 2-5/10'); assert.equal(a.n, 0);
    const b = await raw({});
    assert.equal(b.status, 200); assert.equal(b.n, 0);
  } finally { h.srv.close(); }
});
