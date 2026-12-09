// Allow-list HTML sanitizer for the Markdown part of a report.
// Reports come from agents and, in team stores, from teammates via git sync. The page is same-origin with the
// hub, so any script in it could call the hub's write APIs. Raw HTML in report.md therefore goes through this
// allow-list: unknown tags are dropped (their text kept), dangerous containers are dropped with their content,
// every attribute not on the list (all on*, style, id, name, data-*) is dropped, and URLs must be http(s),
// mailto, relative or #anchor (img may also use data:image/png|jpeg|gif|webp).
// The kit's own blocks (charts, diagrams, KPI, ...) are rendered AFTER this runs, from placeholders, so they stay
// byte-identical. Exported: sanitizeHtml(html, {placeholders}) and SANITIZE_MARK.

export const SANITIZE_MARK = '<!-- report-sanitized:v1 -->';
export const SANITIZE_END = '<!-- /report-sanitized -->';

// Hashes of the inline scripts in a page the KIT ITSELF just rendered (outside the sanitized body). Never call it
// on a page read from disk or the network: a forged page could carry the marks and its own script.
export function scriptHashes(page, createHash) {
  const a = page.indexOf(SANITIZE_MARK), b = page.lastIndexOf(SANITIZE_END);
  const outside = a >= 0 && b >= a ? page.slice(0, a) + page.slice(b) : page;
  const hashes = new Set();
  for (const m of outside.matchAll(/<script(\s[^>]*)?>([\s\S]*?)<\/script>/gi)) {
    const at = m[1] || '';
    if (/\ssrc\s*=/i.test(at) || /type\s*=\s*["']?application\/json/i.test(at)) continue;
    hashes.add(`'sha256-${createHash('sha256').update(m[2], 'utf8').digest('base64')}'`);
  }
  return [...hashes];
}

// Content-Security-Policy for a report page (second layer). hashes = scriptHashes() of the kit's own render of a
// blank report, taken once at server start, so only the template's scripts run: no inline handler, no injected
// <script>. 'unsafe-eval' stays: Vega compiles chart expressions with Function().
export function reportCsp(hashes, { connect = '' } = {}) {
  return [`default-src 'self' data: blob:`, `script-src 'self' 'unsafe-eval' ${hashes.join(' ')}`.trim(),
    `style-src 'self' 'unsafe-inline' https://fonts.googleapis.com`, `font-src 'self' data: https://fonts.gstatic.com`,
    `img-src 'self' data: blob: https:`, `media-src 'self' data: blob: https:`, `connect-src 'self'${connect ? ' ' + connect : ''}`, `object-src 'none'`,
    `base-uri 'none'`, `form-action 'self'`, `frame-ancestors 'self'`].join('; ');
}

// Report media (assets/, comment attachments) opened on their own: a sandbox with nothing allowed, so an SVG or
// HTML file with script never runs as the hub's origin.
export const MEDIA_CSP = "sandbox; default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'";

// tags kept (attributes re-emitted from the allow-list below)
const TAGS = new Set(('a abbr b bdi bdo blockquote br caption cite code col colgroup dd del details dfn div dl dt em ' +
  'figcaption figure h1 h2 h3 h4 h5 h6 hr i img input ins kbd li mark ol p pre q rp rt ruby s samp small span ' +
  'strong sub summary sup table tbody td tfoot th thead time tr u ul var wbr video').split(' '));
// dropped together with everything inside them
const DROP_CONTENT = new Set(('script style iframe object embed noscript template textarea title xmp plaintext ' +
  'noembed noframes frameset frame applet svg math select option head meta link base form button').split(' '));
// these never have content, so drop the tag only
const VOID_DROP = new Set(['meta', 'link', 'base', 'frame']);

const GLOBAL = new Set(['class', 'title', 'lang', 'dir']);
const PER_TAG = {
  a: ['href'], img: ['src', 'alt', 'width', 'height', 'loading'], video: ['src', 'controls', 'preload', 'playsinline', 'aria-label', 'poster'],
  ol: ['start', 'type'], li: ['value'], td: ['colspan', 'rowspan', 'align'], th: ['colspan', 'rowspan', 'align', 'scope'],
  col: ['span'], colgroup: ['span'], details: ['open'], time: ['datetime'], input: ['type', 'checked', 'disabled'],
  q: ['cite'], blockquote: ['cite'], del: ['datetime'], ins: ['datetime'], abbr: [], p: ['align'], div: ['align'],
};
const URL_ATTRS = new Set(['href', 'src', 'cite', 'poster']);
const BOOL = new Set(['controls', 'playsinline', 'checked', 'disabled', 'open']);

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', colon: ':', tab: '\t', newline: '\n' };
function decode(s) {
  return String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);?/gi, (all, e) => {
    if (e[0] === '#') { const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ''; }
    return ENT[e.toLowerCase()] ?? all;
  });
}
const escAttr = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function safeUrl(raw, tag) {
  // browsers ignore control chars and whitespace inside a scheme ("java\tscript:"), so compare without them
  const v = decode(raw).trim();
  const flat = v.replace(/[\u0000- \u007f-\u009f]+/g, '').toLowerCase();
  const m = flat.match(/^([a-z][a-z0-9+.-]*):/);
  if (!m) return /^[\/\\]{2}/.test(flat) || flat.startsWith('\\') ? null : v; // relative, #anchor, ?query (no //host, /\host, \\host)
  if (['http', 'https', 'mailto'].includes(m[1])) return v;
  if (m[1] === 'data' && tag === 'img' && /^data:image\/(png|jpe?g|gif|webp);/.test(flat)) return v;
  return null;
}

