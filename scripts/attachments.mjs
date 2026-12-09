// Attachments: files pasted or dropped into a comment / reply / Edit box, and media in report bodies.
//   POST /r/<id>/attachments?name=<file name>   body = the raw file, Content-Type: application/octet-stream
//     -> {path:'assets/att/<sha256-16>.<ext>', name, size, type, warn?}   (same bytes = same file, stored once)
//   GET  /r/<id>/assets/...                      served with Range support (video seeking), nosniff
// Files live in reports/<id>/assets/att/, so everything that already carries report assets carries them too:
// team sync (git), the Pages export and the private Pages API loader.
// Limits: a warning above 10 MB, a refusal above 50 MB (both with a fix-it message). No path traversal: the
// stored name is a hash + a cleaned extension, never the uploaded name.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { MEDIA_CSP } from './sanitize.mjs';

export const WARN_BYTES = 10 * 1024 * 1024;
export const MAX_BYTES = Number(process.env.REPORT_ATTACH_MAX_BYTES) || 50 * 1024 * 1024; // env: tests only
// Types shown inline. Anything else (html, svg, js, zip, ...) is served as a download, never rendered on this origin.
export const INLINE = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime',
  '.pdf': 'application/pdf',
};
// Report assets written by the author (hub.mjs add) may also be SVG; uploads never are inline.
const ASSET_EXTRA = { '.svg': 'image/svg+xml' };
export const isVideo = (p) => /\.(mp4|m4v|webm|mov)$/i.test(String(p || ''));
export const mb = (n) => `${(n / 1048576).toFixed(n < 10485760 ? 1 : 0)} MB`;

export function cleanExt(name) {
  const e = path.extname(String(name || '')).toLowerCase().replace(/[^a-z0-9.]/g, '').slice(0, 10);
  return /^\.[a-z0-9]+$/.test(e) ? e : '.bin';
}
const cleanName = (n) => String(n || 'file').replace(/[\u0000-\u001f/\\]/g, '_').slice(0, 120) || 'file';
const fixit = (status, error, fix) => ({ status, body: { error, fix } });

// The upload handler. req is a raw body stream; reportDir = reports/<id>. cb(status, body).
// res (optional): when a chunked upload goes over the cap, the 413 is sent first and the socket closed after it.
export function upload(req, reportDir, name, cb, res) {
  const declared = Number(req.headers['content-length'] || 0);
  const tooBig = () => fixit(413, `"${cleanName(name)}" is too large to attach (over ${mb(MAX_BYTES)}).`, 'Share a smaller file, or put a link to it in the comment.');
  if (declared > MAX_BYTES) { req.resume(); const f = tooBig(); return cb(f.status, f.body); }
  const dir = path.join(reportDir, 'assets', 'att');
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, `.up-${process.pid}-${crypto.randomBytes(6).toString('hex')}`);
  const out = fs.createWriteStream(tmp), hash = crypto.createHash('sha256');
  let size = 0, done = false;
  const finish = (status, body) => { if (done) return; done = true; cb(status, body); };
  const fail = (f) => { out.destroy(); fs.rm(tmp, { force: true }, () => {}); finish(f.status, f.body); };
  req.on('data', (c) => {
    size += c.length;
    if (size > MAX_BYTES) {
      if (done) return;
      req.unpipe(out); req.pause();
      const cut = () => { if (req.socket) req.socket.destroy(); else req.destroy(); };
      if (res) res.once('finish', cut); else setImmediate(cut);
      return fail(tooBig());
    }
    hash.update(c);
  });
  req.on('aborted', () => fail(fixit(400, 'The upload was interrupted.', 'Attach the file again.')));
  req.on('error', () => fail(fixit(400, 'The upload was interrupted.', 'Attach the file again.')));
  req.pipe(out);
  out.on('error', () => fail(fixit(500, 'The file could not be saved.', 'Check free disk space, then attach it again.')));
  out.on('finish', () => {
    if (done) return;
    if (!size) return fail(fixit(400, 'The file is empty.', 'Pick a file that has content.'));
    const ext = cleanExt(name), file = `${hash.digest('hex').slice(0, 16)}${ext}`, dest = path.join(dir, file);
    try { if (fs.existsSync(dest)) fs.rmSync(tmp, { force: true }); else fs.renameSync(tmp, dest); } catch { return fail(fixit(500, 'The file could not be saved.', 'Check free disk space, then attach it again.')); }
    const body = { path: `assets/att/${file}`, name: cleanName(name), size, type: INLINE[ext] || 'application/octet-stream' };
    if (size > WARN_BYTES) body.warn = `Large file (${mb(size)}): it is stored with the report and synced to your team.`;
    finish(200, body);
  });
}

