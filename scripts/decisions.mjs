#!/usr/bin/env node
// Agent side of decision cards.
//   node decisions.mjs list <hub id | report folder | report.md> [--json]
// Prints each decision: question, options, the recommendation, and what the user chose (or "not decided").
import fs from 'node:fs';
import path from 'node:path';
import { paths } from './hub-store.mjs';
import { decisionOptions, decisionId } from './blocks-more.mjs';
import { isMain } from './is-main.mjs';

function locate(target) {
  if (fs.existsSync(target) && fs.statSync(target).isDirectory()) return { md: path.join(target, 'report.md'), state: path.join(target, 'decisions.json') };
  if (fs.existsSync(target)) {
    const base = target.replace(/\.md$/i, '');
    return { md: target, state: path.basename(base) === 'report' ? path.join(path.dirname(target), 'decisions.json') : `${base}.decisions.json` };
  }
  const d = paths().report(target);
  return { md: path.join(d, 'report.md'), state: path.join(d, 'decisions.json') };
}

export function listDecisions(target) {
  const { md, state } = locate(target);
  const text = fs.readFileSync(md, 'utf8');
  let st = {};
  try { st = JSON.parse(fs.readFileSync(state, 'utf8')).decisions || {}; } catch {}
  return [...text.matchAll(/^```decision[^\n]*\n([\s\S]*?)^```/gm)].map((m, n) => {
    const spec = JSON.parse(m[1]), id = decisionId(spec, n + 1), opts = decisionOptions(spec);
    const rec = opts.find((o) => o.id === spec.recommended || o.label === spec.recommended);
    const s = st[id], chosen = s && s.choice ? opts.find((o) => o.id === s.choice) : null;
    return { id, question: spec.question, options: opts.map((o) => o.label), recommended: rec ? rec.label : null, chosen: s && s.action === 'ignore' ? '(ignored)' : s && s.action === 'edit' ? `(own answer) ${s.text}` : chosen ? chosen.label + (s.action === 'approve' ? ' (approved)' : '') : null, at: s ? s.at : null };
  });
}

if (isMain(import.meta.url)) {
  const [cmd, target, flag] = process.argv.slice(2);
  if (cmd !== 'list' || !target) {
    console.error('usage: decisions.mjs list <hub id | report folder | report.md> [--json]');
    process.exit(2);
  }
  try {
    const ds = listDecisions(target);
    if (flag === '--json') console.log(JSON.stringify(ds, null, 2));
    else if (!ds.length) console.log('No decision cards in this report.');
    else for (const d of ds) console.log(`[${d.id}] ${d.question}\n  options: ${d.options.join(' | ')}\n  recommended: ${d.recommended || '-'}\n  chosen: ${d.chosen ? `${d.chosen} (${d.at})` : 'not decided'}\n`);
  } catch (e) {
    console.error(e.message);
    process.exit(2);
  }
}
