// Keep comments on their text when a report is edited.
// After every render (hub.mjs update, live re-render) each open/resolved thread is checked against the new text:
//   exact quote found            -> nothing to do (a thread marked detached is re-attached)
//   fuzzy match (>= 0.8, own section preferred, anywhere incl. <details>) -> op 'reanchor' with the new text
//   nothing                      -> op 'detach' once (the page lists it under "N comments lost their place")
// Diagram/chart anchors (block) are left alone: the page finds those by element.
// Highlights get the same pass (reanchorHighlights). preflight() tells hub.mjs update what a new text would detach.
import fs from 'node:fs';
import path from 'node:path';
import { renderBody } from './report-lib.mjs';
import { findAnchor, makeAnchor } from './anchor.mjs';
import { config } from './config.mjs';
import { load, applyToFile } from './comments-store.mjs';
import { load as loadHl, applyToFile as applyHl } from './highlights-store.mjs';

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

// The reason belongs to the marks the pre-flight named (opts.ids; none given = every mark this pass detaches).
// A running hub may re-render (and so detach, without a reason) between the CLI's write and its own pass: such a
// mark still gets the reason, once.
const pre = (x, opts) => !!(opts.already && opts.already.has(x.id)); // was missing before this update (pre-flight)
const whyFor = (x, opts) => (pre(x, opts) ? { why: 'already missing before this update' } : opts.why && (!opts.ids || opts.ids.has(x.id)) ? { why: String(opts.why) } : {});
const needsWhy = (x, opts) => !!whyFor(x, opts).why && !x.detachWhy;
// Listed as "detached" in the summary: only what THIS update detached. Marks that were lost before stay quiet.
const listed = (x, opts) => !pre(x, opts) && (!x.detached || needsWhy(x, opts));
// opts.why = the agent's reason for a detach it allowed (hub.mjs update --allow-detach "<why>"); kept on the detach op.
// The result also carries .highlights {reanchored, detached, reattached}: the same pass over highlights.json.
export function reanchorFile(commentsFile, md, opts = {}) {
  const out = { reanchored: [], detached: [], reattached: [], still: [] }; // still = lost before this pass (not listed)
  const model = modelForMarkdown(md);
  try { out.highlights = reanchorHighlights(commentsFile.replace(/comments\.json$/, 'highlights.json'), model, opts); } catch (e) { console.warn(`re-anchor highlights: ${e.message.split('\n')[0]}`); }
  if (!fs.existsSync(commentsFile)) return out;
  for (const t of load(commentsFile).threads) {
    if (t.status === 'deleted' || !t.anchor || t.anchor.block || t.anchor.general) continue; // newcomment: a general comment has no text to lose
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
    } else if (t.kind === 'update') {
      // update notes: the heading a note sat on is gone, so the note is done (never a "lost its place" card)
      if (t.status === 'open') applyToFile(commentsFile, { op: 'resolve', threadId: t.id });
    } else {
      const show = listed(t, opts);
      if (!t.detached || needsWhy(t, opts)) applyToFile(commentsFile, { op: 'detach', threadId: t.id, ...(whyFor(t, opts)) });
      (show ? out.detached : out.still).push({ id: t.id, quote: t.origQuote || t.anchor.quote });
    }
  }
  return out;
}

