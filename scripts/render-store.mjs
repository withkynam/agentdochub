// Render a report of the store to its page, from report.md (pure: writes nothing). The hub, the Pages export and
// `hub.mjs update` all use THIS; a report.html file is never served or published as-is, because it may come from a
// teammate's commit or an older kit (see sanitize.mjs). Kept out of hub.mjs (a CLI with top-level await) so
// pages.mjs / serve-report.mjs can import it without an import cycle.
import fs from 'node:fs';
import path from 'node:path';
import { paths, loadHub } from './hub-store.mjs';
import { renderReport, renderSince } from './report-lib.mjs';
import { sinceFromDir } from './blocks-more.mjs';

export function stampFor(dir, id) {
  const d = paths(dir).report(id);
  let meta = {};
  try { meta = JSON.parse(fs.readFileSync(path.join(d, 'meta.json'), 'utf8')); } catch {}
  const src = meta.source ? loadHub(dir).reports.find((r) => r.id === meta.source) : null;
  return { author: meta.author, created: meta.created, follows: src ? { id: src.id, title: src.title } : null };
}

export function renderHtml(dir, id) {
  const d = paths(dir).report(id);
  const md = fs.readFileSync(path.join(d, 'report.md'), 'utf8');
  // "Since last report" is recomputed on every render, so later ticks/decisions on the source show up.
  let since = '';
  const st = stampFor(dir, id);
  if (st.follows && fs.existsSync(path.join(paths(dir).report(st.follows.id), 'report.md'))) since = renderSince(sinceFromDir(paths(dir).report(st.follows.id), md), st.follows.title);
  return renderReport(md, { strict: true, stamp: st, since, displayTitle: (loadHub(dir).reports.find((r) => r.id === id) || {}).title || '' });
}