// Serve one report asset with Range support. file must already be inside the report folder (caller checks).
export function sendMedia(req, res, send, file) {
  const ext = path.extname(file).toLowerCase();
  let st;
  try { st = fs.statSync(file); } catch { return send(404, { error: 'This file is missing from the report.', fix: 'Attach it again, or ask the agent to re-add it.' }); }
  if (!st.isFile()) return send(404, { error: 'not found' });
  const inUploads = /[\\/]att[\\/][^\\/]+$/.test(file);
  const type = INLINE[ext] || (!inUploads && ASSET_EXTRA[ext]) || 'application/octet-stream';
  // opened on its own (a link to assets/diagram.svg), a file runs in a sandbox with no script: never as the hub
  const head = { 'content-type': type, 'cache-control': 'max-age=3600', 'accept-ranges': 'bytes', 'x-content-type-options': 'nosniff', 'content-security-policy': MEDIA_CSP };
  if (type === 'application/octet-stream') head['content-disposition'] = 'attachment';
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || ''));
  if (m && (m[1] || m[2])) {
    let a = m[1] ? +m[1] : Math.max(0, st.size - +m[2]), b = m[1] && m[2] ? Math.min(+m[2], st.size - 1) : st.size - 1;
    if (a > b || a >= st.size) { res.writeHead(416, { 'content-range': `bytes */${st.size}` }); return res.end(); }
    res.writeHead(206, { ...head, 'content-range': `bytes ${a}-${b}/${st.size}`, 'content-length': b - a + 1 });
    if (req.method === 'HEAD') return res.end();
    return fs.createReadStream(file, { start: a, end: b }).pipe(res);
  }
  res.writeHead(200, { ...head, 'content-length': st.size });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(file).pipe(res);
}

// Resolve /assets/<rel> inside a report folder; null when it escapes the folder, when any part of the path is a
// symlink (a synced symlink could point anywhere on the disk), or when the real path is not under assets/.
export function assetFile(reportDir, rest) {
  let rel; try { rel = decodeURIComponent(rest).replace(/^\/+/, ''); } catch { return null; }
  if (!rel.startsWith('assets/') || rel.includes('\0')) return null;
  const f = path.resolve(reportDir, rel), base = path.resolve(reportDir, 'assets');
  if (!f.startsWith(base + path.sep)) return null;
  try {
    for (let p = f; p.length > base.length; p = path.dirname(p)) if (fs.lstatSync(p).isSymbolicLink()) return null;
    if (fs.lstatSync(base).isSymbolicLink()) return null;
    const real = fs.realpathSync(f), realBase = fs.realpathSync(base);
    if (!real.startsWith(realBase + path.sep)) return null;
  } catch { return f; } // missing file: sendMedia answers 404 with the fix-it message
  return f;
}

