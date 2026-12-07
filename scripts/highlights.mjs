#!/usr/bin/env node
// Agent side of report highlights.
//   node highlights.mjs list    <highlights.json> [--color yellow|green|blue|pink|purple] [--all]   (report order, by section)
//   node highlights.mjs remove  <highlights.json> <id>    (soft: kept in the file and the log)
//   node highlights.mjs restore <highlights.json> <id>
import fs from 'node:fs';
import path from 'node:path';
import { load, applyToFile, ordered, COLORS } from './highlights-store.mjs';
import { renderBody } from './report-lib.mjs';
import { isMain } from './is-main.mjs';

const one = (s, n) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };

// report.md next to the highlights file: hub layout (report.md) or single file (<name>.md)
export function reportOutline(file) {
  for (const f of [path.join(path.dirname(file), 'report.md'), file.replace(/\.highlights\.json$/, '.md')]) {
    let md;
    try { md = fs.readFileSync(f, 'utf8'); } catch { continue; }
    let headings = [];
    try { headings = renderBody(md.replace(/^---\n[\s\S]*?\n---\n/, ''), { repoRoot: null }).headings; } catch {}
    return { md, headings };
  }
  return { md: '', headings: [] };
}

// Lines for `list`, grouped by outline section.
export function listLines(file, { color, all = false } = {}) {
  if (color && !COLORS.includes(color)) throw new Error(`color must be one of ${COLORS.join(', ')}`);
  const { md, headings } = reportOutline(file);
  const hs = ordered(load(file).highlights.filter((h) => (all || !h.deleted) && (!color || h.color === color)), md, headings.map((h) => h.id));
  if (!hs.length) return [color ? `No ${color} highlights.` : 'No highlights.'];
  const out = [];
  let sec = null;
  for (const h of hs) {
    if (h.anchor.headingId !== sec) {
      sec = h.anchor.headingId;
      const t = headings.find((x) => x.id === sec);
      out.push(`## ${t ? t.text : sec || '(intro)'}  #${sec || '-'}`);
    }
    out.push(`[${h.id}] ${h.color}${h.deleted ? ' (removed)' : ''}${h.threadId ? `  note: thread ${h.threadId}` : ''}${h.context ? `  ${h.context}` : ''}`);
    out.push(`  "${one(h.anchor.quote, 200)}"`);
  }
  return out;
}

if (isMain(import.meta.url)) {
  const [cmd, file, ...rest] = process.argv.slice(2);
  const die = (m) => { console.error(m); process.exit(2); };
  if (!cmd || !file) die('usage: highlights.mjs list|remove|restore <highlights.json> ...');
  try {
    if (cmd === 'list') {
      const ci = rest.indexOf('--color');
      console.log(listLines(file, { color: ci >= 0 ? rest[ci + 1] : null, all: rest.includes('--all') }).join('\n'));
    } else if (cmd === 'remove' || cmd === 'restore') {
      applyToFile(file, { op: cmd, id: rest[0] });
      console.log(`${cmd === 'remove' ? 'removed' : 'restored'} ${rest[0]}`);
    } else die(`unknown command ${cmd}`);
  } catch (e) {
    die(e.message);
  }
}
