// Comment anchors: {headingId, quote, prefix, suffix}. Pure functions, shared by the
// page (inlined by render-report.mjs) and the tests. No imports, no DOM.

export const CONTEXT_CHARS = 32;

// Collapse whitespace so re-rendering (different line breaks) does not break anchors.
export function norm(s) {
  return String(s || '').replace(/\s+/g, ' ');
}

// Build an anchor from the page text and a [start, end) selection inside it.
export function makeAnchor(text, start, end, headingId) {
  return {
    headingId: headingId || '',
    quote: text.slice(start, end),
    prefix: text.slice(Math.max(0, start - CONTEXT_CHARS), start),
    suffix: text.slice(end, end + CONTEXT_CHARS),
  };
}

// ---------- fuzzy re-anchoring (the report was edited: text reworded or moved) ----------
export const FUZZY_MIN = 0.8;
// lowercase, whitespace collapsed, curly quotes / dashes unified; map[i] = offset of out[i] in the original text
export function normMap(text) {
  let s = '', sp = false;
  const map = [];
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (/\s/.test(c)) { if (!sp && s.length) { s += ' '; map.push(i); } sp = true; continue; }
    sp = false;
    s += c.toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-');
    map.push(i);
  }
  return { s, map };
}
function bigramCounts(s) { const m = new Map(); for (let i = 0; i < s.length - 1; i++) { const g = s.substr(i, 2); m.set(g, (m.get(g) || 0) + 1); } return m; }
// Dice coefficient on character bigrams: 1 = same text, 0 = nothing in common
export function similarity(a, b, A) {
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  A = A || bigramCounts(a);
  const B = bigramCounts(b);
  let inter = 0;
  for (const [g, n] of A) { const m = B.get(g); if (m) inter += Math.min(n, m); }
  return (2 * inter) / (a.length - 1 + (b.length - 1));
}
// Best word-aligned window of about the quote's length with similarity >= FUZZY_MIN.
// A window inside the anchor's own heading section wins ties (small bonus). Returns {start, end, fuzzy, score} or null.
export function fuzzyFind(text, anchor, sections) {
  const q = normMap(anchor.quote).s.trim();
  if (q.length < 4) return null;
  const T = normMap(text), s = T.s, Q = bigramCounts(q);
  const sec = (sections || []).find((x) => x.id === anchor.headingId);
  const qw = q.split(' ').length, words = [];
  for (let i = 0; i < s.length; i++) if (i === 0 || s[i - 1] === ' ') words.push(i);
  let best = null;
  for (let wi = 0; wi < words.length; wi++) {
    for (const dw of [0, -1, 1, -2, 2]) {
      const n = qw + dw;
      if (n < 1 || wi + n > words.length) continue;
      const st = words[wi], en = wi + n < words.length ? words[wi + n] - 1 : s.length;
      const w = s.slice(st, en);
      if (Math.abs(w.length - q.length) > q.length * 0.35) continue;
      const sc = similarity(q, w, Q);
      if (sc < FUZZY_MIN) continue;
      const start = T.map[st], end = T.map[en - 1] + 1;
      const score = sc + (sec && start >= sec.start && start < sec.end ? 0.05 : 0);
      if (!best || score > best.score) best = { start, end, fuzzy: true, score };
    }
  }
  return best;
}

// Find the anchor again in (possibly changed) text. `sections` is an optional list of
// {id, start, end} ranges so a quote is preferred inside its own heading's section.
// Returns {start, end} or null. Order: exact prefix+quote+suffix, quote+suffix or
// prefix+quote, quote inside its section, first quote anywhere, then (unless opts.fuzzy === false)
// a fuzzy match (similarity >= 0.8, own section preferred). Fuzzy results are cached per text + anchor.
const FUZZY_CACHE = new Map();
export function findAnchor(text, anchor, sections, opts) {
  const exact = findExact(text, anchor, sections);
  if (exact || !anchor || !anchor.quote || (opts && opts.fuzzy === false)) return exact;
  const key = text.length + '|' + text.slice(0, 40) + '|' + text.slice(-40) + '|' + anchor.headingId + '|' + anchor.quote;
  if (FUZZY_CACHE.has(key)) return FUZZY_CACHE.get(key);
  const r = fuzzyFind(text, anchor, sections);
  if (FUZZY_CACHE.size > 500) FUZZY_CACHE.clear();
  FUZZY_CACHE.set(key, r);
  return r;
}
function findExact(text, anchor, sections) {
  if (!anchor || !anchor.quote) return null;
  const q = anchor.quote;
  const tries = [
    [anchor.prefix + q + anchor.suffix, anchor.prefix.length],
    [q + anchor.suffix, 0],
    [anchor.prefix + q, anchor.prefix.length],
  ];
  for (const [needle, off] of tries) {
    if (!needle || needle === q) continue;
    const i = text.indexOf(needle);
    if (i >= 0) return { start: i + off, end: i + off + q.length };
  }
  const sec = (sections || []).find((s) => s.id === anchor.headingId);
  if (sec) {
    const i = text.indexOf(q, sec.start);
    if (i >= 0 && i < sec.end) return { start: i, end: i + q.length };
  }
  const i = text.indexOf(q);
  return i >= 0 ? { start: i, end: i + q.length } : null;
}
