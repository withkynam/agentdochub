// Markdown (+ ```kpi / ```chart / ```tldr blocks) -> one self-contained HTML page.
// Pure: no file writes. render-report.mjs is the CLI around renderReport().
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { localTime, config } from './config.mjs';
import { renderDecision, renderGlossary, glossaryEntries, applyGlossary, applyCallouts, linkPaths, findRepoRoot, validateBlock, blockExample, resetDecisionCount, renderSince } from './blocks-more.mjs';
export { renderSince };
import { vizTag, chartToVegaLite, flowToMermaid, timelineToMermaid, inlineLibs } from './viz.mjs';
import { vizRenderers, VIZ_KINDS } from './blocks-viz.mjs';
import { mediaHtml, imagesBlock, imageSize } from './attachments.mjs';
import { sanitizeHtml, SANITIZE_MARK, SANITIZE_END } from './sanitize.mjs';
import { lineSvg, lineLegend, sparkline, renderProgress, renderCompare, renderChecklist, renderGraph, resetChecklistCount } from './blocks-extra.mjs';
export { renderProgress, renderCompare, renderChecklist, renderGraph, sparkline };

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const { marked } = require('./vendor/marked.umd.cjs');

export const STATUSES = ['ok', 'watch', 'bad', 'info', 'done', 'open', 'blocked'];
const STATUS_RE = STATUSES.join('|');

export function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
const stripTags = (s) => s.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
const statusOf = (s) => (STATUSES.includes(String(s || '').toLowerCase()) ? String(s).toLowerCase() : '');
const badge = (s) => `<span class="badge b-${s}">${s}</span>`;
const fmtNum = (v) => (typeof v === 'number' ? v.toLocaleString('en-US') : esc(v));

export function slugify(text) {
  return stripTags(text).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'section';
}

// ---------- blocks ----------
export function renderKpi(items) {
  if (!Array.isArray(items)) throw new Error('kpi block must be a JSON array');
  const tiles = items.map((k) => {
    const st = statusOf(k.status) || 'info';
    return `<div class="kpi k-${st}"><div class="kpi-v">${fmtNum(k.value)}</div>${k.trend ? sparkline(k.trend, k.status) : ''}<div class="kpi-l">${esc(k.label)}</div>${k.note ? `<div class="kpi-n">${esc(k.note)}</div>` : ''}</div>`;
  });
  return `<div class="kpis">${tiles.join('')}</div>`;
}

let W = 720;
// Render an SVG twice: wide (desktop) and narrow (phone, same text size); CSS shows one.
function both(fn, arg) {
  W = 720; const wide = fn(arg);
  W = 360; const narrow = fn(arg);
  W = 720;
  return `<div class="v-wide">${wide}</div><div class="v-narrow">${narrow}</div>`;
}
const fill = (d, i) => (statusOf(d.status) ? `s-${statusOf(d.status)}` : `c${(i % 6) + 1}`);

function hbar(data) {
  const lw = W > 500 ? 190 : 120, row = 26, max = Math.max(1, ...data.map((d) => +d.value || 0));
  const bw = W - lw - 60, h = data.length * row + 8;
  const rows = data.map((d, i) => {
    const y = 4 + i * row, w = Math.max(2, ((+d.value || 0) / max) * bw);
    const label = String(d.label);
    const short = label.length > (W > 500 ? 27 : 16) ? label.slice(0, W > 500 ? 26 : 15) + '…' : label;
    return `<g><title>${esc(label)}: ${fmtNum(d.value)}</title><text class="ax" x="${lw - 8}" y="${y + 16}" text-anchor="end">${esc(short)}</text>` +
      `<rect class="${statusOf(d.status) ? fill(d, i) : 'c1'}" x="${lw}" y="${y + 3}" width="${w.toFixed(1)}" height="${row - 8}" rx="3"/>` +
      `<text class="val" x="${(lw + w + 6).toFixed(1)}" y="${y + 16}">${fmtNum(d.value)}</text></g>`;
  });
  return `<svg viewBox="0 0 ${W} ${h}" role="img">${rows.join('')}</svg>`;
}

