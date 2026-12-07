// Translate our JSON blocks to Mermaid text and Vega-Lite specs.
// The page keeps the hand-drawn SVG as a fallback; the browser swaps in Mermaid / Vega-Lite
// when the vendored libraries load (from the hub at /vendor/, or inlined with --inline-libs).
// Colors are CSS variable names ("--c1"); the page resolves them, so light + dark both match.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ST = ['ok', 'watch', 'bad', 'info', 'done', 'open', 'blocked'];
const st = (s) => (ST.includes(String(s || '').toLowerCase()) ? String(s).toLowerCase() : '');
const SVAR = { ok: '--sok', done: '--sok', watch: '--swatch', open: '--swatch', bad: '--sbad', blocked: '--sbad', info: '--sinfo' };
const color = (status, i) => (st(status) ? SVAR[st(status)] : `--c${(i % 6) + 1}`);

// JSON safe inside <script type="application/json">
export function vizTag(kind, src) {
  const body = (typeof src === 'string' ? JSON.stringify(src) : JSON.stringify(src)).replace(/</g, '\\u003c');
  return `<script type="application/json" class="viz" data-kind="${kind}">${body}</script>`;
}

const base = (h) => ({ $schema: 'https://vega.github.io/schema/vega-lite/v5.json', width: 'container', height: h, autosize: { type: typeof h === 'object' ? 'fit-x' : 'fit', contains: 'padding' }, background: null });

export function chartToVegaLite(spec) {
  const t = spec.type;
  if (t === 'bar' || t === 'hbar') {
    const values = spec.data.map((d, i) => ({ label: String(d.label), value: +d.value || 0, c: st(d.status) ? SVAR[st(d.status)] : '--c1', i }));
    const horiz = t === 'hbar';
    const cat = { field: 'label', type: 'nominal', sort: null, title: null, axis: { labelLimit: 180, labelAngle: horiz ? 0 : -0 } };
    const val = { field: 'value', type: 'quantitative', title: null, axis: { grid: true, tickCount: 4 } };
    const enc = horiz ? { y: cat, x: val } : { x: cat, y: val };
    return { ...base(horiz ? { step: 30 } : 220), data: { values },
      encoding: { ...enc, tooltip: [{ field: 'label' }, { field: 'value', format: ',' }] },
      layer: [
        { mark: { type: 'bar', cornerRadiusEnd: 3, [horiz ? 'height' : 'width']: { band: 0.62 } }, encoding: { color: { field: 'c', type: 'nominal', scale: null, legend: null } } },
        { mark: horiz ? { type: 'text', align: 'left', dx: 5, fontWeight: 600 } : { type: 'text', baseline: 'bottom', dy: -4, fontWeight: 600 }, encoding: { text: { field: 'value', format: ',' }, color: { value: '--fg' } } },
      ] };
  }
  if (t === 'stacked') {
    const keys = [];
    for (const d of spec.data) for (const p of d.parts || []) if (!keys.find((k) => k.label === p.label)) keys.push({ label: p.label, c: color(p.status, keys.length) });
    const values = spec.data.flatMap((d, i) => (d.parts || []).map((p) => ({ row: String(d.label), part: String(p.label), value: +p.value || 0, order: keys.findIndex((k) => k.label === p.label), i })));
    return { ...base({ step: 34 }), data: { values },
      mark: { type: 'bar', height: { band: 0.62 } },
      encoding: {
        y: { field: 'row', type: 'nominal', sort: null, title: null, axis: { labelLimit: 160 } },
        x: { field: 'value', type: 'quantitative', stack: 'zero', title: null, axis: { tickCount: 4 } },
        color: { field: 'part', type: 'nominal', title: null, scale: { domain: keys.map((k) => k.label), range: keys.map((k) => k.c) }, legend: { orient: 'bottom', direction: 'horizontal' } },
        order: { field: 'order' },
        tooltip: [{ field: 'row', title: 'row' }, { field: 'part', title: 'part' }, { field: 'value', format: ',' }],
      } };
  }
  if (t === 'donut') {
    const values = spec.data.map((d, i) => ({ label: String(d.label), value: +d.value || 0, c: color(d.status, i) }));
    const total = values.reduce((a, d) => a + d.value, 0);
    return { ...base(200), data: { values },
      layer: [
        { mark: { type: 'arc', innerRadius: 58, outerRadius: 92, padAngle: 0.01 },
          encoding: { theta: { field: 'value', type: 'quantitative', stack: true },
            color: { field: 'label', type: 'nominal', title: null, sort: null, scale: { domain: values.map((d) => d.label), range: values.map((d) => d.c) }, legend: { orient: 'right', labelLimit: 220 } },
            tooltip: [{ field: 'label' }, { field: 'value', format: ',' }] } },
        { mark: { type: 'text', fontSize: 24, fontWeight: 700, text: total.toLocaleString('en-US') }, encoding: { color: { value: '--fg' } } },
      ] };
  }
  if (t === 'line') {
    const labels = spec.labels || [];
    const series = spec.series || [];
    const values = series.flatMap((s) => (s.values || []).map((v, i) => ({ x: String(labels[i] ?? i), i, series: String(s.name ?? ''), value: v })));
    return { ...base(220), data: { values },
      encoding: {
        x: { field: 'x', type: 'ordinal', sort: { field: 'i' }, title: null, axis: { labelAngle: 0, labelOverlap: true } },
        y: { field: 'value', type: 'quantitative', title: null, axis: { tickCount: 4 } },
        color: { field: 'series', type: 'nominal', title: null, scale: { domain: series.map((s) => String(s.name ?? '')), range: series.map((s, k) => color(s.status, k)) }, legend: series.length > 1 ? { orient: 'bottom' } : null },
        tooltip: [{ field: 'series' }, { field: 'x' }, { field: 'value', format: ',' }],
      },
      mark: { type: 'line', point: { size: 30 }, strokeWidth: 2.2, interpolate: 'monotone' } };
  }
  return null;
}

