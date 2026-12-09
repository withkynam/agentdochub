// Attachments: upload (raw bytes behind the guard), dedupe, size cap, path traversal, Range serving,
// files on comment ops, agent messages with file paths, report body media.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './tmp-clean.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addReport } from '../hub.mjs';
import { createHubServer } from '../serve-report.mjs';
import { compactRef } from '../agent-link.mjs';
import { apply, cleanFiles } from '../comments-core.mjs';
import { renderBody } from '../report-lib.mjs';
import { MAX_BYTES } from '../attachments.mjs';

const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082', 'hex');

async function hub() {
  const dir = tmp('att-');
  const f = path.join(dir, 'r.md'); fs.writeFileSync(f, '# Plan\n\nAlpha beta gamma.\n');
  const id = addReport(dir, f, { author: 'test-owner (no such session)' });
  const srv = createHubServer(dir, { live: false, sessions: async () => ({ list: [] }), respawn: async () => ({ ok: false, reason: 'test' }) }).listen(0);
  await new Promise((r) => srv.once('listening', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const up = (name, body, type = 'application/octet-stream') => fetch(`${base}/r/${id}/attachments?name=${encodeURIComponent(name)}`, { method: 'POST', headers: { 'content-type': type }, body });
  return { dir, id, srv, base, up, d: path.join(dir, 'reports', id) };
}

test('upload: raw bytes are stored once by hash, served back inline with nosniff; JSON-only guard stays for other routes', async () => {
  const h = await hub();
  try {
    const r1 = await (await h.up('shot one.png', PNG)).json();
    assert.match(r1.path, /^assets\/att\/[a-f0-9]{16}\.png$/);
    assert.equal(r1.name, 'shot one.png'); assert.equal(r1.size, PNG.length); assert.equal(r1.type, 'image/png');
    const r2 = await (await h.up('again.png', PNG)).json();
    assert.equal(r2.path, r1.path, 'same bytes = same file');
    assert.equal(fs.readdirSync(path.join(h.d, 'assets', 'att')).length, 1, 'no temp files left');
    const g = await fetch(`${h.base}/r/${h.id}/${r1.path}`);
    assert.equal(g.status, 200); assert.equal(g.headers.get('content-type'), 'image/png'); assert.equal(g.headers.get('x-content-type-options'), 'nosniff');
    assert.deepEqual(Buffer.from(await g.arrayBuffer()), PNG);
    // the octet-stream exception is only for the upload route
    const other = await fetch(`${h.base}/r/${h.id}/comments`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: '{}' });
    assert.equal(other.status, 415);
    // a form-style post to the upload route is still refused
    assert.equal((await h.up('x.png', 'a=b', 'application/x-www-form-urlencoded')).status, 415);
    // another site cannot upload
    const xs = await fetch(`${h.base}/r/${h.id}/attachments?name=x.png`, { method: 'POST', headers: { 'content-type': 'application/octet-stream', origin: 'http://evil.example' }, body: PNG });
    assert.equal(xs.status, 403);
  } finally { h.srv.close(); }
});

test('upload: html/svg are stored with their extension but served as a download, never inline', async () => {
  const h = await hub();
  try {
    const r = await (await h.up('../../evil.html', '<script>alert(1)</script>')).json();
    assert.match(r.path, /^assets\/att\/[a-f0-9]{16}\.html$/, 'the uploaded name never becomes a path');
    assert.equal(r.name, '.._.._evil.html');
    const g = await fetch(`${h.base}/r/${h.id}/${r.path}`);
    assert.equal(g.headers.get('content-type'), 'application/octet-stream');
    assert.equal(g.headers.get('content-disposition'), 'attachment');
    const s = await (await h.up('pic.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>')).json();
    assert.equal((await fetch(`${h.base}/r/${h.id}/${s.path}`)).headers.get('content-type'), 'application/octet-stream');
  } finally { h.srv.close(); }
});

test('upload: empty and over-50-MB files are refused with a fix-it message; 10 MB+ warns', async () => {
  const h = await hub();
  try {
    const e = await h.up('empty.png', Buffer.alloc(0));
    assert.equal(e.status, 400); assert.match((await e.json()).fix, /content/);
    const big = await h.up('huge.mov', Buffer.alloc(MAX_BYTES + 1));
    assert.equal(big.status, 413);
    const b = await big.json();
    assert.match(b.error, /too large/); assert.match(b.fix, /smaller file|link/);
    const w = await (await h.up('clip.mp4', Buffer.alloc(11 * 1024 * 1024, 1))).json();
    assert.match(w.warn, /Large file \(11 MB\)/);
    assert.equal(w.type, 'video/mp4');
  } finally { h.srv.close(); }
});

test('media: Range requests (video seeking), traversal refused, missing file has a fix-it message', async () => {
  const h = await hub();
  try {
    const r = await (await h.up('clip.mp4', Buffer.from('0123456789'))).json();
    const g = await fetch(`${h.base}/r/${h.id}/${r.path}`, { headers: { range: 'bytes=2-5' } });
    assert.equal(g.status, 206); assert.equal(g.headers.get('content-range'), 'bytes 2-5/10'); assert.equal(await g.text(), '2345');
    assert.equal((await fetch(`${h.base}/r/${h.id}/assets/%2e%2e/meta.json`)).status, 404);
    assert.equal((await fetch(`${h.base}/r/${h.id}/assets/..%2f..%2fhub.json`)).status, 404);
    const miss = await fetch(`${h.base}/r/${h.id}/assets/att/0000000000000000.png`);
    assert.equal(miss.status, 404); assert.match((await miss.json()).fix, /Attach it again/);
  } finally { h.srv.close(); }
});

test('comments: files ride on add/reply (cleaned), a files-only message is allowed, agents get the absolute paths', async () => {
  const h = await hub();
  try {
    const r = await (await h.up('shot.png', PNG)).json();
    const post = (b) => fetch(`${h.base}/r/${h.id}/comments`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }).then((x) => x.json());
    const doc = await post({ op: 'add', author: 'you', text: 'see this', anchor: { quote: 'Alpha' }, files: [r, { path: '../../etc/passwd', name: 'x' }] });
    const m = doc.threads[0].messages[0];
    assert.deepEqual(m.files, [{ path: r.path, name: 'shot.png', size: PNG.length, type: 'image/png' }]);
    const d2 = await post({ op: 'reply', author: 'you', threadId: doc.threads[0].id, text: '', files: [r] });
    assert.equal(d2.threads[0].messages[1].text, '');
    const ref = compactRef(h.dir, h.id);
    assert.ok(ref.includes(`attached shot.png: ${path.join(h.d, r.path)}`), ref);
    assert.ok(fs.existsSync(path.join(h.d, r.path)));
  } finally { h.srv.close(); }
});

