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

// Find the anchor again in (possibly changed) text. `sections` is an optional list of
// {id, start, end} ranges so a quote is preferred inside its own heading's section.
// Returns {start, end} or null. Order: exact prefix+quote+suffix, quote+suffix or
// prefix+quote, quote inside its section, first quote anywhere.
export function findAnchor(text, anchor, sections) {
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