const ATTR_RE = /([^\s"'>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
function cleanAttrs(tag, raw, placeholders) {
  const allowed = PER_TAG[tag] || [];
  const out = [];
  const seen = new Set();
  for (const m of raw.matchAll(ATTR_RE)) {
    const name = m[1].toLowerCase();
    const hasVal = m[2] !== undefined || m[3] !== undefined || m[4] !== undefined;
    const val = m[2] ?? m[3] ?? m[4] ?? '';
    if (seen.has(name)) continue;
    seen.add(name);
    if (placeholders && tag === 'div' && name === 'data-block' && /^\d+$/.test(val)) { out.push(`data-block="${val}"`); continue; }
    if (!GLOBAL.has(name) && !allowed.includes(name)) continue;
    if (tag === 'input' && name === 'type' && decode(val).toLowerCase() !== 'checkbox') return null;
    if (BOOL.has(name) && (!hasVal || val === '' || val.toLowerCase() === name)) { out.push(hasVal ? `${name}="${escAttr(decode(val))}"` : name); continue; }
    let v = decode(val);
    if (URL_ATTRS.has(name)) { v = safeUrl(val, tag); if (v === null) continue; }
    out.push(`${name}="${escAttr(v)}"`);
  }
  if (tag === 'input' && !seen.has('type')) return null;
  return out;
}

// a tag, a comment, a doctype/processing instruction, or a lone '<'
const TOKEN_RE = /<!--[\s\S]*?(?:-->|$)|<![^>]*>?|<\?[^>]*>?|<(\/?)([a-zA-Z][\w:-]*)((?:\s+[^\s"'>\/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?|\s*\/)*)\s*(\/?)>|</g;

export function sanitizeHtml(html, { placeholders = false } = {}) {
  const s = String(html);
  let out = '', last = 0, m;
  TOKEN_RE.lastIndex = 0;
  while ((m = TOKEN_RE.exec(s))) {
    out += s.slice(last, m.index);
    last = TOKEN_RE.lastIndex;
    const [all, close, rawName, attrs = ''] = m;
    if (!rawName) { if (all === '<') out += '&lt;'; continue; } // comments, doctypes, stray '<'
    const tag = rawName.toLowerCase();
    if (DROP_CONTENT.has(tag)) {
      if (close || VOID_DROP.has(tag) || /\/\s*>$/.test(all)) continue;
      // skip to the matching close tag; an unclosed one drops only the tag (the text after it is still
      // sanitized here, so a stray <svg> or <script> never swallows the rest of the report)
      const end = new RegExp(`</${tag}\\s*>`, 'ig');
      end.lastIndex = last;
      const e = end.exec(s);
      if (e) { last = end.lastIndex; TOKEN_RE.lastIndex = last; }
      continue;
    }
    if (!TAGS.has(tag)) continue;
    if (close) { out += `</${tag}>`; continue; }
    const a = cleanAttrs(tag, attrs, placeholders);
    if (a === null) continue;
    out += `<${tag}${a.length ? ' ' + a.join(' ') : ''}${m[4] ? ' /' : ''}>`;
  }
  return out + s.slice(last).replace(/</g, '&lt;');
}
