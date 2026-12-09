// Image layouts: size by position, ```images pair | gallery | collapsed, links to images, and the image lint.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import './tmp-clean.mjs'; // removes this run's temp dirs on exit
import { fileURLToPath } from 'node:url';
import { renderBody, lintReport, reportTemplate } from '../report-lib.mjs';
import { imagesBlock, imageSize, mediaHtml } from '../attachments.mjs';
import { importImages } from '../hub.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'imglay-'));
// a PNG header is enough for the size reader
function png(file, w, h) {
  const b = Buffer.alloc(64);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20);
  fs.writeFileSync(file, b);
}
const body = (md) => renderBody(md, { repoRoot: null });

test('size by position: alone = full-width figure; sentence, list and table = small preview', () => {
  const { html } = body('# T\n\n![Wide shot](a.png)\n\n![](b.png)\n\nSee ![icon](c.png) in the text.\n\n- item ![li](d.png)\n\n| A | B |\n|---|---|\n| ![cell](e.png) | x |\n');
  assert.match(html, /<figure class="media media-img"><img src="a\.png" alt="Wide shot"><figcaption>Wide shot<\/figcaption><\/figure>/);
  assert.match(html, /<figure class="media media-img"><img src="b\.png" alt=""><\/figure>/, 'no caption: still a full-width figure');
  assert.match(html, /See <img class="mprev" src="c\.png" alt="icon"> in the text/);
  assert.match(html, /<li>item <img class="mprev" src="d\.png" alt="li"><\/li>/);
  assert.match(html, /<td><img class="mprev" src="e\.png" alt="cell"><\/td>/);
  assert.equal(mediaHtml('<p>a <img src="x.png" alt=""> b</p>'), '<p>a <img class="mprev" src="x.png" alt=""> b</p>');
});

test('images pair: 2 figures, label above each; exactly 2 images or a fix-it error', () => {
  const { html, errors } = body('# T\n\n```images pair\n![Before](old.png)\n![After](new.png)\n```\n');
  assert.equal(errors.length, 0);
  assert.match(html, /<div class="imgs imgs-pair"><figure class="mfig"><figcaption>Before<\/figcaption><img class="mimg" loading="lazy" src="old\.png" alt="Before"><\/figure><figure class="mfig"><figcaption>After<\/figcaption><img class="mimg" loading="lazy" src="new\.png" alt="After"><\/figure><\/div>/);
  assert.ok(!/<pre>|<code/.test(html), 'not left as a code block');
  const bad = body('# T\n\n```images pair\n![a](a.png)\n```\n');
  assert.equal(bad.errors.length, 1);
  assert.equal(bad.errors[0].kind, 'images');
  assert.equal(bad.errors[0].line, 3);
  assert.match(bad.errors[0].msg, /exactly 2 images \(found 1\)/);
  assert.match(bad.html, /class="block-err"/);
});

test('images gallery and collapsed: thumbnails; the strip counts the images and is closed', () => {
  const g = body('```images gallery\n![One](1.png)\n![Two](2.png)\n![](3.png)\n```\n').html;
  assert.equal((g.match(/<figure class="mfig">/g) || []).length, 3);
  assert.match(g, /<div class="imgs imgs-gallery"><figure class="mfig"><img class="mimg" loading="lazy" src="1\.png" alt="One"><figcaption>One<\/figcaption><\/figure>/);
  assert.match(g, /<img class="mimg" loading="lazy" src="3\.png" alt=""><\/figure>/, 'no label: no caption');
  const c = body('```images collapsed Old flow screens\n![a](1.png)\n![b](2.png)\n![c](3.png)\n```\n').html;
  assert.match(c, /<details class="imgs-collapsed"><summary><b>3 images<\/b><span>Old flow screens<\/span><\/summary><div class="imgs imgs-gallery">/);
  assert.ok(!/<details[^>]* open/.test(c), 'closed until opened');
  assert.match(imagesBlock('collapsed', '', '![x](1.png)'), /<b>1 image<\/b><\/summary>/);
});