function vbar(data) {
  const h = 220, top = 20, bottom = 40, max = Math.max(1, ...data.map((d) => +d.value || 0));
  const slot = (W - 20) / data.length, bw = Math.min(56, slot * 0.6), ch = h - top - bottom;
  const bars = data.map((d, i) => {
    const bh = Math.max(2, ((+d.value || 0) / max) * ch), x = 10 + i * slot + (slot - bw) / 2, y = top + ch - bh;
    return `<g><title>${esc(d.label)}: ${fmtNum(d.value)}</title><rect class="${statusOf(d.status) ? fill(d, i) : 'c1'}" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${bw.toFixed(1)}" height="${bh.toFixed(1)}" rx="3"/>` +
      `<text class="val" x="${(x + bw / 2).toFixed(1)}" y="${(y - 6).toFixed(1)}" text-anchor="middle">${fmtNum(d.value)}</text>` +
      `<text class="ax" x="${(x + bw / 2).toFixed(1)}" y="${h - bottom + 18}" text-anchor="middle">${esc(d.label)}</text></g>`;
  });
  return `<svg viewBox="0 0 ${W} ${h}" role="img"><line class="base" x1="10" x2="${W - 10}" y1="${top + ch}" y2="${top + ch}"/>${bars.join('')}</svg>`;
}

function legend(names) {
  return `<div class="legend">${names.map((n, i) => `<span><i class="${n.cls || `c${(i % 6) + 1}`}"></i>${esc(n.label)}</span>`).join('')}</div>`;
}

// stacked: data:[{label, parts:[{label, value, status?}]}]
function stacked(data) {
  const keys = [];
  for (const d of data) for (const p of d.parts || []) if (!keys.find((k) => k.label === p.label)) keys.push({ label: p.label, cls: statusOf(p.status) ? `s-${statusOf(p.status)}` : `c${(keys.length % 6) + 1}` });
  const lw = W > 500 ? 150 : 90, row = 28, bw = W - lw - 60, max = Math.max(1, ...data.map((d) => (d.parts || []).reduce((a, p) => a + (+p.value || 0), 0)));
  const rows = data.map((d, i) => {
    let x = lw;
    const y = 4 + i * row, total = (d.parts || []).reduce((a, p) => a + (+p.value || 0), 0);
    const segs = (d.parts || []).map((p) => {
      const w = ((+p.value || 0) / max) * bw, cls = keys.find((k) => k.label === p.label).cls;
      const s = `<rect class="${cls}" x="${x.toFixed(1)}" y="${y + 3}" width="${w.toFixed(1)}" height="${row - 8}"><title>${esc(d.label)} · ${esc(p.label)}: ${fmtNum(p.value)}</title></rect>` +
        (w > 26 ? `<text class="seg" x="${(x + w / 2).toFixed(1)}" y="${y + 17}" text-anchor="middle">${fmtNum(p.value)}</text>` : '');
      x += w;
      return s;
    });
    return `<text class="ax" x="${lw - 8}" y="${y + 17}" text-anchor="end">${esc(d.label)}</text>${segs.join('')}<text class="val" x="${(x + 6).toFixed(1)}" y="${y + 17}">${fmtNum(total)}</text>`;
  });
  return `<svg viewBox="0 0 ${W} ${data.length * row + 8}" role="img">${rows.join('')}</svg>${legend(keys)}`;
}

function donut(data) {
  const total = data.reduce((a, d) => a + (+d.value || 0), 0) || 1, r = 70, c = 2 * Math.PI * r;
  let off = 0;
  const arcs = data.map((d, i) => {
    const len = ((+d.value || 0) / total) * c;
    const s = `<circle class="${fill(d, i)} ring" cx="100" cy="100" r="${r}" stroke-dasharray="${len.toFixed(2)} ${(c - len).toFixed(2)}" stroke-dashoffset="${(-off).toFixed(2)}"><title>${esc(d.label)}: ${fmtNum(d.value)}</title></circle>`;
    off += len;
    return s;
  });
  const items = data.map((d, i) => `<li><i class="${fill(d, i)}"></i>${esc(d.label)} <b>${fmtNum(d.value)}</b> <span class="mut">${Math.round(((+d.value || 0) / total) * 100)}%</span></li>`);
  return `<div class="donut"><svg viewBox="0 0 200 200" role="img"><g transform="rotate(-90 100 100)">${arcs.join('')}</g><text class="dt" x="100" y="106" text-anchor="middle">${fmtNum(data.reduce((a, d) => a + (+d.value || 0), 0))}</text></svg><ul>${items.join('')}</ul></div>`;
}

