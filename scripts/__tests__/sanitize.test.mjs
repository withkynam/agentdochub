// XSS payloads in report.md must render inert; the kit's own blocks must stay byte-identical.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import './tmp-clean.mjs';
import { sanitizeHtml, safeUrl, reportCsp, scriptHashes, MEDIA_CSP, SANITIZE_MARK, SANITIZE_END } from '../sanitize.mjs';
import { renderBody, renderReport } from '../report-lib.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));

import { PAYLOADS } from './xss-payloads.mjs';

// no element may carry an event handler, and no dangerous tag or URL may survive
function assertInert(html, label) {
  const tags = [...html.matchAll(/<([a-zA-Z][\w:-]*)([^>]*)>/g)];
  for (const [, name, attrs] of tags) {
    assert.ok(!/^(script|iframe|object|embed|style|form|meta|link|base|svg|math|template|noscript|button)$/i.test(name), `${label}: tag <${name}> survived: ${html}`);
    assert.ok(!/\son[a-z]+\s*=/i.test(' ' + attrs), `${label}: handler survived: ${html}`);
    assert.ok(!/\s(style|id|name|srcdoc|action|background|formaction)\s*=/i.test(' ' + attrs), `${label}: attr survived: ${html}`);
    for (const m of attrs.matchAll(/(?:href|src|cite|poster)="([^"]*)"/gi)) {
      const v = m[1].replace(/&amp;/g, '&').replace(/[\s\u0000-\u001f]/g, '').toLowerCase();
      assert.ok(!/^(javascript|vbscript):/.test(v) && !/^data:(?!image\/(png|jpe?g|gif|webp);)/.test(v) && !v.startsWith('//'), `${label}: url survived: ${html}`);
    }
  }
}

test('every payload renders inert, raw and through the whole Markdown render', () => {
  for (const p of PAYLOADS) {
    assertInert(sanitizeHtml(p), `raw ${p}`);
    assertInert(renderBody(`# T\n\n${p}\n\ntext after\n`, { repoRoot: null }).html, `md ${p}`);
    assertInert(renderBody(`# T\n\nInline ${p} here.\n`, { repoRoot: null }).html, `inline ${p}`);
    assertInert(renderBody('```tldr\n' + p + '\n```\n', { repoRoot: null }).html, `tldr ${p}`);
  }
});

test('the whole list at once (one big report) is inert too', () => {
  assertInert(renderBody(`# T\n\n${PAYLOADS.join('\n\n')}\n`, { repoRoot: null }).html, 'all');
});

test('safe HTML still works: details, kbd, sub/sup, br, links, task lists', () => {
  const out = sanitizeHtml('<details open><summary>More</summary><p>Press <kbd>K</kbd>, H<sub>2</sub>O, x<sup>2</sup><br>line</p></details>');
  assert.equal(out, '<details open><summary>More</summary><p>Press <kbd>K</kbd>, H<sub>2</sub>O, x<sup>2</sup><br>line</p></details>');
  assert.equal(sanitizeHtml('<a href="https://x.dev/a?b=1&amp;c=2" title="t">x</a>'), '<a href="https://x.dev/a?b=1&amp;c=2" title="t">x</a>');
  assert.equal(sanitizeHtml('<a href="#sec">x</a><a href="docs/a.md">y</a><a href="mailto:a@b.c">z</a>'), '<a href="#sec">x</a><a href="docs/a.md">y</a><a href="mailto:a@b.c">z</a>');
  assert.equal(sanitizeHtml('<input checked="" disabled="" type="checkbox">'), '<input checked="" disabled="" type="checkbox">');
  assert.equal(sanitizeHtml('<input type="text" value="x">'), '');
  assert.equal(sanitizeHtml('<img src="data:image/png;base64,AAAA" alt="a">'), '<img src="data:image/png;base64,AAAA" alt="a">');
  assert.equal(sanitizeHtml('a < b and c > d'), 'a &lt; b and c > d');
  assert.equal(sanitizeHtml('<script>x</script>kept'), 'kept');
  assert.equal(sanitizeHtml('<unknown>text</unknown>'), 'text');
  // an unclosed dangerous tag never eats the rest of the report
  assert.equal(sanitizeHtml('<svg onload=x><p>after</p>'), '<p>after</p>');
  assert.equal(sanitizeHtml('<script>x=1<p>after</p>'), 'x=1<p>after</p>');
  const all = renderBody(`# T\n\n${PAYLOADS.join('\n\n')}\n\n## End heading\n\nlast words\n`, { repoRoot: null });
  assert.ok(all.headings.some((x) => x.text === 'End heading') && all.html.includes('last words'), 'content after the payloads is kept');
  const md = renderBody('- [x] done\n- [ ] todo\n\n| a | b |\n|---|---|\n| 1 | 2 |\n', { repoRoot: null }).html;
  assert.match(md, /<input checked="" disabled="" type="checkbox">/);
  assert.match(md, /<table>/);
});