test('images block: bad layout, empty body, and labels are escaped', () => {
  assert.throws(() => imagesBlock('grid', '', '![a](a.png)'), /unknown layout "grid"/);
  assert.throws(() => imagesBlock('', '', '![a](a.png)'), /images pair/);
  assert.throws(() => imagesBlock('gallery', '', 'no pictures here'), /no images inside/);
  const h = imagesBlock('gallery', '', '![<b>x</b> "q"](a.png)');
  assert.ok(!h.includes('<b>x</b>') && h.includes('&lt;b&gt;x&lt;/b&gt; &quot;q&quot;'));
  assert.match(imagesBlock('collapsed', '<i>t</i>', '![a](a.png)'), /<span>&lt;i&gt;t&lt;\/i&gt;<\/span>/);
  // a later block error still names the right line
  const r = body('# T\n\n```images gallery\n![a](1.png)\n![b](2.png)\n![c](3.png)\n![d](4.png)\n![e](5.png)\n```\n\n```kpi\nnot json\n```\n');
  assert.equal(r.errors.length, 1);
  assert.equal(r.errors[0].line, 11);
});

test('a link to a local image is copied into the report like an image; other links are left alone', () => {
  const src = tmp(), rep = tmp();
  png(path.join(src, 'shot one.png'), 10, 10); fs.writeFileSync(path.join(src, 'notes.md'), 'x');
  const md = importImages('See [the shot](shot%20one.png), ![in](shot%20one.png), [notes](notes.md), [web](https://e.com/a.png), [top](#top).', path.join(src, 'r.md'), rep);
  assert.equal(md, 'See [the shot](assets/shot_one.png), ![in](assets/shot_one.png), [notes](notes.md), [web](https://e.com/a.png), [top](#top).');
  assert.ok(fs.existsSync(path.join(rep, 'assets', 'shot_one.png')));
  fs.rmSync(src, { recursive: true, force: true }); fs.rmSync(rep, { recursive: true, force: true });
});

test('imageSize reads PNG, GIF, JPEG and WebP headers', () => {
  const d = tmp();
  png(path.join(d, 'a.png'), 1440, 900);
  assert.deepEqual(imageSize(path.join(d, 'a.png')), { w: 1440, h: 900 });
  const gif = Buffer.alloc(40); gif.write('GIF89a', 0, 'latin1'); gif.writeUInt16LE(320, 6); gif.writeUInt16LE(200, 8);
  fs.writeFileSync(path.join(d, 'a.gif'), gif);
  assert.deepEqual(imageSize(path.join(d, 'a.gif')), { w: 320, h: 200 });
  const jpg = Buffer.alloc(64); Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]).copy(jpg, 0); // SOI + APP0 (16 bytes)
  Buffer.from([0xff, 0xc0, 0x00, 0x11, 0x08, 0x03, 0x4c, 0x01, 0x86]).copy(jpg, 20); // SOF0: 844 high, 390 wide
  fs.writeFileSync(path.join(d, 'a.jpg'), jpg);
  assert.deepEqual(imageSize(path.join(d, 'a.jpg')), { w: 390, h: 844 });
  const webp = Buffer.alloc(40); webp.write('RIFF', 0, 'latin1'); webp.write('WEBPVP8X', 8, 'latin1'); webp.writeUIntLE(799, 24, 3); webp.writeUIntLE(599, 27, 3);
  fs.writeFileSync(path.join(d, 'a.webp'), webp);
  assert.deepEqual(imageSize(path.join(d, 'a.webp')), { w: 800, h: 600 });
  assert.deepEqual(imageSize(path.join(here, '..', '..', 'examples', 'media', 'anim.gif')) && true, true, 'a real GIF');
  assert.equal(imageSize(path.join(d, 'missing.png')), null);
  fs.writeFileSync(path.join(d, 'x.png'), 'not an image at all, just some text in a file');
  assert.equal(imageSize(path.join(d, 'x.png')), null);
  fs.rmSync(d, { recursive: true, force: true });
});