export function sparkToVegaLite(values, status) {
  return { ...base(26), padding: 2, data: { values: values.map((v, i) => ({ i, v })) },
    mark: { type: 'line', strokeWidth: 2, interpolate: 'monotone' },
    encoding: { x: { field: 'i', type: 'quantitative', axis: null }, y: { field: 'v', type: 'quantitative', axis: null, scale: { zero: false } }, color: { value: color(status, 0) } },
    config: { view: { stroke: null } } };
}

// Mermaid label: quoted, no characters that break the parser.
const mt = (s) => String(s ?? '').replace(/"/g, '#quot;').replace(/</g, '#lt;').replace(/>/g, '#gt;').replace(/\n/g, ' ');
const mq = (s) => `"${mt(s)}"`;
const classDefs = () => [
  'classDef ok fill:var(--ok),stroke:var(--sok),color:var(--okf)',
  'classDef watch fill:var(--mid),stroke:var(--swatch),color:var(--midf)',
  'classDef bad fill:var(--bad),stroke:var(--sbad),color:var(--badf)',
  'classDef info fill:var(--info),stroke:var(--sinfo),color:var(--infof)',
].map((l) => '  ' + l);
const stClass = (s) => ({ ok: 'ok', done: 'ok', watch: 'watch', open: 'watch', bad: 'bad', blocked: 'bad', info: 'info' })[st(s)] || '';

export function flowToMermaid(steps) {
  const dir = steps.length <= 4 ? 'LR' : 'TD';
  const lines = [`flowchart ${dir}`];
  steps.forEach((s, i) => {
    lines.push(`  n${i}["${mt(s.label)}${s.note ? `<br/><small>${mt(s.note)}</small>` : ''}"]`);
  });
  for (let i = 0; i < steps.length - 1; i++) lines.push(`  n${i} --> n${i + 1}`);
  lines.push(...classDefs());
  steps.forEach((s, i) => { if (stClass(s.status)) lines.push(`  class n${i} ${stClass(s.status)}`); });
  return lines.join('\n');
}

export function timelineToMermaid(events) {
  // A vertical chain reads better than Mermaid's "timeline" chart (tiny text, no status colors).
  const lines = ['flowchart TD'];
  events.forEach((e, i) => lines.push(`  t${i}["<b>${mt(e.date)}</b>  ${mt(e.label)}"]`));
  for (let i = 0; i < events.length - 1; i++) lines.push(`  t${i} --- t${i + 1}`);
  lines.push(...classDefs());
  events.forEach((e, i) => { if (stClass(e.status)) lines.push(`  class t${i} ${stClass(e.status)}`); });
  return lines.join('\n');
}

export function graphToMermaid(nodes, edges) {
  const ids = new Map(nodes.map((n, i) => [n.id, `g${i}`]));
  const lines = ['flowchart LR'];
  nodes.forEach((n) => lines.push(`  ${ids.get(n.id)}[${mq(n.label || n.id)}]`));
  for (const e of edges) lines.push(`  ${ids.get(e.from)} -->${e.label ? `|${mq(e.label)}|` : ''} ${ids.get(e.to)}`);
  lines.push(...classDefs());
  nodes.forEach((n) => { if (stClass(n.status)) lines.push(`  class ${ids.get(n.id)} ${stClass(n.status)}`); });
  return lines.join('\n');
}

const here = path.dirname(fileURLToPath(import.meta.url));
export const VENDOR = ['mermaid.min.js', 'vega.min.js', 'vega-lite.min.js', 'vega-embed.min.js'];
export const vendorPath = (name) => path.join(here, 'vendor', name);
// Inline every library into the page (big: ~3.7 MB). Default is to load them from the hub.
export function inlineLibs() {
  return VENDOR.map((n) => `<script>${fs.readFileSync(vendorPath(n), 'utf8').replace(/<\/script/gi, '<\\/script')}</script>`).join('\n');
}
