// Keep comments on their text when a report is edited.
// After every render (hub.mjs update, live re-render) each open/resolved thread is checked against the new text:
//   exact quote found            -> nothing to do (a thread marked detached is re-attached)
//   fuzzy match (>= 0.8, own section preferred, anywhere incl. <details>) -> op 'reanchor' with the new text
//   nothing                      -> op 'detach' once (the page lists it under "N comments lost their place")
// Diagram/chart anchors (block) are left alone: the page finds those by element.
import fs from 'node:fs';
import path from 'node:path';
import { renderBody } from './report-lib.mjs';
import { findAnchor, makeAnchor } from './anchor.mjs';
import { load, applyToFile } from './comments-store.mjs';

const BLOCK = /^<\/?(p|li|ul|ol|td|th|tr|table|thead|tbody|div|section|article|aside|header|footer|figure|figcaption|blockquote|pre|h[1-6]|dt|dd|dl|details|summary|label|br|hr)\b/i;
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'", nbsp: ' ' };
// The report's text as the page sees it (svg, scripts, styles and heading "#" links left out) + heading sections.
export function textModel(html) {
  html = html.replace(/<svg[\s\S]*?<\/svg>/gi, '').replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<a class="hl"[^>]*>[\s\S]*?<\/a>/gi, '');
  let text = '';
  const secs = [];
  for (const m of html.matchAll(/<[^>]*>|[^<]+/g)) {
    const tok = m[0];
    if (tok[0] === '<') {
      // a block boundary (rows, items, cells, paragraphs) is a line break, so words of two rows never glue together
      if (BLOCK.test(tok) && text && !/\s$/.test(text)) text += '\n';
      const h = tok.match(/^<h[2-6][^>]*\sid="([^"]+)"/i);
      if (h) { if (secs.length) secs[secs.length - 1].end = text.length; secs.push({ id: h[1], start: text.length, end: Infinity }); }
      continue;
    }
    text += tok.replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (all, e) => (e[0] === '#' ? String.fromCodePoint(/^#x/i.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : ENT[e.toLowerCase()] ?? all));
  }
  return { text, secs };
}
export function modelForMarkdown(md) {
  return textModel(renderBody(String(md).replace(/^---\n[\s\S]*?\n---\n/, ''), { repoRoot: null }).html);
}
const headingAt = (secs, pos) => { let id = ''; for (const s of secs) if (s.start <= pos) id = s.id; return id; };
export function anchorFor(model, r) { return makeAnchor(model.text, r.start, r.end, headingAt(model.secs, r.start)); }

export function reanchorFile(commentsFile, md) {
  const out = { reanchored: [], detached: [], reattached: [] };
  if (!fs.existsSync(commentsFile)) return out;
  const model = modelForMarkdown(md);
  for (const t of load(commentsFile).threads) {
    if (t.status === 'deleted' || !t.anchor || t.anchor.block) continue;
    const exact = findAnchor(model.text, t.anchor, model.secs, { fuzzy: false });
    if (exact) {
      if (t.detached) { applyToFile(commentsFile, { op: 'reanchor', threadId: t.id, anchor: t.anchor }); out.reattached.push({ id: t.id, quote: t.anchor.quote }); }
      continue;
    }
    const fz = findAnchor(model.text, t.anchor, model.secs);
    if (fz) {
      const a = anchorFor(model, fz);
      applyToFile(commentsFile, { op: 'reanchor', threadId: t.id, anchor: a });
      out.reanchored.push({ id: t.id, quote: t.anchor.quote, now: a.quote });
    } else {
      if (!t.detached) applyToFile(commentsFile, { op: 'detach', threadId: t.id });
      out.detached.push({ id: t.id, quote: t.origQuote || t.anchor.quote });
    }
  }
  return out;
}

const short = (s, n = 70) => { const x = String(s).replace(/\s+/g, ' ').trim(); return x.length > n ? x.slice(0, n - 1) + '…' : x; };
// Plain-words summary for the agent that just edited the report.
export function summaryLines(r, commentsFile, kit) {
  if (!r || (!r.reanchored.length && !r.detached.length && !r.reattached.length)) return [];
  const lines = [`comments: re-anchored ${r.reanchored.length}, detached ${r.detached.length}${r.reattached.length ? `, back in place ${r.reattached.length}` : ''}`];
  for (const x of r.reanchored) lines.push(`  moved    #${x.id} "${short(x.quote, 50)}" -> "${short(x.now, 50)}"`);
  for (const x of r.detached) lines.push(`  detached #${x.id} "${short(x.quote)}"`);
  if (r.detached.length) lines.push(`  Fix each detached comment: node ${kit} reanchor ${commentsFile} <id> "<new quote>"   or   node ${kit} resolve ${commentsFile} <id>`);
  return lines;
}
export const commentsKit = () => path.join(path.dirname(new URL(import.meta.url).pathname), 'comments.mjs');