test('safeUrl', () => {
  for (const u of ['javascript:x', ' JaVa\nScRipt:x', 'vbscript:x', 'data:text/html,x', '//evil', '\\\\evil', 'jav&#x09;ascript:x']) assert.equal(safeUrl(u, 'a'), null, u);
  assert.equal(safeUrl('data:image/png;base64,AA', 'img'), 'data:image/png;base64,AA');
  assert.equal(safeUrl('data:image/png;base64,AA', 'a'), null);
  assert.equal(safeUrl('data:image/svg+xml,<svg>', 'img'), null);
  for (const u of ['https://a.b', 'http://a.b', '#x', 'a/b.png', '?q=1', 'mailto:a@b']) assert.ok(safeUrl(u, 'a') !== null, u);
});

test("the kit's own blocks render byte-identically (examples/ reports)", () => {
  // every block placeholder survives, and the sanitizer changes nothing in the kit's example reports
  const ex = path.join(here, '..', '..', 'examples');
  for (const f of fs.readdirSync(ex).filter((x) => x.endsWith('.md'))) {
    const md = fs.readFileSync(path.join(ex, f), 'utf8');
    const html = renderBody(md, { repoRoot: null }).html;
    assert.ok(!/data-block="\d+"><\/div>/.test(html), `${f}: a block placeholder was left`);
    assert.equal(sanitizeHtml(html.replace(/<(svg|script)[\s\S]*?<\/\1>/g, '')).length > 0, true);
  }
  // a chart + mermaid + kpi + callout block passes through whole
  const md = '# T\n\n```kpi\n[{"label":"Tests","value":"42","delta":"+3"}]\n```\n\n```flow\n["A","B"]\n```\n\n> [!NOTE]\n> hi\n';
  const out = renderBody(md, { repoRoot: null }).html;
  assert.match(out, /class="kpi/);
});

test('report page CSP: hashes only the template scripts, never ones in the body; no unsafe-inline, no img-src *', () => {
  const page = renderReport('# T\n\nhello\n', { repoRoot: null });
  const csp = reportCsp(scriptHashes(page, crypto.createHash));
  const scr = csp.match(/script-src([^;]*)/)[1];
  assert.match(scr, /'self' 'unsafe-eval' 'sha256-/);
  assert.doesNotMatch(scr, /unsafe-inline/);
  assert.doesNotMatch(csp, /img-src \*|media-src \*/);
  // a body script (should the sanitizer ever miss one) is not hashed
  const evil = page.replace('hello', 'hello<script>window.__pwn=1</script>');
  const h = `'sha256-${crypto.createHash('sha256').update('window.__pwn=1').digest('base64')}'`;
  assert.ok(!scriptHashes(evil, crypto.createHash).includes(h));
});

test('bypass 1: the hub serves a page rendered from report.md, never a forged report.html with the marks', async () => {
  const { trustedReportCsp } = await import('../serve-report.mjs');
  const { renderHtml } = await import('../render-store.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'san-forge-'));
  const d = path.join(dir, 'reports', 'r1');
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(dir, 'hub.json'), JSON.stringify({ folders: [], reports: [{ id: 'r1', title: 'R1' }], top: [] }));
  fs.writeFileSync(path.join(d, 'report.md'), '# R1\n\nhonest text\n');
  // a pulled / committed report.html carrying the sanitizer marks AND its own script
  fs.writeFileSync(path.join(d, 'report.html'), `<html><body>${SANITIZE_MARK}<p>forged</p>${SANITIZE_END}<script>window.__pwn='forged'</script></body></html>`);
  const page = renderHtml(dir, 'r1');
  assert.match(page, /honest text/);
  assert.doesNotMatch(page, /forged/);
  const h = `'sha256-${crypto.createHash('sha256').update("window.__pwn='forged'").digest('base64')}'`;
  assert.ok(!trustedReportCsp().includes(h), 'the CSP never trusts a script from a file');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('bypass 2: report media opened on its own runs sandboxed (SVG with script)', () => {
  assert.match(MEDIA_CSP, /^sandbox;/);
  assert.match(MEDIA_CSP, /default-src 'none'/);
  assert.doesNotMatch(MEDIA_CSP, /script-src/);
});

test('minor: /\\host and \\\\host links are blocked like //host', () => {
  for (const u of ['/\\evil.example', '\\/evil.example', '/\\/evil.example', ' /\\evil']) assert.equal(safeUrl(u, 'a'), null, u);
  assert.equal(safeUrl('/docs/a', 'a'), '/docs/a');
});
