#!/usr/bin/env node
// Run every *.e2e.mjs in this folder one after another and print the counts.
//   pnpm e2e                 all files
//   pnpm e2e -- fork edit    only files whose name contains one of the words
// Each file is its own process; PLAYWRIGHT=<path> in the env still picks the Playwright copy.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));
const words = process.argv.slice(2).filter((a) => a !== '--');
const files = fs.readdirSync(dir).filter((f) => f.endsWith('.e2e.mjs')).filter((f) => !words.length || words.some((w) => f.includes(w))).sort();
const results = [];
for (const f of files) {
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [path.join(dir, f)], { stdio: 'inherit', env: process.env });
  results.push({ f, ok: r.status === 0, s: Math.round((Date.now() - t0) / 1000) });
}
console.log('\n' + results.map((r) => `${r.ok ? 'PASS' : 'FAIL'}  ${r.f}  (${r.s}s)`).join('\n'));
const failed = results.filter((r) => !r.ok).length;
console.log(`\ne2e files: ${results.length}, passed: ${results.length - failed}, failed: ${failed}`);
process.exit(failed ? 1 : 0);