export function renderChart(spec) {
  if (!spec || (!Array.isArray(spec.data) && spec.type !== 'line')) throw new Error('chart block needs a data array');
  if (spec.type === 'line') {
    if (!Array.isArray(spec.series)) throw new Error('line chart needs series');
    return `<figure class="chart chart-line">${spec.title ? `<figcaption>${esc(spec.title)}</figcaption>` : ''}${both((w) => lineSvg(spec, W), null)}${lineLegend(spec)}${vizTag('vl', chartToVegaLite(spec))}</figure>`;
  }
  const kinds = { bar: vbar, hbar, stacked, donut };
  const fn = kinds[spec.type];
  if (!fn) throw new Error(`unknown chart type ${spec.type}`);
  const inner = spec.type === 'donut' ? fn(spec.data) : both(fn, spec.data);
  return `<figure class="chart chart-${spec.type}">${spec.title ? `<figcaption>${esc(spec.title)}</figcaption>` : ''}${inner}${vizTag('vl', chartToVegaLite(spec))}</figure>`;
}


function wrapWords(text, max) {
  const out = [];
  let cur = '';
  for (const w of String(text).split(/\s+/)) {
    if ((cur + ' ' + w).trim().length > max && cur) { out.push(cur); cur = w; } else cur = (cur + ' ' + w).trim();
  }
  if (cur) out.push(cur);
  return out;
}

// flow: {title?, steps:[string | {label, note?, status?}]} -> boxes and arrows, up to 4 per row
function flowSvg(steps) {
  const per = Math.min(W > 500 ? 4 : 2, steps.length), gap = W > 500 ? 36 : 24, bw = (W - gap * (per - 1) - 4) / per, bh = 74, rowGap = 40;
  const rows = Math.ceil(steps.length / per);
  const parts = [];
  steps.forEach((s, i) => {
    const r = Math.floor(i / per), c = i % per, x = 2 + c * (bw + gap), y = 2 + r * (bh + rowGap);
    const st = statusOf(s.status);
    const lines = wrapWords(s.label, Math.floor(bw / 8)).slice(0, 2);
    const note = s.note ? wrapWords(s.note, Math.floor(bw / 6.5)).slice(0, 2) : [];
    const all = lines.length + note.length, y0 = y + bh / 2 - (all - 1) * 8 + 4;
    parts.push(`<g><rect class="fbox${st ? ` fb-${st}` : ''}" x="${x.toFixed(1)}" y="${y}" width="${bw.toFixed(1)}" height="${bh}" rx="10"/>` +
      lines.map((l, k) => `<text class="fl" x="${(x + bw / 2).toFixed(1)}" y="${y0 + k * 16}" text-anchor="middle">${esc(l)}</text>`).join('') +
      note.map((l, k) => `<text class="fn" x="${(x + bw / 2).toFixed(1)}" y="${y0 + (lines.length + k) * 16}" text-anchor="middle">${esc(l)}</text>`).join('') + '</g>');
    if (i < steps.length - 1) {
      if (c < per - 1) {
        const ax = x + bw + 4, ay = y + bh / 2;
        parts.push(`<path class="arr" d="M${ax.toFixed(1)} ${ay} H${(ax + gap - 10).toFixed(1)}" marker-end="url(#ah)"/>`);
      } else {
        const sx = x + bw / 2, sy = y + bh + 2, ex = 2 + bw / 2, ey = y + bh + rowGap - 4;
        parts.push(`<path class="arr" d="M${sx.toFixed(1)} ${sy} V${sy + rowGap / 2 - 2} H${ex.toFixed(1)} V${ey}" marker-end="url(#ah)"/>`);
      }
    }
  });
  const h = rows * bh + (rows - 1) * rowGap + 4;
  const defs = '<defs><marker id="ah" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path class="arrh" d="M0 0 L10 5 L0 10 z"/></marker></defs>';
  return `<svg viewBox="0 0 ${W} ${h}" role="img">${defs}${parts.join('')}</svg>`;
}