// Report body media (renderer): ![caption](file.mp4) becomes an inline player at full width (controls, no autoplay,
// the first frame as poster via #t=0.1); an image alone in a paragraph with a caption becomes a figure with it.
// templates/report/media.js adds the lightbox and the missing-file message.
const attr = (s) => String(s).replace(/&(?!(amp|lt|gt|quot|#\d+);)/g, '&amp;').replace(/"/g, '&quot;');
export function mediaHtml(html) {
  html = html.replace(/<p>\s*<img src="([^"]+)" alt="([^"]*)"(?: title="[^"]*")?\s*\/?>\s*<\/p>/g, (all, src, alt) => {
    if (isVideo(src.split(/[?#]/)[0])) return `<figure class="media media-video"><video controls preload="metadata" playsinline src="${attr(src)}#t=0.1" aria-label="${attr(alt || 'video')}"></video>${alt ? `<figcaption>${alt}</figcaption>` : ''}</figure>`;
    // (image layouts) an image alone on its line is always a full-width figure, with or without a caption
    return `<figure class="media media-img"><img src="${src}" alt="${alt}">${alt ? `<figcaption>${alt}</figcaption>` : ''}</figure>`;
  });
  // a video inline in text (not alone in its paragraph): still a player, no caption
  html = html.replace(/<img src="([^"]+\.(?:mp4|m4v|webm|mov))" alt="([^"]*)"(?: title="[^"]*")?\s*\/?>/gi, (_, src, alt) => `<video class="media-inline" controls preload="metadata" playsinline src="${attr(src)}#t=0.1" aria-label="${attr(alt || 'video')}"></video>`);
  // (image layouts) every other image sits in a sentence, a list item or a table cell: a small preview
  return html.replace(/(<figure class="media media-img">)?<img src="/g, (all, fig) => (fig ? all : '<img class="mprev" src="'));
}

// ---------- image layouts: ```images pair | gallery | collapsed ----------
// The fence body is plain Markdown images (![label](file.png)), so the file still reads well on GitHub.
//   pair       2 images side by side, the label above each (before -> after); stacks on a phone
//   gallery    a wrapping row of thumbnails, the label under each
//   collapsed  an "N images" strip, closed until the reader opens it (text after the word = its title)
// Every image opens the shared viewer (templates/report/media.js). Throws a fix-it Error on a bad block.
const IMG_MD = /!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
const escH = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export const IMAGE_LAYOUTS = ['pair', 'gallery', 'collapsed'];
export function imagesBlock(layout, title, body) {
  if (!IMAGE_LAYOUTS.includes(layout)) throw new Error(`unknown layout "${layout || ''}": write \`\`\`images pair, \`\`\`images gallery or \`\`\`images collapsed`);
  const items = [...String(body).matchAll(IMG_MD)].map((m) => ({ alt: m[1].trim(), src: m[2] }));
  if (!items.length) throw new Error('no images inside: put one ![label](file.png) per line');
  if (layout === 'pair' && items.length !== 2) throw new Error(`a pair needs exactly 2 images (found ${items.length}): use \`\`\`images gallery for more`);
  const fig = (it, capFirst) => {
    const cap = it.alt ? `<figcaption>${escH(it.alt)}</figcaption>` : '';
    const node = isVideo(it.src.split(/[?#]/)[0])
      ? `<video class="mimg" controls preload="metadata" playsinline src="${escH(it.src)}#t=0.1" aria-label="${escH(it.alt || 'video')}"></video>`
      : `<img class="mimg" loading="lazy" src="${escH(it.src)}" alt="${escH(it.alt)}">`;
    return `<figure class="mfig">${capFirst ? cap + node : node + cap}</figure>`;
  };
  if (layout === 'pair') return `<div class="imgs imgs-pair">${items.map((it) => fig(it, true)).join('')}</div>`;
  const row = `<div class="imgs imgs-gallery">${items.map((it) => fig(it, false)).join('')}</div>`;
  if (layout === 'gallery') return row;
  const n = `${items.length} image${items.length === 1 ? '' : 's'}`;
  return `<details class="imgs-collapsed"><summary><b>${n}</b>${title ? `<span>${escH(title)}</span>` : ''}</summary>${row}</details>`;
}

// Pixel size of a PNG, GIF, JPEG or WebP file from its header ({w, h}); null when unknown. Used by the lint.
export function imageSize(file) {
  let b;
  try { const fd = fs.openSync(file, 'r'); b = Buffer.alloc(256 * 1024); const n = fs.readSync(fd, b, 0, b.length, 0); fs.closeSync(fd); b = b.subarray(0, n); } catch { return null; }
  if (b.length < 30) return null;
  if (b.readUInt32BE(0) === 0x89504e47) return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
  if (b.toString('latin1', 0, 3) === 'GIF') return { w: b.readUInt16LE(6), h: b.readUInt16LE(8) };
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') {
    const k = b.toString('latin1', 12, 16);
    if (k === 'VP8X') return { w: 1 + b.readUIntLE(24, 3), h: 1 + b.readUIntLE(27, 3) };
    if (k === 'VP8 ') return { w: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff };
    if (k === 'VP8L') { const v = b.readUInt32LE(21); return { w: 1 + (v & 0x3fff), h: 1 + ((v >> 14) & 0x3fff) }; }
    return null;
  }
  if (b[0] === 0xff && b[1] === 0xd8) {
    for (let i = 2; i + 9 < b.length;) {
      if (b[i] !== 0xff) { i++; continue; }
      const m = b[i + 1];
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { w: b.readUInt16BE(i + 7), h: b.readUInt16BE(i + 5) };
      if (m === 0xd8 || (m >= 0xd0 && m <= 0xd7) || m === 0x01 || m === 0xff) { i += m === 0xff ? 1 : 2; continue; }
      i += 2 + b.readUInt16BE(i + 2);
    }
  }
  return null;
}

// Lines for an agent message: the absolute path of every file on the given messages (agents can open images).
export function fileLines(reportDir, messages) {
  const out = [];
  for (const m of messages || []) for (const f of m.files || []) out.push(`  ${f.name}: ${path.join(reportDir, f.path)}`);
  return out.length ? ['Attached files (open them to see):', ...out] : [];
}
