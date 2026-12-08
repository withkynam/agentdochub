// No browser alert/confirm/prompt anywhere in the hub, the report page or the Pages app: every question is an
// inline confirm/input and every notice a toast (templates/inline-ui.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..', '..');
// TEMPORARY ratchet: report.html keeps its calls until the report split merges (the code moves to templates/report/).
// Lower it only; 0 = no exception.
const ALLOW = { 'templates/report.html': 8 };

// window.confirm( / win.prompt( / globalThis.alert( ... or a bare confirm( that is not a method (x.confirm) or a name part
const RE = /(?:\b(?:window|win|globalThis|self|top|parent)\s*\.\s*(?:alert|confirm|prompt)\s*\()|(?:(?<![\w$.])(?:alert|confirm|prompt)\s*\()/g;
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1'); // comments out

function files(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['__tests__', 'vendor', 'node_modules', 'fixtures'].includes(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) files(p, out);
    else if (/\.(m?js|html)$/.test(e.name)) out.push(p);
  }
  return out;
}

export function scan() {
  const hits = {};
  for (const f of [...files(path.join(root, 'templates')), ...files(path.join(root, 'scripts'))]) {
    const rel = path.relative(root, f).split(path.sep).join('/');
    const lines = strip(fs.readFileSync(f, 'utf8')).split('\n');
    lines.forEach((l, i) => { for (const m of l.matchAll(RE)) (hits[rel] = hits[rel] || []).push(`${rel}:${i + 1}: ${m[0]}`); });
  }
  return hits;
}

test('no-dialogs: no alert/confirm/prompt in templates/ or scripts/ (tests excluded)', () => {
  const hits = scan(), bad = [];
  for (const [f, list] of Object.entries(hits)) if (list.length > (ALLOW[f] || 0)) bad.push(...list);
  assert.deepEqual(bad, [], `browser dialogs found; use InlineUI.confirm / InlineUI.input / toast:\n${bad.join('\n')}`);
  for (const [f, n] of Object.entries(ALLOW)) assert.ok((hits[f] || []).length <= n, `${f}: ratchet ${n}`);
});

test('no-dialogs: the scanner catches every form it must (self-test)', () => {
  const t = (s) => [...strip(s).matchAll(RE)].length;
  assert.equal(t("if(confirm('x'))a()"), 1);
  assert.equal(t('window.alert(1)'), 1);
  assert.equal(t('const t = win.prompt("p")'), 1);
  assert.equal(t('globalThis.confirm ( "x" )'), 1);
  assert.equal(t('InlineUI.confirm(host,{})'), 0);
  assert.equal(t('UI.confirm(bar)'), 0);
  assert.equal(t('function confirmInline(h){}'), 0);
  assert.equal(t('// confirm(x) in a comment'), 0);
  assert.equal(t('needsConfirm&&x'), 0);
});