test('lint: a tall or narrow screenshot alone at full width; 4+ images in a row outside a gallery', () => {
  const d = tmp();
  png(path.join(d, 'phone.png'), 390, 844); png(path.join(d, 'wide.png'), 1440, 900); png(path.join(d, 'small.png'), 300, 200);
  const w = lintReport('# T\n\n![Phone](phone.png)\n\n![Wide](wide.png)\n\n![Small](small.png)\n\nText ![p](phone.png) inline.\n\n| a |\n|---|\n| ![p](phone.png) |\n', { dir: d });
  assert.deepEqual(w.map((x) => x.line), [3, 7]);
  assert.match(w[0].msg, /image is tall \(390x844\) but sits alone at full width/);
  assert.match(w[1].msg, /image is narrow \(300x200\)/);
  // without a folder the size is unknown: no size warning, never a crash
  assert.equal(lintReport('![Phone](phone.png)\n', {}).length, 0);
  assert.equal(lintReport('![Phone](https://e.com/phone.png)\n', { dir: d }).length, 0);
  // 4 in a row (own lines, or one line)
  const four = '# T\n\n![a](wide.png)\n\n![b](wide.png)\n\n![c](wide.png)\n\n![d](wide.png)\n';
  const r = lintReport(four, { dir: d });
  assert.equal(r.length, 1);
  assert.equal(r[0].line, 3);
  assert.match(r[0].msg, /4 images in a row: put them in an ```images gallery block/);
  assert.equal(lintReport('![a](1.png) ![b](2.png) ![c](3.png) ![d](4.png) ![e](5.png)\n').length, 1);
  // 3 are fine; text between breaks the run; a gallery, a collapsed strip and <details> are fine
  assert.equal(lintReport('![a](wide.png)\n\n![b](wide.png)\n\n![c](wide.png)\n', { dir: d }).length, 0);
  assert.equal(lintReport('![a](wide.png)\n\n![b](wide.png)\n\nSome words.\n\n![c](wide.png)\n\n![d](wide.png)\n', { dir: d }).length, 0);
  assert.equal(lintReport('```images gallery\n![a](phone.png)\n![b](phone.png)\n![c](phone.png)\n![d](phone.png)\n```\n', { dir: d }).length, 0);
  assert.equal(lintReport('<details>\n<summary>x</summary>\n\n![a](phone.png)\n\n</details>\n', { dir: d }).length, 0);
  fs.rmSync(d, { recursive: true, force: true });
});

test('the page ships the layout styles and one viewer for everything', () => {
  const tpl = reportTemplate();
  assert.match(tpl, /main\.doc img\.mprev,main\.doc :is\(td,th,li\) img\{[^}]*max-height:96px/);
  assert.match(tpl, /main\.doc \.imgs-pair\{display:grid;grid-template-columns:minmax\(0,1fr\) minmax\(0,1fr\)/);
  assert.match(tpl, /@media \(max-width:600px\)\{main\.doc \.imgs-pair\{grid-template-columns:minmax\(0,1fr\)/, 'the pair stacks on a phone');
  assert.match(tpl, /main\.doc \.imgs-gallery\{display:flex;flex-wrap:wrap/);
  assert.match(tpl, /details\.imgs-collapsed>summary::after\{content:"▸"/);
  // one list: body images + image links + comment attachments; comment thumbnails use it too
  assert.match(tpl, /function bodyNodes\(\)\{[^\n]*\$\$\('img,video,a\[href\]',doc\)/);
  assert.match(tpl, /b\._mi=\{src:f\.path,name:f\.name,video:isVid\(f\.path\)\};b\.onclick=function\(\)\{openAt\(b\)\}/);
  assert.match(tpl, /n\.classList\.add\('mlink'\);n\.addEventListener\('click',function\(e\)\{e\.preventDefault\(\);openAt\(n\)\}\)/);
  // phone: the caption strip must not swallow taps on the ‹ › buttons under it
  assert.match(tpl, /#mlb \.mcap\{[^}]*pointer-events:none\}/);
  // closing restores the scroll position; the viewer never opens a tab
  assert.match(tpl, /window\.scrollTo\(\{left:pos\.x,top:pos\.y,behavior:'instant'\}\)/);
  const mediaJs = fs.readFileSync(path.join(here, '..', '..', 'templates', 'report', 'media.js'), 'utf8');
  assert.ok(!/window\.open\(/.test(mediaJs), 'media.js never opens a window');
});
