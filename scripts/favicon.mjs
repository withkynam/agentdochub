// Browser-tab icons for the hub and every report page.
//   hub and reports without an icon: the logo (templates/logo.svg; a speech bubble holding a rising bar chart)
//   a report with an emoji icon: that emoji; with a colour icon: a tile in that colour with the title's first letter
// Routes (the same names at the hub root, under /r/<id>/, and in single-report mode, so page heads use relative links):
//   favicon.svg            the icon as SVG (modern browsers)
//   favicon-32.png, favicon.ico   the logo as a 32 px PNG (browsers without SVG tab icons; /favicon.ico is asked for unprompted)
//   apple-touch-icon.png   the logo as a 180 px PNG (phone home screen)
// The two PNGs are logo.svg at 32 px and logo-touch.svg at 180 px, drawn by a browser; redraw both when the logo changes.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const T = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'templates');
const read = (f) => fs.readFileSync(path.join(T, f));
const xml = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// The <head> lines every page carries. Relative on purpose: they work at /, at /r/<id>/ and on a static copy.
export const ICON_LINKS = '<link rel="icon" href="favicon-32.png" sizes="32x32" type="image/png"><link rel="icon" href="favicon.svg" type="image/svg+xml"><link rel="apple-touch-icon" href="apple-touch-icon.png">';

export const logoSvg = () => read('logo.svg').toString('utf8');

// icon = what the hub stores for a tab: an emoji, "#rrggbb", or nothing.
export function iconSvg(icon, title = '') {
  const v = String(icon || '').trim();
  if (!v) return logoSvg();
  if (/^#[0-9a-f]{6}$/i.test(v)) {
    const letter = (String(title).match(/[A-Za-z0-9]/) || ['•'])[0].toUpperCase();
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect x="2" y="2" width="28" height="28" rx="7" fill="${v}"/><text x="16" y="17" font-family="system-ui,-apple-system,Segoe UI,sans-serif" font-size="18" font-weight="700" fill="#fff" text-anchor="middle" dominant-baseline="central">${xml(letter)}</text></svg>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><text x="16" y="17.5" font-size="26" text-anchor="middle" dominant-baseline="central">${xml(v)}</text></svg>`;
}

// no prototype: "constructor", "__proto__", "toString" are not icon names
const NAMES = { __proto__: null, 'favicon.svg': 'svg', 'favicon-32.png': 'p32', 'favicon.ico': 'p32', 'apple-touch-icon.png': 'p180', 'apple-touch-icon-precomposed.png': 'p180' };

// Answers an icon request and returns true; false when `name` is not an icon file.
// report = {icon, title} for a report page, nothing for the hub. no-cache: a changed tab icon shows on the next load.
export function iconRoute(req, res, name, report) {
  const kind = Object.hasOwn(NAMES, name) ? NAMES[name] : null;
  if (!kind || (req.method !== 'GET' && req.method !== 'HEAD')) return false;
  const body = kind === 'svg' ? Buffer.from(report ? iconSvg(report.icon, report.title) : logoSvg()) : read(kind === 'p32' ? 'logo-32.png' : 'logo-180.png');
  res.writeHead(200, { 'content-type': kind === 'svg' ? 'image/svg+xml; charset=utf-8' : 'image/png', 'content-length': body.length, 'cache-control': kind === 'svg' ? 'no-cache' : 'max-age=86400' });
  res.end(req.method === 'HEAD' ? undefined : body);
  return true;
}

// The same files for a static copy of the hub (pages.mjs): written next to a page.
export function writeIcons(dir, report) {
  fs.writeFileSync(path.join(dir, 'favicon.svg'), report ? iconSvg(report.icon, report.title) : logoSvg());
  fs.writeFileSync(path.join(dir, 'favicon-32.png'), read('logo-32.png'));
  fs.writeFileSync(path.join(dir, 'apple-touch-icon.png'), read('logo-180.png'));
}