// Highlights: the same pass, the same thresholds (exact -> fuzzy >= 0.8 -> detached), as ops in highlights.log.jsonl.
// `model` is the report's text model (or the Markdown). Diagram highlights (block) are found by element in the page.
export function reanchorHighlights(highlightsFile, model, opts = {}) {
  const out = { reanchored: [], detached: [], reattached: [], still: [] }; // still = lost before this pass (not listed)
  if (!fs.existsSync(highlightsFile)) return out;
  if (typeof model === 'string') model = modelForMarkdown(model);
  for (const h of loadHl(highlightsFile).highlights) {
    if (h.deleted || !h.anchor || h.anchor.block) continue;
    const exact = findAnchor(model.text, h.anchor, model.secs, { fuzzy: false });
    if (exact) {
      if (h.detached) { applyHl(highlightsFile, { op: 'reanchor', id: h.id, anchor: h.anchor }); out.reattached.push({ id: h.id, quote: h.anchor.quote }); }
      continue;
    }
    const fz = findAnchor(model.text, h.anchor, model.secs);
    if (fz) {
      const a = anchorFor(model, fz);
      applyHl(highlightsFile, { op: 'reanchor', id: h.id, anchor: a });
      out.reanchored.push({ id: h.id, quote: h.anchor.quote, now: a.quote });
    } else {
      const show = listed(h, opts);
      if (!h.detached || needsWhy(h, opts)) applyHl(highlightsFile, { op: 'detach', id: h.id, ...(whyFor(h, opts)) });
      (show ? out.detached : out.still).push({ id: h.id, quote: h.origQuote || h.anchor.quote });
    }
  }
  return out;
}

// ---------- pre-flight (hub.mjs update): what would this new text DETACH? Nothing is written. ----------
// Counts only marks that are in place now and would be lost: open comments (not update notes) and live highlights
// whose text is neither found nor close (>= 0.8) in the new version. Text that only moved or was reworded is fine.
// -> {comments:[{id, quote, sec, section}], highlights:[...]}   (section = the heading it sat under, in plain words)
// curMd = the text the reader has now: undefined = report.md on disk, null = not known (then every mark counts as in place).
// A mark that is ALREADY missing from the current text never blocks: it is returned in .already (ids), to be marked
// lost quietly with the reason ALREADY_MISSING.
export const ALREADY_MISSING = 'already missing before this update';
export function preflight(reportDir, newMd, curMd) {
  const out = { comments: [], highlights: [], already: [] };
  const model = modelForMarkdown(newMd);
  let names = new Map(), cur = null;
  try {
    const old = curMd === undefined ? fs.readFileSync(path.join(reportDir, 'report.md'), 'utf8') : curMd;
    if (old != null) {
      names = new Map(renderBody(String(old).replace(/^---\n[\s\S]*?\n---\n/, ''), { repoRoot: null }).headings.map((h) => [h.id, h.text]));
      cur = modelForMarkdown(old);
    }
  } catch {}
  const lost = (x) => !x.detached && x.anchor && !x.anchor.block && x.anchor.quote && !findAnchor(model.text, x.anchor, model.secs);
  const here = (x) => !cur || !!findAnchor(cur.text, x.anchor, cur.secs); // in place in the current text
  const row = (x) => ({ id: x.id, quote: x.anchor.quote, sec: x.anchor.headingId || '', section: x.anchor.headingId ? names.get(x.anchor.headingId) || x.anchor.headingId : 'Top of the report' });
  const cf = path.join(reportDir, 'comments.json'), hf = path.join(reportDir, 'highlights.json');
  const sort = (x, list) => { if (!lost(x)) return; if (here(x)) list.push(row(x)); else out.already.push(x.id); };
  if (fs.existsSync(cf)) for (const t of load(cf).threads) if (t.status === 'open' && t.kind !== 'update') sort(t, out.comments);
  if (fs.existsSync(hf)) for (const h of loadHl(hf).highlights) if (!h.deleted) sort(h, out.highlights);
  return out;
}
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
export const detachCount = (p) => [p.comments.length && plural(p.comments.length, 'comment'), p.highlights.length && plural(p.highlights.length, 'highlight')].filter(Boolean).join(', ');
// The refusal the agent reads (plain words, every mark named, the way out last).
export function preflightLines(p) {
  if (!p || (!p.comments.length && !p.highlights.length)) return [];
  const lines = [`update refused: this version would detach ${detachCount(p)} (the text they sit on is gone or rewritten):`];
  for (const x of p.comments) lines.push(`  comment   #${x.id} '${short(x.quote, 60)}' in ${x.section}`);
  for (const x of p.highlights) lines.push(`  highlight #${x.id} '${short(x.quote, 60)}' in ${x.section}`);
  lines.push('Keep that text and rewrite around it, then update again.');
  lines.push('If it has to go: run the same command with --allow-detach "<why>" (the reader sees your reason).');
  return lines;
}

