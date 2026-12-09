// Tab icons: the logo for the hub, a report's own emoji / colour icon for its page, PNG copies for old browsers and phones.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import './tmp-clean.mjs'; // removes this run's temp dirs on exit
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { iconSvg, logoSvg, iconRoute, writeIcons, ICON_LINKS } from '../favicon.mjs';

const T = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'templates');
const pngSize = (b) => (b.subarray(1, 4).toString() === 'PNG' ? [b.readUInt32BE(16), b.readUInt32BE(20)] : null);
function ask(name, report, method = 'GET') {
  const out = { head: null, body: null };
  const hit = iconRoute({ method }, { writeHead: (c, h) => { out.head = { code: c, ...h }; }, end: (b) => { out.body = b; } }, name, report);
  return { hit, ...out };
}

test('logo: a small SVG that works on light and dark tab bars', () => {
  const svg = logoSvg();
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 32 32">/);
  assert.match(svg, /prefers-color-scheme:dark/);
  assert.ok(svg.length < 1200, 'stays tiny');
  assert.doesNotMatch(svg, /<script|href=/);
});

test('iconSvg: no icon = the logo, emoji = that emoji, colour = a tile with the first letter', () => {
  assert.equal(iconSvg('', 'Plan'), logoSvg());
  assert.equal(iconSvg(null), logoSvg());
  assert.match(iconSvg('📊', 'Plan'), />📊<\/text>/);
  const tile = iconSvg('#1f8a5b', '  release plan');
  assert.match(tile, /fill="#1f8a5b"/);
  assert.match(tile, />R<\/text>/);
  assert.match(iconSvg('#1f8a5b', '!!!'), />•<\/text>/);
});

test('iconSvg: an icon value can never break out of the SVG', () => {
  const svg = iconSvg('<x>&"\'', 't');
  assert.doesNotMatch(svg.replace(/^<svg[^>]*>/, '').replace(/<\/?text[^>]*>|<\/svg>/g, ''), /[<>"']/);
});

test('iconRoute: every icon name answers, anything else is left alone', () => {
  const svg = ask('favicon.svg');
  assert.equal(svg.hit, true);
  assert.equal(svg.head.code, 200);
  assert.match(svg.head['content-type'], /^image\/svg\+xml/);
  assert.equal(String(svg.body), logoSvg());
  assert.match(String(ask('favicon.svg', { icon: '🚀', title: 'x' }).body), /🚀/);
  assert.equal(String(ask('favicon.svg', { title: 'no icon' }).body), logoSvg());
  for (const n of ['favicon-32.png', 'favicon.ico']) { const r = ask(n); assert.equal(r.head['content-type'], 'image/png'); assert.deepEqual(pngSize(r.body), [32, 32]); }
  for (const n of ['apple-touch-icon.png', 'apple-touch-icon-precomposed.png']) assert.deepEqual(pngSize(ask(n, { icon: '🚀' }).body), [180, 180]);
  assert.equal(ask('favicon.svg', null, 'HEAD').body, undefined);
  for (const n of ['', 'comments', 'favicon.svg/x', '../favicon.svg', 'logo.svg']) assert.equal(ask(n).hit, false, n);
  // names every object inherits are not icons (they used to answer with the PNG)
  for (const n of ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf', '__defineGetter__']) { const r = ask(n, { icon: '🚀' }); assert.equal(r.hit, false, n); assert.equal(r.head, null, n); }
  assert.equal(ask('favicon.svg', null, 'POST').hit, false);
});

test('page heads: the hub and the report template link the icons with relative paths', () => {
  for (const f of ['hub.html', 'report.html']) assert.ok(fs.readFileSync(path.join(T, f), 'utf8').includes(ICON_LINKS), f);
  assert.doesNotMatch(ICON_LINKS, /href="\//);
});

test('writeIcons: a static copy gets the same three files', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'favicon-'));
  try {
    writeIcons(d, { icon: '📊', title: 'x' });
    assert.match(fs.readFileSync(path.join(d, 'favicon.svg'), 'utf8'), /📊/);
    assert.deepEqual(pngSize(fs.readFileSync(path.join(d, 'favicon-32.png'))), [32, 32]);
    assert.deepEqual(pngSize(fs.readFileSync(path.join(d, 'apple-touch-icon.png'))), [180, 180]);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});