export function renderFlow(spec) {
  const steps = (Array.isArray(spec) ? spec : spec.steps || []).map((s) => (typeof s === 'string' ? { label: s } : s));
  if (!steps.length) throw new Error('flow block needs steps');
  return `<figure class="chart chart-flow">${spec.title ? `<figcaption>${esc(spec.title)}</figcaption>` : ''}${both(flowSvg, steps)}${vizTag('mm', flowToMermaid(steps))}</figure>`;
}

// timeline: {title?, events:[{date, label, status?}]} -> vertical line with dots
export function renderTimeline(spec) {
  const ev = Array.isArray(spec) ? spec : spec.events || [];
  if (!ev.length) throw new Error('timeline block needs events');
  return `<figure class="chart chart-timeline">${spec.title ? `<figcaption>${esc(spec.title)}</figcaption>` : ''}${both(timelineSvg, ev)}${vizTag('mm', timelineToMermaid(ev))}</figure>`;
}

function timelineSvg(ev) {
  const dx = W > 500 ? 120 : 84, parts = [];
  let y = 14;
  const rows = ev.map((e) => { const lines = wrapWords(e.label, W > 500 ? 68 : 32).slice(0, 4); const r = { e, y, lines }; y += Math.max(30, lines.length * 17 + 12); return r; });
  parts.push(`<line class="tl" x1="${dx}" x2="${dx}" y1="8" y2="${y - 18}"/>`);
  for (const { e, y: ry, lines } of rows) {
    const st = statusOf(e.status) || 'info';
    parts.push(`<text class="ax" x="${dx - 16}" y="${ry + 4}" text-anchor="end">${esc(e.date)}</text><circle class="s-${st}" cx="${dx}" cy="${ry}" r="6"/>` +
      lines.map((l, k) => `<text class="tx" x="${dx + 16}" y="${ry + 4 + k * 17}">${esc(l)}</text>`).join(''));
  }
  return `<svg viewBox="0 0 ${W} ${y - 6}" role="img">${parts.join('')}</svg>`;
}