// The allowed detach, shown to the reader where update notes exist (update-notes.mjs, comments op 'note'): one more
// line in the newest open update note of each section that lost a mark. No update notes -> 0, nothing written.
export function detachNotes(reportDir, would, why, now = new Date()) {
  const cf = path.join(reportDir, 'comments.json');
  if (!why || !would || !fs.existsSync(cf)) return 0;
  const bySec = new Map();
  for (const [kind, list] of [['comments', would.comments], ['highlights', would.highlights]]) for (const x of list) { const g = bySec.get(x.sec) || { comments: [], highlights: [] }; g[kind].push(x); bySec.set(x.sec, g); }
  let time = now.toISOString().slice(11, 16), n = 0;
  try { time = new Intl.DateTimeFormat('en-GB', { timeZone: config.timeZone, hour: '2-digit', minute: '2-digit', hour12: false }).format(now); } catch {}
  for (const [sec, g] of bySec) {
    let best = null;
    for (const t of load(cf).threads) if (t.kind === 'update' && t.status === 'open') for (const m of t.messages) if (m.note && m.note.sec === sec && (!best || String(best.m.at) <= String(m.at))) best = { t, m };
    if (!best) continue;
    const { removed, ...note } = best.m.note;
    try {
      applyToFile(cf, { op: 'note', threadId: best.t.id, text: `Detached ${detachCount(g)} here. Reason: ${why} (${time})`, note, ...(best.m.agent ? { agent: best.m.agent } : {}) });
      n++;
    } catch {} // a kit without update notes has no 'note' op
  }
  return n;
}

const short = (s, n = 70) => { const x = String(s).replace(/\s+/g, ' ').trim(); return x.length > n ? x.slice(0, n - 1) + '…' : x; };
// Plain-words summary for the agent that just edited the report.
export function summaryLines(r, commentsFile, kit) {
  if (!r) return [];
  const lines = [];
  if (r.reanchored.length || r.detached.length || r.reattached.length) {
    lines.push(`comments: re-anchored ${r.reanchored.length}, detached ${r.detached.length}${r.reattached.length ? `, back in place ${r.reattached.length}` : ''}`);
    for (const x of r.reanchored) lines.push(`  moved    #${x.id} "${short(x.quote, 50)}" -> "${short(x.now, 50)}"`);
    for (const x of r.detached) lines.push(`  detached #${x.id} "${short(x.quote)}"`);
    if (r.detached.length) lines.push(`  Fix each detached comment: node ${kit} reanchor ${commentsFile} <id> "<new quote>"   or   node ${kit} resolve ${commentsFile} <id>`);
  }
  const h = r.highlights;
  if (h && (h.reanchored.length || h.detached.length || h.reattached.length)) {
    const hk = kit.replace(/comments\.mjs$/, 'highlights.mjs'), hf = commentsFile.replace(/comments\.json$/, 'highlights.json');
    lines.push(`highlights: re-anchored ${h.reanchored.length}, detached ${h.detached.length}${h.reattached.length ? `, back in place ${h.reattached.length}` : ''}`);
    for (const x of h.reanchored) lines.push(`  moved    #${x.id} "${short(x.quote, 50)}" -> "${short(x.now, 50)}"`);
    for (const x of h.detached) lines.push(`  detached #${x.id} "${short(x.quote)}"`);
    if (h.detached.length) lines.push(`  Fix each detached highlight: node ${hk} reanchor ${hf} <id> "<new quote>"   (the reader can also Re-attach or Remove it in the Highlights view)`);
  }
  return lines;
}
export const commentsKit = () => path.join(path.dirname(new URL(import.meta.url).pathname), 'comments.mjs');
