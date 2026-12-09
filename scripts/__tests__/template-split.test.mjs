// The report template is a small shell (templates/report.html) plus parts in templates/report/*.
// Guards: every part is included exactly once, nothing is left unexpanded, and the rendered demo report
// has the same inline <script>/<style> statements, in the same order, as the single-file template it replaced.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { renderReport, reportTemplate, reportTemplateFiles } from '../report-lib.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const SKILL = path.join(here, '..', '..');
const SHELL = fs.readFileSync(path.join(SKILL, 'templates', 'report.html'), 'utf8');
const DEMO = fs.readFileSync(path.join(SKILL, 'examples', 'demo-report.md'), 'utf8');
const BASE = '4d75f8bdf'; // last commit with the single-file template

test('template split: every part file is included exactly once and nothing is left unexpanded', () => {
  const parts = fs.readdirSync(path.join(SKILL, 'templates', 'report')).sort();
  const inc = [...SHELL.matchAll(/^<!-- include report\/([\w.-]+) -->$/gm)].map((m) => m[1]);
  assert.deepEqual([...inc].sort(), parts);
  assert.equal(new Set(inc).size, inc.length);
  assert.doesNotMatch(reportTemplate(), /<!-- include /);
  assert.equal(reportTemplateFiles().length, parts.length + 2); // the shell + the shared templates/inline-ui.js (no-dialogs)
});

// inline <script>/<style> text, whitespace-normalised, in document order
const blocks = (html) => [...html.matchAll(/<(script|style)\b[^>]*>([\s\S]*?)<\/\1>/g)].map((m) => m[1] + ':' + m[2].replace(/\s+/g, ' ').trim());

test('template split: rendered demo report has the same inline scripts and styles as the single-file template', (t) => {
  let old;
  try { old = execFileSync('git', ['show', `${BASE}:./templates/report.html`], { cwd: SKILL, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); }
  catch { return t.skip(`base commit ${BASE} not in this checkout`); }
  // Only meaningful while the template is still exactly as split: once anyone edits it, the old file is no reference.
  try {
    const split = execFileSync('git', ['log', '-1', '--format=%H', '--', 'scripts/__tests__/template-split.test.mjs'], { cwd: SKILL, encoding: 'utf8' }).trim();
    if (split) execFileSync('git', ['diff', '--quiet', split, '--', 'templates/report.html', 'templates/report'], { cwd: SKILL });
  } catch { return t.skip('template changed since the split; the before/after check no longer applies'); }
  const now = new Date(0);
  const before = renderReport(DEMO, { now, template: old });
  const after = renderReport(DEMO, { now });
  assert.deepEqual(blocks(after), blocks(before));
  assert.equal(after, before); // byte-identical today; relax to the line above if whitespace ever moves
});