// ---------- markdown ----------
function parseFrontmatter(md) {
  const m = md.match(/^---\n([\s\S]*?)\n---\n/);
  if (!m) return { meta: {}, body: md };
  const meta = {};
  for (const line of m[1].split('\n')) {
    const i = line.indexOf(':');
    if (i > 0) meta[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return { meta, body: md.slice(m[0].length) };
}

const KINDS = ['kpi', 'chart', 'tldr', 'flow', 'timeline', 'progress', 'compare', 'checklist', 'graph', 'decision', 'glossary', ...VIZ_KINDS];
// The kind must be the whole fence word (```pie, not ```pie-chart).
const FENCE_RE = new RegExp('^```(' + KINDS.join('|') + ')(?![\\w-])[^\\n]*\\n([\\s\\S]*?)^```[ \\t]*$', 'gm');
const IMAGES_RE = /^```images(?![\w-])(?:[ \t]+([\w-]+))?([^\n]*)\n([\s\S]*?)^```[ \t]*$/gm;
const BLOCKS_CSS =() => fs.readFileSync(path.join(here, '..', 'templates', 'blocks.css'), 'utf8');

export function renderBody(md, opts = {}) {
  resetChecklistCount();
  resetDecisionCount();
  const blocks = [], errors = [];
  let glossary = [];
  const renderers = { kpi: renderKpi, chart: renderChart, flow: renderFlow, timeline: renderTimeline, progress: renderProgress, compare: renderCompare, checklist: renderChecklist, graph: renderGraph, decision: renderDecision, glossary: renderGlossary, ...vizRenderers };
  // (image layouts) ```images pair|gallery|collapsed: plain Markdown images inside (scripts/attachments.mjs)
  md = md.replace(IMAGES_RE, (all, layout, title, src, offset) => {
    let html;
    try { html = sanitizeHtml(imagesBlock(layout || '', (title || '').trim(), src)); } catch (e) {
      errors.push({ kind: 'images', line: md.slice(0, offset).split('\n').length, msg: e.message, example: '' });
      html = `<div class="block-err">Could not render this images block: ${esc(e.message)}</div>`;
    }
    blocks.push(html);
    // keep the line count, so later block errors still name the right line
    return `\n\n<div data-block="${blocks.length - 1}"></div>\n\n${'\n'.repeat(Math.max(0, all.split('\n').length - 5))}`;
  });
  const pre = md.replace(FENCE_RE, (all, kind, src, offset) => {
    let html;
    if (kind === 'tldr') html = `<aside class="tldr"><div class="tldr-h">TL;DR</div>${sanitizeHtml(marked.parse(src))}</aside>`;
    else {
      try {
        let json;
        try { json = JSON.parse(src); } catch (e) { throw new Error(`not valid JSON (${e.message})`); }
        validateBlock(kind, json);
        if (kind === 'glossary') glossary = glossary.concat(glossaryEntries(json));
        html = renderers[kind](json);
      } catch (e) {
        const line = md.slice(0, offset).split('\n').length;
        errors.push({ kind, line, msg: e.message, example: blockExample(kind) });
        html = `<div class="block-err">Could not render this ${kind} block: ${esc(e.message)}</div>`;
      }
    }
    blocks.push(html);
    return `\n\n<div data-block="${blocks.length - 1}"></div>\n\n`;
  });
  // raw HTML in report.md goes through the allow-list; the kit's own blocks are swapped in after it
  let html = sanitizeHtml(marked.parse(pre, { gfm: true }), { placeholders: true });
  html = html.replace(/<div data-block="(\d+)"><\/div>/g, (_, i) => blocks[+i]);
  html = applyCallouts(html);
  html = mediaHtml(html); // attachments: report media (video player, captioned images)
  html = linkPaths(html, opts.repoRoot === undefined ? findRepoRoot() : opts.repoRoot);

  // headings: stable ids ({#custom} wins), deduped
  const seen = new Map(), headings = [];
  let title = '';
  html = html.replace(/<h([1-6])>([\s\S]*?)<\/h\1>/g, (_, lvl, inner) => {
    let text = inner, idv;
    const m = inner.match(/\s*\{#([A-Za-z0-9_-]+)\}\s*$/);
    if (m) { text = inner.slice(0, m.index); idv = m[1]; }
    idv = idv || slugify(text);
    const n = seen.get(idv) || 0;
    seen.set(idv, n + 1);
    if (n) idv = `${idv}-${n + 1}`;
    if (lvl === '1' && !title) { title = stripTags(text); return ''; }
    headings.push({ level: +lvl, id: idv, text: stripTags(text) });
    return `<h${lvl} id="${idv}"><a class="hl" href="#${idv}" aria-hidden="true">#</a>${text}</h${lvl}>`;
  });

  // tables: scroll wrapper; status words in a cell become badges
  html = html.replace(/<table>/g, '<div class="tbl"><table>').replace(/<\/table>/g, '</table></div>');
  html = html.replace(new RegExp(`(<td[^>]*>)\\s*(${STATUS_RE})\\s*(</td>)`, 'gi'), (_, a, w, b) => `${a}${badge(w.toLowerCase())}${b}`);
  // inline [[ok]] anywhere outside code
  html = html.replace(/(<code[\s\S]*?<\/code>)|\[\[(\w+)\]\]/g, (all, code, w) => (code ? code : statusOf(w) ? badge(w.toLowerCase()) : all));
  if (glossary.length) {
    const at = html.indexOf('<aside class="glossary">');
    const end = at >= 0 ? html.indexOf('</aside>', at) + 8 : 0;
    html = applyGlossary(html, glossary, end);
  }
  return { html, headings, title, errors };
}

export function renderOutline(headings) {
  const items = headings.filter((h) => h.level <= 4);
  if (!items.length) return '';
  const min = Math.min(...items.map((h) => h.level));
  return `<ul>${items.map((h) => `<li class="ol-l${h.level - min}"><a href="#${h.id}" data-id="${h.id}">${esc(h.text)}</a></li>`).join('')}</ul>`;
}

export class BlockError extends Error {}
export function formatBlockErrors(errors) {
  return errors.map((e) => `block "${e.kind}" near line ${e.line}: ${e.msg}${e.example ? `\n  fix it like: \`\`\`${e.kind}\n  ${e.example}\n  \`\`\`` : ''}`).join('\n');
}
function stampLine(st, now) {
  const parts = [];
  if (st && st.author) parts.push(`<span class="who">${esc(st.author)}</span>`);
  parts.push(esc(st && st.created ? st.created : localTime(now.toISOString())));
  if (st && st.follows) parts.push(`follows: <a href="/#${esc(st.follows.id)}" target="_top">${esc(st.follows.title)}</a>`);
  return parts.join(' · ');
}
// The report page template is a small shell (templates/report.html) plus its CSS and JS in
// templates/report/*. Each `<!-- include report/x -->` line is replaced by that file's text, in order.
const TEMPLATES = path.join(here, '..', 'templates');
export function expandTemplate(tpl) {
  // (no-dialogs) also the shared inline confirm / toast, templates/inline-ui.js, used by the hub too
  return tpl.replace(/^<!-- include (report\/[\w.-]+|inline-ui\.js) -->\n/gm, (_, f) => fs.readFileSync(path.join(TEMPLATES, f), 'utf8'));
}
// The full report template (shell + parts), as one string.
export function reportTemplate() { return expandTemplate(fs.readFileSync(path.join(TEMPLATES, 'report.html'), 'utf8')); }
// Every file the report template is built from (for build ids and design-change watching).
export function reportTemplateFiles() {
  return [path.join(TEMPLATES, 'report.html'), path.join(TEMPLATES, 'inline-ui.js'), ...fs.readdirSync(path.join(TEMPLATES, 'report')).sort().map((f) => path.join(TEMPLATES, 'report', f))];
}
export function renderReport(md, { now = new Date(), template, strict = false, stamp = null, since = '', repoRoot, inline = false, displayTitle = '' } = {}) {
  const { meta, body } = parseFrontmatter(md.replace(/\r\n/g, '\n'));
  const { html: bodyHtml, headings, title, errors } = renderBody(body, { repoRoot });
  if (strict && errors.length) throw new BlockError(formatBlockErrors(errors));
  const html = since + bodyHtml;
  const tpl = expandTemplate(template ?? fs.readFileSync(path.join(here, '..', 'templates', 'report.html'), 'utf8'));
  const anchorSrc = fs.readFileSync(path.join(here, 'anchor.mjs'), 'utf8').replace(/^export /gm, '');
  const t = displayTitle || meta.title || title || 'Report';
  const vals = {
    TITLE: esc(t),
    DATE: meta.date ? esc(meta.date) : stampLine(stamp, now),
    OUTLINE: renderOutline(headings),
    // marks: this page went through the sanitizer; the serve-side CSP only trusts inline scripts outside them
    BODY: `${SANITIZE_MARK}${html}${SANITIZE_END}`,
    ANCHOR_JS: anchorSrc,
    TZ: JSON.stringify(config.timeZone),
    TZL: JSON.stringify(config.tzLabel ? ' ' + config.tzLabel : ''),
  };
  const libs = inline ? inlineLibs() + '\n<script>window.__VIZ_INLINE=1</script>' : '';
  const out = tpl.replace(/\{\{(TITLE|DATE|OUTLINE|BODY|ANCHOR_JS|TZ|TZL)\}\}/g, (_, k) => vals[k]);
  // Extra block styles live in templates/blocks.css (the template stays untouched).
  const styled = /figure class="chart chart-/.test(html) ? out.replace('</head>', () => `<style id="blocks-css">${BLOCKS_CSS()}</style>\n</head>`) : out;
  return libs ? styled.replace(/<\/body>(?![\s\S]*<\/body>)/i, () => libs + '\n</body>') /* the LAST one: a page script may hold that text */ : styled;
}

// ---------- prose lint ----------
// Warn on long text outside <details>: paragraphs > 40 words, sentences > 20 words, bullets > 25 words.
// (image layouts) opts.dir = the folder the image paths are relative to; with it the lint reads each image's size.
export function lintReport(md, opts = {}) {
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  const out = [];
  // images: a run of image-only lines (blank lines between them allowed), outside fences and <details>
  let run = [];
  const IMG_LINE = /^(?:!\[[^\]]*\]\([^)\s]+(?:\s+"[^"]*")?\)\s*)+$/;
  const endRun = () => {
    const n = run.reduce((a, r) => a + r.srcs.length, 0);
    if (n >= 4) out.push({ line: run[0].line, msg: `${n} images in a row: put them in an \`\`\`images gallery block (or \`\`\`images collapsed)` });
    for (const r of run) {
      if (r.srcs.length !== 1 || !r.alone || !opts.dir || /^(https?:|data:)/.test(r.srcs[0])) continue;
      let size = null; try { size = imageSize(path.resolve(opts.dir, decodeURIComponent(r.srcs[0]))); } catch {}
      if (!size || !size.w || !size.h) continue;
      const tall = size.h / size.w > 1.25, narrow = size.w < 480;
      if (tall || narrow) out.push({ line: r.line, msg: `image is ${tall ? 'tall' : 'narrow'} (${size.w}x${size.h}) but sits alone at full width: put it in a table cell, a sentence, or an \`\`\`images pair / gallery block` });
    }
    run = [];
  };
  let inFence = false, depth = 0, para = [], paraStart = 0;
  const words = (s) => s.replace(/`[^`]*`/g, 'x').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').split(/\s+/).filter(Boolean).length;
  const sentences = (s) => s.replace(/`[^`]*`/g, 'x').split(/(?<=[.!?])\s+(?=[A-Z0-9*"(])/);
  const check = (text, line, kind) => {
    const n = words(text);
    if (kind === 'paragraph' && n > 40) out.push({ line, msg: `paragraph has ${n} words (max 40)` });
    if (kind === 'bullet' && n > 25) out.push({ line, msg: `bullet has ${n} words (max 25, one line)` });
    for (const s of sentences(text)) { const k = words(s); if (k > 20) out.push({ line, msg: `sentence has ${k} words (max 20): "${s.slice(0, 60)}…"` }); }
  };
  const flush = () => { if (para.length) check(para.join(' '), paraStart, 'paragraph'); para = []; };
  lines.forEach((raw, i) => {
    const l = raw.trim(), n = i + 1;
    const imgLine = !inFence && depth === 0 && IMG_LINE.test(l);
    if (l && !imgLine) endRun();
    if (imgLine) {
      flush();
      run.push({ line: n, srcs: [...l.matchAll(/\]\(([^)\s]+)/g)].map((m) => m[1]), alone: !(lines[i - 1] || '').trim() && !(lines[i + 1] || '').trim() });
      return;
    }
    if (/^```/.test(l)) { flush(); inFence = !inFence; return; }
    if (inFence) return;
    depth += (l.match(/<details/g) || []).length;
    const closes = (l.match(/<\/details>/g) || []).length;
    if (depth > 0 || closes) { flush(); depth = Math.max(0, depth - closes); return; }
    if (!l || /^(#|\||<|>)/.test(l)) { flush(); return; }
    const b = l.match(/^(?:[-*+]|\d+\.)\s+(.*)$/);
    if (b) { flush(); check(b[1], n, 'bullet'); return; }
    if (!para.length) paraStart = n;
    para.push(l);
  });
  flush();
  endRun();
  out.push(...lintTableCells(lines));
  return out.sort((a, b) => a.line - b.line);
}

// Every table row must have as many cells as its header (a row that used "·" instead of "|"
// once pushed screenshots into the Status column). Outside fences only.
function lintTableCells(lines) {
  const out = [];
  const cells = (l) => l.replace(/\\\|/g, 'x').replace(/`[^`]*`/g, 'x').replace(/^\|/, '').replace(/\|$/, '').split('|').length;
  const SEP = /^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?$/;
  let inFence = false, head = 0;
  lines.forEach((raw, i) => {
    const l = raw.trim();
    if (/^```/.test(l)) { inFence = !inFence; head = 0; return; }
    if (inFence || !l.startsWith('|')) { head = 0; return; }
    if (!head) { if (SEP.test((lines[i + 1] || '').trim())) head = cells(l); return; }
    if (SEP.test(l)) return;
    const n = cells(l);
    if (n < head) out.push({ line: i + 1, msg: `table row has ${n} cells but the header has ${head}: use "|" between every cell (escape a literal one as \\|)` });
  });
  return out;
}