test('Edit messages: fileLines lists each attached file with its absolute path', async () => {
  const { fileLines } = await import('../attachments.mjs');
  assert.deepEqual(fileLines('/s/reports/r1', [{ files: [{ path: 'assets/att/ab12cd34.png', name: 'shot.png' }] }]), ['Attached files (open them to see):', '  shot.png: /s/reports/r1/assets/att/ab12cd34.png']);
  assert.deepEqual(fileLines('/s/reports/r1', [{ files: [] }]), []);
});

test('core: cleanFiles keeps only stored attachment paths; text is still required without files', () => {
  assert.deepEqual(cleanFiles([{ path: 'assets/att/abcdef0123456789.png', name: 'a', size: 3, type: 'image/png' }, { path: 'assets/x.png' }, { path: 'assets/att/../../x.png' }]).length, 1);
  assert.throws(() => apply({ threads: [] }, { op: 'add', text: '', anchor: { quote: 'q' } }), /text is required/);
});

test('report body: ![caption](x.mp4) is an inline player with a caption; captioned images become figures', () => {
  const { html } = renderBody('![Demo clip](assets/a.mp4)\n\n![A chart](assets/b.png)\n\n![](assets/c.gif)\n', { repoRoot: null });
  assert.match(html, /<figure class="media media-video"><video controls preload="metadata" playsinline src="assets\/a\.mp4#t=0\.1"/);
  assert.doesNotMatch(html, /autoplay/);
  assert.match(html, /<figcaption>Demo clip<\/figcaption>/);
  assert.match(html, /<figure class="media media-img"><img src="assets\/b\.png" alt="A chart"><figcaption>A chart<\/figcaption><\/figure>/);
  // (image layouts) an image alone on its line is a full-width figure even without a caption
  assert.match(html, /<figure class="media media-img"><img src="assets\/c\.gif" alt=""><\/figure>/);
});
