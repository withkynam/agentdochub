#!/usr/bin/env node
// Render a Markdown report to one self-contained HTML page.
// Usage: node render-report.mjs <report.md> [-o out.html]
import fs from 'node:fs';
import path from 'node:path';
import { renderReport, lintReport } from './report-lib.mjs';

const args = process.argv.slice(2);
const src = args.find((a) => !a.startsWith('-') && args[args.indexOf(a) - 1] !== '-o');
if (!src) {
  console.error('usage: render-report.mjs <report.md> [-o out.html] [--inline-libs]');
  process.exit(2);
}
const oi = args.indexOf('-o');
const out = oi >= 0 ? args[oi + 1] : src.replace(/\.md$/i, '') + '.html';
const md = fs.readFileSync(src, 'utf8');
for (const w of lintReport(md, { dir: path.dirname(path.resolve(src)) })) console.warn(`lint ${src}:${w.line}: ${w.msg}`);
try {
  fs.writeFileSync(out, renderReport(md, { strict: true, inline: args.includes('--inline-libs') }));
} catch (e) {
  console.error(`render failed:\n${e.message}`);
  process.exit(1);
}
console.log(`wrote ${out}`);
