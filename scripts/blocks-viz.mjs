// More chart / diagram blocks: Mermaid (sankey, quadrant, gantt, sequence, mindmap, pie, journey),
// Vega-Lite (radar, waterfall, heatmap, bullet, slope, dumbbell, scatter, multiples, combo) and a plain
// HTML scorecard. Each block renders inside figure.chart with a figcaption, a compact HTML table as the
// fallback (.v-fb, hidden once the library draws: .viz-on) and a <script class="viz"> the page upgrades.
// Colours are CSS variable names ("--c1", "var(--sok)"); the page resolves them, so light + dark match.
import { vizTag } from './viz.mjs';

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const num = (v) => (typeof v === 'number' ? v.toLocaleString('en-US') : esc(v));
const arr = Array.isArray;
const STATUSES = ['ok', 'watch', 'bad', 'info', 'done', 'open', 'blocked'];
const st = (s) => (STATUSES.includes(String(s || '').toLowerCase()) ? String(s).toLowerCase() : '');
const SVAR = { ok: '--sok', done: '--sok', watch: '--swatch', open: '--swatch', bad: '--sbad', blocked: '--sbad', info: '--sinfo' };
const pal = (i) => `--c${(i % 6) + 1}`;
const color = (status, i) => (st(status) ? SVAR[st(status)] : pal(i));
const base = (h) => ({ $schema: 'https://vega.github.io/schema/vega-lite/v5.json', width: 'container', height: h, autosize: { type: typeof h === 'object' ? 'fit-x' : 'fit', contains: 'padding' }, background: null });

// ---------- shared HTML ----------
function table(head, rows, numCols = []) {
  const th = head.map((h, i) => `<th${numCols.includes(i) ? ' class="num"' : ''}>${esc(h)}</th>`).join('');
  const tr = rows.map((r) => `<tr>${r.map((c, i) => `<td${numCols.includes(i) ? ' class="num"' : ''}>${c}</td>`).join('')}</tr>`).join('');
  return `<div class="tbl"><table><thead><tr>${th}</tr></thead><tbody>${tr}</tbody></table></div>`;
}
function figure(kind, spec, fallback, vizKind, src) {
  return `<figure class="chart chart-${kind}">${spec.title ? `<figcaption>${esc(spec.title)}</figcaption>` : ''}<div class="v-fb">${fallback}</div>${vizKind ? vizTag(vizKind, src) : ''}</figure>`;
}

// ---------- Mermaid helpers ----------
// Plain words only: strips characters that end a Mermaid statement or open a shape/link.
const mw = (s) => String(s ?? '').replace(/[:;#"`[\]{}<>|]/g, ' ').replace(/,/g, ' ').replace(/\s+/g, ' ').trim() || '-';
const init = (themeVariables, extra = {}) => `%%{init: ${JSON.stringify({ themeVariables, ...extra })}}%%`;
const v = (name) => `var(${name})`;

// ---------- sankey (Mermaid sankey-beta) ----------
// {title?, links:[{from,to,value}] | [[from,to,value]]}
const links = (j) => (arr(j) ? j : j.links || []).map((l) => (arr(l) ? { from: l[0], to: l[1], value: l[2] } : l));
const csv = (s) => { const t = String(s).replace(/"/g, "'"); return /[,\n]/.test(t) ? `"${t}"` : t; };
export function sankeyToMermaid(ls) {
  return [init({}, { sankey: { showValues: true, linkColor: v('--c1'), nodeAlignment: 'justify', width: 640, height: Math.max(220, ls.length * 34) } }), 'sankey-beta', '', ...ls.map((l) => `${csv(l.from)},${csv(l.to)},${+l.value}`)].join('\n');
}
function renderSankey(spec) {
  const ls = links(spec);
  return figure('sankey', spec, table(['From', 'To', 'Value'], ls.map((l) => [esc(l.from), esc(l.to), num(l.value)]), [2]), 'mm', sankeyToMermaid(ls));
}

// ---------- quadrant (Mermaid quadrantChart) ----------
// {title?, x:["Low effort","High effort"], y:["Low value","High value"],
//  quadrants:{topRight,topLeft,bottomLeft,bottomRight}, points:[{label,x:0..1,y:0..1,status?}]}
const QK = ['topRight', 'topLeft', 'bottomLeft', 'bottomRight'];
export function quadrantToMermaid(j) {
  const q = j.quadrants || {};
  const lines = [init({
    quadrant1Fill: v('--ok'), quadrant2Fill: v('--info'), quadrant3Fill: v('--dir'), quadrant4Fill: v('--mid'),
    quadrant1TextFill: v('--fg'), quadrant2TextFill: v('--fg'), quadrant3TextFill: v('--fg'), quadrant4TextFill: v('--fg'),
    quadrantPointFill: v('--c1'), quadrantPointTextFill: v('--fg'), quadrantXAxisTextFill: v('--mut'), quadrantYAxisTextFill: v('--mut'),
    quadrantInternalBorderStrokeFill: v('--bd'), quadrantExternalBorderStrokeFill: v('--bd'), quadrantTitleFill: v('--fg'),
  }, { quadrantChart: { chartWidth: 460, chartHeight: 420, pointLabelFontSize: 13, quadrantLabelFontSize: 15, xAxisLabelFontSize: 13, yAxisLabelFontSize: 13 } }), 'quadrantChart'];
  if (j.x) lines.push(`  x-axis ${mw(j.x[0])} --> ${mw(j.x[1])}`);
  if (j.y) lines.push(`  y-axis ${mw(j.y[0])} --> ${mw(j.y[1])}`);
  QK.forEach((k, i) => { if (q[k]) lines.push(`  quadrant-${i + 1} ${mw(q[k])}`); });
  j.points.forEach((p) => lines.push(`  ${mw(p.label)}: [${(+p.x).toFixed(3)}, ${(+p.y).toFixed(3)}]${st(p.status) ? ` color: ${v(SVAR[st(p.status)])}, radius: 7` : ' radius: 6'}`));
  return lines.join('\n');
}
const quadName = (j, p) => (j.quadrants || {})[p.y >= 0.5 ? (p.x >= 0.5 ? 'topRight' : 'topLeft') : (p.x >= 0.5 ? 'bottomRight' : 'bottomLeft')] || '';
function renderQuadrant(spec) {
  const fb = table(['Item', spec.x ? `${spec.x[0]} → ${spec.x[1]}` : 'x', spec.y ? `${spec.y[0]} → ${spec.y[1]}` : 'y', 'Quadrant'], spec.points.map((p) => [esc(p.label), num(p.x), num(p.y), esc(quadName(spec, p))]), [1, 2]);
  return figure('quadrant', spec, fb, 'mm', quadrantToMermaid(spec));
}

// ---------- gantt (Mermaid gantt) ----------
// {title?, tasks:[{label, start:"YYYY-MM-DD", end?:"YYYY-MM-DD", days?:n, section?, status?}]}
const GTAG = { done: 'done', ok: 'done', watch: 'active', open: 'active', bad: 'crit', blocked: 'crit' };
export function ganttToMermaid(j) {
  const lines = [init({
    taskBkgColor: v('--c1'), taskBorderColor: v('--c1'), taskTextColor: '#1d1d1b', taskTextDarkColor: '#1d1d1b', taskTextLightColor: '#1d1d1b', taskTextOutsideColor: v('--fg'),
    doneTaskBkgColor: v('--sok'), doneTaskBorderColor: v('--sok'), activeTaskBkgColor: v('--swatch'), activeTaskBorderColor: v('--swatch'),
    critBkgColor: v('--sbad'), critBorderColor: v('--sbad'), sectionBkgColor: v('--dir'), sectionBkgColor2: v('--card'), altSectionBkgColor: v('--card'),
    gridColor: v('--bd'), titleColor: v('--fg'), todayLineColor: v('--acc'),
  }, { gantt: { useWidth: 720, useMaxWidth: false, barHeight: 24, barGap: 6, fontSize: 13, sectionFontSize: 13, leftPadding: 110, topPadding: 30 } }), 'gantt', '  dateFormat YYYY-MM-DD', '  axisFormat %m-%d', '  todayMarker off'];
  let sec = null;
  j.tasks.forEach((t, i) => {
    const s = t.section ? mw(t.section) : 'Plan';
    if (s !== sec) { lines.push(`  section ${s}`); sec = s; }
    const tag = GTAG[st(t.status)];
    lines.push(`  ${mw(t.label)} :${tag ? tag + ', ' : ''}t${i}, ${t.start}, ${t.end || `${Math.max(1, +t.days || 1)}d`}`);
  });
  return lines.join('\n');
}
function renderGantt(spec) {
  const fb = table(['Task', 'Start', 'End', 'Status'], spec.tasks.map((t) => [esc(t.label), esc(t.start), esc(t.end || `+${t.days || 1} days`), t.status ? `<span class="badge b-${st(t.status)}">${esc(st(t.status))}</span>` : '']));
  return figure('gantt', spec, fb, 'mm', ganttToMermaid(spec));
}

// ---------- sequence (Mermaid sequenceDiagram) ----------
// {title?, steps:[{from, to, text, reply?:true}]}  (actors appear in first-use order)
export function sequenceToMermaid(j) {
  const actors = [];
  for (const s of j.steps) for (const a of [s.from, s.to]) if (!actors.includes(a)) actors.push(a);
  const id = (a) => `p${actors.indexOf(a)}`;
  const lines = [init({
    actorBkg: v('--card'), actorBorder: v('--bd'), actorTextColor: v('--fg'), actorLineColor: v('--bd'), signalColor: v('--mut'), signalTextColor: v('--fg'),
    labelBoxBkgColor: v('--card'), labelBoxBorderColor: v('--bd'), labelTextColor: v('--fg'), noteBkgColor: v('--info'), noteTextColor: v('--infof'), noteBorderColor: v('--bd'),
    sequenceNumberColor: v('--card'),
  }, { sequence: { mirrorActors: false, messageFontSize: 13, actorFontSize: 13, useMaxWidth: true } }), 'sequenceDiagram', '  autonumber'];
  actors.forEach((a) => lines.push(`  participant ${id(a)} as ${mw(a)}`));
  j.steps.forEach((s) => lines.push(`  ${id(s.from)}${s.reply ? '-->>' : '->>'}${id(s.to)}: ${mw(s.text)}`));
  return lines.join('\n');
}
function renderSequence(spec) {
  const fb = table(['#', 'From', 'To', 'Message'], spec.steps.map((s, i) => [String(i + 1), esc(s.from), esc(s.to), (s.reply ? '↩ ' : '') + esc(s.text)]), [0]);
  return figure('sequence', spec, fb, 'mm', sequenceToMermaid(spec));
}

// ---------- mindmap (Mermaid mindmap) ----------
// {title?, root:"Topic", children:["leaf" | {label, children:[...]}]}
const kids = (n) => (n && n.children) || [];
const nlabel = (n) => (typeof n === 'string' ? n : n.label);
export function mindmapToMermaid(j) {
  let k = 0;
  const lines = ['mindmap', `  root(("${mw(j.root)}"))`];
  const walk = (list, depth) => list.forEach((n) => { lines.push(`${'  '.repeat(depth)}m${++k}["${mw(nlabel(n))}"]`); walk(kids(n), depth + 1); });
  walk(j.children || [], 2);
  return lines.join('\n');
}
function renderMindmap(spec) {
  const ul = (list) => (list.length ? `<ul>${list.map((n) => `<li>${esc(nlabel(n))}${ul(kids(n))}</li>`).join('')}</ul>` : '');
  return figure('mindmap', spec, `<div class="mm-fb"><b>${esc(spec.root)}</b>${ul(spec.children || [])}</div>`, 'mm', mindmapToMermaid(spec));
}

// ---------- pie (Mermaid pie) ----------
// {title?, data:[{label, value}]}
export function pieToMermaid(j) {
  const tv = { pieStrokeColor: v('--card'), pieOuterStrokeColor: v('--bd'), pieStrokeWidth: '1.5px', pieOuterStrokeWidth: '1px', pieOpacity: '1',
    pieTitleTextColor: v('--fg'), pieLegendTextColor: v('--fg'), pieSectionTextColor: '#1d1d1b', pieLegendTextSize: '14px', pieSectionTextSize: '13px' };
  for (let i = 0; i < 12; i++) tv[`pie${i + 1}`] = v(color(j.data[i] && j.data[i].status, i));
  return [init(tv, { pie: { textPosition: 0.7 } }), 'pie showData', ...j.data.map((d) => `  "${mw(d.label)}" : ${+d.value}`)].join('\n');
}
function renderPie(spec) {
  const total = spec.data.reduce((a, d) => a + (+d.value || 0), 0) || 1;
  const fb = table(['Part', 'Value', 'Share'], spec.data.map((d) => [esc(d.label), num(d.value), `${Math.round(((+d.value || 0) / total) * 100)}%`]), [1, 2]);
  return figure('pie', spec, fb, 'mm', pieToMermaid(spec));
}

// ---------- journey (Mermaid journey) ----------
// {title?, sections:[{label, steps:[{label, score:1..5, who?:["Host"]}]}]}
export function journeyToMermaid(j) {
  const tv = { textColor: v('--fg'), faceColor: v('--card') };
  for (let i = 0; i < 8; i++) { tv[`fillType${i}`] = v(pal(i)); tv[`actor${i}`] = v(pal(i + 2)); }
  const lines = [init(tv), 'journey'];
  j.sections.forEach((s) => {
    lines.push(`  section ${mw(s.label)}`);
    s.steps.forEach((x) => lines.push(`    ${mw(x.label)}: ${Math.round(+x.score)}${x.who && x.who.length ? `: ${x.who.map(mw).join(', ')}` : ''}`));
  });
  return lines.join('\n');
}
function renderJourney(spec) {
  const rows = spec.sections.flatMap((s) => s.steps.map((x) => [esc(s.label), esc(x.label), `${'●'.repeat(Math.round(+x.score))}${'○'.repeat(5 - Math.round(+x.score))} ${num(x.score)}/5`, esc((x.who || []).join(', '))]));
  return figure('journey', spec, table(['Stage', 'Step', 'Feeling', 'Who'], rows), 'mm', journeyToMermaid(spec));
}

// ---------- radar (Vega-Lite; Mermaid 11.4.1 has no radar chart) ----------
// {title?, axes:["Speed","Cost",...], max?:5, series:[{name, values:[...], status?}]}
export function radarToVegaLite(j) {
  const n = j.axes.length, max = +j.max || Math.max(1, ...j.series.flatMap((s) => s.values));
  const pt = (i, r) => { const a = -Math.PI / 2 + (2 * Math.PI * i) / n; return { x: +(r * Math.cos(a)).toFixed(4), y: +(-r * Math.sin(a)).toFixed(4) }; };
  const grid = [0.25, 0.5, 0.75, 1].flatMap((r) => [...j.axes, j.axes[0]].map((_, i) => ({ ring: r, o: i, ...pt(i % n, r) })));
  const spokes = j.axes.map((a, i) => ({ ...pt(i, 1), x0: 0, y0: 0 }));
  const labels = j.axes.map((a, i) => { const p = pt(i, 1.16); return { ...p, label: String(a), al: Math.abs(p.x) < 0.05 ? 'center' : p.x > 0 ? 'left' : 'right' }; });
  const names = j.series.map((s, k) => String(s.name ?? `Series ${k + 1}`));
  const pts = j.series.flatMap((s, k) => [...s.values, s.values[0]].map((val, i) => ({ series: names[k], o: i, axis: String(j.axes[i % n]), value: i < n ? val : s.values[0], label: `${names[k]} · ${j.axes[i % n]}`, ...pt(i % n, (+val || 0) / max) })));
  const sc = (f) => ({ field: f, type: 'quantitative', axis: null, scale: { domain: [-1.5, 1.5] } });
  return { ...base(300), width: 300, autosize: { type: 'none' }, padding: 4,
    layer: [
      { data: { values: grid }, mark: { type: 'line', strokeWidth: 1 }, encoding: { x: sc('x'), y: sc('y'), detail: { field: 'ring' }, order: { field: 'o' }, color: { value: '--bd' } } },
      { data: { values: spokes }, mark: { type: 'rule', strokeWidth: 1 }, encoding: { x: sc('x0'), y: sc('y0'), x2: { field: 'x' }, y2: { field: 'y' }, color: { value: '--bd' } } },
      ...['left', 'center', 'right'].map((al) => ({ data: { values: labels.filter((l) => l.al === al) }, mark: { type: 'text', fontSize: 12, baseline: 'middle', align: al }, encoding: { x: sc('x'), y: sc('y'), text: { field: 'label' }, color: { value: '--mut' } } })),
      { data: { values: pts }, mark: { type: 'line', strokeWidth: 2.2, point: { size: 36, filled: true } }, encoding: { x: sc('x'), y: sc('y'), order: { field: 'o' },
        color: { field: 'series', type: 'nominal', title: null, scale: { domain: names, range: j.series.map((s, k) => color(s.status, k)) }, legend: names.length > 1 ? { orient: 'bottom' } : null },
        tooltip: [{ field: 'series' }, { field: 'axis' }, { field: 'value' }] } },
    ] };
}
function renderRadar(spec) {
  const fb = table(['Axis', ...spec.series.map((s, k) => s.name ?? `Series ${k + 1}`)], spec.axes.map((a, i) => [esc(a), ...spec.series.map((s) => num(s.values[i]))]), spec.series.map((_, k) => k + 1));
  return figure('radar', spec, fb, 'vl', radarToVegaLite(spec));
}

// ---------- waterfall / bridge ----------
// {title?, better?:"up"|"down", data:[{label, value, total?:true}]}  total with value = start level;
// total without value = running total so far.
export function waterfallRows(j) {
  let run = 0;
  return j.data.map((d, i) => {
    if (d.total) { if (typeof d.value === 'number') run = d.value; return { label: String(d.label), y0: 0, y1: run, value: run, delta: null, kind: 'total', i }; }
    const y0 = run; run += +d.value;
    return { label: String(d.label), y0, y1: run, value: +d.value, delta: +d.value, kind: 'step', i };
  });
}
export function waterfallToVegaLite(j) {
  const up = j.better !== 'down';
  const values = waterfallRows(j).map((r) => ({ ...r, top: Math.max(r.y0, r.y1), txt: r.kind === 'total' ? r.y1.toLocaleString('en-US') : `${r.delta > 0 ? '+' : r.delta < 0 ? '−' : ''}${Math.abs(r.delta).toLocaleString('en-US')}`,
    c: r.kind === 'total' ? '--c1' : (r.delta >= 0) === up ? '--sok' : '--sbad' }));
  return { ...base(240), data: { values },
    encoding: { x: { field: 'label', type: 'nominal', sort: null, title: null, axis: { labelAngle: 0, labelLimit: 90 } }, tooltip: [{ field: 'label' }, { field: 'txt', title: 'change' }, { field: 'y1', title: 'level', format: ',' }] },
    layer: [
      { mark: { type: 'bar', width: { band: 0.62 }, cornerRadius: 2 }, encoding: { y: { field: 'y0', type: 'quantitative', title: null, axis: { tickCount: 4 } }, y2: { field: 'y1' }, color: { field: 'c', type: 'nominal', scale: null, legend: null } } },
      { mark: { type: 'text', baseline: 'bottom', dy: -4, fontWeight: 600 }, encoding: { y: { field: 'top', type: 'quantitative' }, text: { field: 'txt' }, color: { value: '--fg' } } },
    ] };
}
function renderWaterfall(spec) {
  const fb = table(['Step', 'Change', 'Level'], waterfallRows(spec).map((r) => [esc(r.label), r.kind === 'total' ? '' : `${r.delta > 0 ? '+' : ''}${num(r.delta)}`, num(r.y1)]), [1, 2]);
  return figure('waterfall', spec, fb, 'vl', waterfallToVegaLite(spec));
}

// ---------- heatmap ----------
// {title?, x:["Mon",...], y:["Login",...], values:[[row for y[0]], [row for y[1]], ...]}
export function heatmapToVegaLite(j) {
  const values = j.y.flatMap((yy, r) => j.x.map((xx, c) => ({ x: String(xx), y: String(yy), value: j.values[r][c], label: `${yy} · ${xx}` })));
  return { ...base({ step: 34 }), data: { values },
    encoding: { x: { field: 'x', type: 'ordinal', sort: null, title: null, axis: { labelAngle: 0, orient: 'top', domain: false, ticks: false } }, y: { field: 'y', type: 'ordinal', sort: null, title: null, axis: { domain: false, ticks: false, labelLimit: 140 } } },
    layer: [
      { mark: { type: 'rect', cornerRadius: 3, stroke: '--card', strokeWidth: 2 }, encoding: { color: { field: 'value', type: 'quantitative', title: null, scale: { range: ['--info', '--c1'] }, legend: null }, tooltip: [{ field: 'y' }, { field: 'x' }, { field: 'value', format: ',' }] } },
      { mark: { type: 'text', fontSize: 12, fontWeight: 600 }, encoding: { text: { field: 'value', format: ',' }, color: { value: '--fg' } } },
    ] };
}
function renderHeatmap(spec) {
  const fb = table(['', ...spec.x], spec.y.map((yy, r) => [`<b>${esc(yy)}</b>`, ...spec.x.map((_, c) => num(spec.values[r][c]))]), spec.x.map((_, c) => c + 1));
  return figure('heatmap', spec, fb, 'vl', heatmapToVegaLite(spec));
}

// ---------- bullet (actual vs target) ----------
// {title?, rows:[{label, value, target, max?, better?:"up"|"down"}]}
const met = (r) => (r.better === 'down' ? r.value <= r.target : r.value >= r.target);
export function bulletToVegaLite(j) {
  // Rows have different units, so each row is drawn as % of its own target (target = 100).
  const values = j.rows.map((r) => { const max = +r.max || Math.max(+r.value, +r.target) * 1.15; return { label: String(r.label), value: +r.value, target: +r.target, pv: (100 * r.value) / r.target, pmax: (100 * max) / r.target, txt: (+r.value).toLocaleString('en-US'), c: met(r) ? '--sok' : '--swatch' }; });
  return { ...base({ step: 40 }), data: { values },
    encoding: { y: { field: 'label', type: 'nominal', sort: null, title: null, axis: { labelLimit: 150, domain: false, ticks: false } }, tooltip: [{ field: 'label' }, { field: 'value', title: 'actual', format: ',' }, { field: 'target', format: ',' }] },
    layer: [
      { mark: { type: 'bar', height: { band: 0.72 }, cornerRadius: 3 }, encoding: { x: { field: 'pmax', type: 'quantitative', title: '% of target', axis: { tickCount: 4 } }, color: { value: '--dir' } } },
      { mark: { type: 'bar', height: { band: 0.34 }, cornerRadiusEnd: 2 }, encoding: { x: { field: 'pv', type: 'quantitative' }, color: { field: 'c', type: 'nominal', scale: null, legend: null } } },
      { mark: { type: 'tick', thickness: 2.5, size: 24 }, encoding: { x: { datum: 100 }, color: { value: '--fg' } } },
      { mark: { type: 'text', align: 'left', dx: 6, fontWeight: 600, fontSize: 12 }, encoding: { x: { field: 'pv', type: 'quantitative' }, text: { field: 'txt' }, color: { value: '--fg' } } },
    ] };
}
function renderBullet(spec) {
  const fb = table(['Metric', 'Actual', 'Target', 'Status'], spec.rows.map((r) => [esc(r.label), num(r.value), num(r.target), met(r) ? '<span class="badge b-ok">ok</span>' : '<span class="badge b-watch">watch</span>']), [1, 2]);
  return figure('bullet', spec, fb, 'vl', bulletToVegaLite(spec));
}

// ---------- slope + dumbbell (same input) ----------
// {title?, from:"Before", to:"After", better?:"up"|"down", rows:[{label, before, after}]}
const moveColor = (r, better) => (r.after === r.before ? '--mut' : (r.after > r.before) === (better !== 'down') ? '--sok' : '--sbad');
const pairTable = (j) => table(['Item', j.from || 'Before', j.to || 'After', 'Change'], j.rows.map((r) => [esc(r.label), num(r.before), num(r.after), `${r.after - r.before > 0 ? '+' : ''}${num(+(r.after - r.before).toFixed(2))}`]), [1, 2, 3]);
export function slopeToVegaLite(j) {
  const from = j.from || 'Before', to = j.to || 'After';
  const values = j.rows.flatMap((r) => [{ label: String(r.label), side: from, o: 0, value: r.before, c: moveColor(r, j.better), end: `${r.before.toLocaleString('en-US')}` }, { label: String(r.label), side: to, o: 1, value: r.after, c: moveColor(r, j.better), end: `${r.label}  ${r.after.toLocaleString('en-US')}` }]);
  return { ...base(260), data: { values },
    encoding: { x: { field: 'side', type: 'ordinal', sort: [from, to], title: null, scale: { padding: 0.15 }, axis: { labelAngle: 0, orient: 'top', domain: false, ticks: false, labelFontWeight: 600, labelPadding: 10 } }, y: { field: 'value', type: 'quantitative', title: null, axis: null, scale: { zero: false, padding: 22 } }, color: { field: 'c', type: 'nominal', scale: null, legend: null } },
    layer: [
      { mark: { type: 'line', strokeWidth: 2.2 }, encoding: { detail: { field: 'label' }, tooltip: [{ field: 'label' }, { field: 'side' }, { field: 'value', format: ',' }] } },
      { mark: { type: 'point', filled: true, size: 50 } },
      { transform: [{ filter: 'datum.o === 0' }], mark: { type: 'text', align: 'right', dx: -8, fontSize: 12 }, encoding: { text: { field: 'end' }, color: { value: '--mut' } } },
      { transform: [{ filter: 'datum.o === 1' }], mark: { type: 'text', align: 'left', dx: 8, fontSize: 12, limit: 150 }, encoding: { text: { field: 'end' }, color: { value: '--fg' } } },
    ] };
}
export function dumbbellToVegaLite(j) {
  const from = j.from || 'Before', to = j.to || 'After';
  const rows = j.rows.map((r) => ({ label: String(r.label), before: r.before, after: r.after, c: moveColor(r, j.better) }));
  const dots = j.rows.flatMap((r) => [{ label: String(r.label), side: from, value: r.before }, { label: String(r.label), side: to, value: r.after }]);
  const y = { field: 'label', type: 'nominal', sort: null, title: null, axis: { labelLimit: 150, domain: false, ticks: false } };
  return { ...base({ step: 34 }),
    layer: [
      { data: { values: rows }, mark: { type: 'rule', strokeWidth: 3.5, strokeCap: 'round' }, encoding: { y, x: { field: 'before', type: 'quantitative', title: null, scale: { zero: false, padding: 20 }, axis: { tickCount: 4 } }, x2: { field: 'after' }, stroke: { field: 'c', type: 'nominal', scale: null, legend: null }, opacity: { value: 0.55 } } },
      { data: { values: dots }, mark: { type: 'point', filled: true, size: 90, opacity: 1 }, encoding: { y, x: { field: 'value', type: 'quantitative' },
        color: { field: 'side', type: 'nominal', title: null, scale: { domain: [from, to], range: ['--mut', '--c1'] }, legend: { orient: 'bottom', direction: 'horizontal' } },
        tooltip: [{ field: 'label' }, { field: 'side' }, { field: 'value', format: ',' }] } },
    ]};
}
const renderSlope = (spec) => figure('slope', spec, pairTable(spec), 'vl', slopeToVegaLite(spec));
const renderDumbbell = (spec) => figure('dumbbell', spec, pairTable(spec), 'vl', dumbbellToVegaLite(spec));

// ---------- scatter / bubble ----------
// {title?, x:"Effort (days)", y:"Impact", points:[{label, x, y, size?, status?}]}
export function scatterToVegaLite(j) {
  const bubble = j.points.some((p) => typeof p.size === 'number');
  const xs = j.points.map((p) => +p.x), mid = (Math.min(...xs) + Math.max(...xs)) / 2;
  const values = j.points.map((p, i) => ({ label: String(p.label), x: +p.x, y: +p.y, size: +p.size || 1, c: st(p.status) ? SVAR[st(p.status)] : '--c1', value: p.y, right: +p.x > mid && xs.length > 1 }));
  return { ...base(260), data: { values },
    encoding: { x: { field: 'x', type: 'quantitative', title: j.x || null, scale: { nice: true, padding: 16 }, axis: { tickCount: 5 } }, y: { field: 'y', type: 'quantitative', title: j.y || null, scale: { nice: true, padding: 16 }, axis: { tickCount: 4 } } },
    layer: [
      { mark: { type: 'circle', opacity: 0.85, stroke: '--card', strokeWidth: 1 }, encoding: { color: { field: 'c', type: 'nominal', scale: null, legend: null }, size: bubble ? { field: 'size', type: 'quantitative', legend: null, scale: { range: [60, 900] } } : { value: 90 }, tooltip: [{ field: 'label' }, { field: 'x', title: j.x || 'x' }, { field: 'y', title: j.y || 'y' }, ...(bubble ? [{ field: 'size' }] : [])] } },
      { transform: [{ filter: '!datum.right' }], mark: { type: 'text', align: 'left', dx: 10, dy: -8, fontSize: 11.5, limit: 120 }, encoding: { text: { field: 'label' }, color: { value: '--fg' } } },
      { transform: [{ filter: 'datum.right' }], mark: { type: 'text', align: 'right', dx: -10, dy: -8, fontSize: 11.5, limit: 120 }, encoding: { text: { field: 'label' }, color: { value: '--fg' } } },
    ] };
}
function renderScatter(spec) {
  const bubble = spec.points.some((p) => typeof p.size === 'number');
  const fb = table(['Item', spec.x || 'x', spec.y || 'y', ...(bubble ? ['Size'] : [])], spec.points.map((p) => [esc(p.label), num(p.x), num(p.y), ...(bubble ? [num(p.size)] : [])]), [1, 2, 3]);
  return figure('scatter', spec, fb, 'vl', scatterToVegaLite(spec));
}

// ---------- small multiples ----------
// {title?, labels:["W1","W2",...], panels:[{name, values:[...], status?}]}
export function multiplesToVegaLite(j) {
  const values = j.panels.flatMap((p, k) => p.values.map((val, i) => ({ panel: String(p.name), x: String(j.labels[i] ?? i), i, value: val, c: color(p.status, k), label: `${p.name} · ${j.labels[i] ?? i}` })));
  return { $schema: 'https://vega.github.io/schema/vega-lite/v5.json', background: null, data: { values }, columns: Math.min(j.panels.length, 3),
    facet: { field: 'panel', type: 'nominal', sort: j.panels.map((p) => String(p.name)), title: null, header: { labelFontSize: 12.5, labelFontWeight: 600, labelColor: '--fg', labelPadding: 4 } },
    spec: { width: 150, height: 80,
      layer: [
        { mark: { type: 'area', opacity: 0.18, interpolate: 'monotone' }, encoding: { x: { field: 'x', type: 'ordinal', sort: { field: 'i' }, title: null, axis: { labelAngle: 0, labelOverlap: true, labelFontSize: 10.5 } }, y: { field: 'value', type: 'quantitative', title: null, axis: { tickCount: 3, labelFontSize: 10.5 } }, color: { field: 'c', type: 'nominal', scale: null, legend: null } } },
        { mark: { type: 'line', strokeWidth: 2, interpolate: 'monotone', point: { size: 16 } }, encoding: { x: { field: 'x', type: 'ordinal', sort: { field: 'i' } }, y: { field: 'value', type: 'quantitative' }, color: { field: 'c', type: 'nominal', scale: null, legend: null }, tooltip: [{ field: 'panel' }, { field: 'x' }, { field: 'value', format: ',' }] } },
      ] },
    spacing: 18 };
}
function renderMultiples(spec) {
  const fb = table(['', ...spec.labels], spec.panels.map((p) => [`<b>${esc(p.name)}</b>`, ...spec.labels.map((_, i) => num(p.values[i]))]), spec.labels.map((_, i) => i + 1));
  return figure('multiples', spec, `<div class="hscroll">${fb}</div>`, 'vl', multiplesToVegaLite(spec));
}

// ---------- combo: bars + line, two axes ----------
// {title?, labels:[...], bars:{name, values:[...]}, line:{name, values:[...]}}
export function comboToVegaLite(j) {
  const values = j.labels.map((l, i) => ({ x: String(l), i, bar: j.bars.values[i], line: j.line.values[i], label: String(l) }));
  const x = { field: 'x', type: 'ordinal', sort: { field: 'i' }, title: null, axis: { labelAngle: 0, labelOverlap: true } };
  return { ...base(240), data: { values }, encoding: { x },
    layer: [
      { mark: { type: 'bar', width: { band: 0.6 }, cornerRadiusEnd: 3 }, encoding: { y: { field: 'bar', type: 'quantitative', title: `▮ ${j.bars.name}`, axis: { titleColor: '--c1', tickCount: 4 } }, color: { value: '--c1' }, tooltip: [{ field: 'x' }, { field: 'bar', title: j.bars.name, format: ',' }] } },
      { mark: { type: 'line', strokeWidth: 2.4, interpolate: 'monotone', point: { size: 34, filled: true } }, encoding: { y: { field: 'line', type: 'quantitative', title: `● ${j.line.name}`, axis: { orient: 'right', titleColor: '--c4', grid: false, tickCount: 4 } }, color: { value: '--c4' }, tooltip: [{ field: 'x' }, { field: 'line', title: j.line.name, format: ',' }] } },
    ], resolve: { scale: { y: 'independent' } } };
}
function renderCombo(spec) {
  const fb = table(['', spec.bars.name, spec.line.name], spec.labels.map((l, i) => [esc(l), num(spec.bars.values[i]), num(spec.line.values[i])]), [1, 2]);
  return figure('combo', spec, fb, 'vl', comboToVegaLite(spec));
}

// ---------- scorecard (plain HTML, no library) ----------
// {title?, rows:[{label, status, value?, target?, note?, owner?}]}
function renderScorecard(spec) {
  const has = (k) => spec.rows.some((r) => r[k] != null && r[k] !== '');
  const cols = [['label', 'Item'], ['status', 'Status'], ...[['value', 'Now'], ['target', 'Target'], ['owner', 'Owner'], ['note', 'Note']].filter(([k]) => has(k))];
  const cell = (r, k) => (k === 'status' ? `<span class="sc-st"><i class="sc-dot s-${st(r.status)}"></i>${esc(String(r.status).toLowerCase())}</span>` : k === 'label' ? `<b>${esc(r.label)}</b>` : k === 'value' || k === 'target' ? num(r[k] ?? '') : esc(r[k] ?? ''));
  const numCols = cols.map(([k], i) => (k === 'value' || k === 'target' ? i : -1)).filter((i) => i >= 0);
  return `<figure class="chart chart-scorecard">${spec.title ? `<figcaption>${esc(spec.title)}</figcaption>` : ''}${table(cols.map((c) => c[1]), spec.rows.map((r) => cols.map(([k]) => cell(r, k))), numCols)}</figure>`;
}

export const vizRenderers = {
  sankey: renderSankey, quadrant: renderQuadrant, gantt: renderGantt, sequence: renderSequence, mindmap: renderMindmap, pie: renderPie, journey: renderJourney,
  radar: renderRadar, waterfall: renderWaterfall, heatmap: renderHeatmap, bullet: renderBullet, slope: renderSlope, dumbbell: renderDumbbell,
  scatter: renderScatter, multiples: renderMultiples, combo: renderCombo, scorecard: renderScorecard,
};
export const VIZ_KINDS = Object.keys(vizRenderers);

// ---------- strict validation + "fix it like" examples ----------
export const VIZ_EX = {
  sankey: '{"links":[{"from":"Visits","to":"Sign-ups","value":120},{"from":"Sign-ups","to":"Paid","value":30}]}',
  quadrant: '{"x":["Low effort","High effort"],"y":["Low value","High value"],"quadrants":{"topLeft":"Do now","topRight":"Plan","bottomLeft":"Maybe","bottomRight":"Skip"},"points":[{"label":"Cache","x":0.2,"y":0.8}]}',
  gantt: '{"tasks":[{"label":"Build","start":"2026-12-01","end":"2026-12-05","status":"done"}]}',
  sequence: '{"steps":[{"from":"Phone","to":"Worker","text":"vote"},{"from":"Worker","to":"Phone","text":"ok","reply":true}]}',
  mindmap: '{"root":"Report kit","children":[{"label":"Blocks","children":["chart","flow"]},"Hub"]}',
  pie: '{"data":[{"label":"Queue","value":132},{"label":"Direct","value":236}]}',
  journey: '{"sections":[{"label":"Join","steps":[{"label":"Open link","score":5,"who":["Guest"]}]}]}',
  radar: '{"axes":["Speed","Cost","Safety"],"max":5,"series":[{"name":"Plan A","values":[4,2,5]}]}',
  waterfall: '{"better":"down","data":[{"label":"Before","value":120,"total":true},{"label":"Fix","value":-40},{"label":"Now","total":true}]}',
  heatmap: '{"x":["Mon","Tue"],"y":["Login","Vote"],"values":[[3,5],[0,2]]}',
  bullet: '{"rows":[{"label":"LCP s","value":2.1,"target":2.5,"better":"down"}]}',
  slope: '{"from":"Before","to":"After","better":"down","rows":[{"label":"Load ms","before":900,"after":600}]}',
  dumbbell: '{"from":"Before","to":"After","better":"down","rows":[{"label":"Load ms","before":900,"after":600}]}',
  scatter: '{"x":"Effort (days)","y":"Impact","points":[{"label":"Cache","x":2,"y":8,"size":5}]}',
  multiples: '{"labels":["W1","W2","W3"],"panels":[{"name":"Errors","values":[9,6,4]},{"name":"Visits","values":[3,5,8]}]}',
  combo: '{"labels":["W1","W2"],"bars":{"name":"Visits","values":[30,42]},"line":{"name":"Errors %","values":[4.2,2.9]}}',
  scorecard: '{"rows":[{"label":"Uptime","status":"ok","value":"99.9%","owner":"ops"},{"label":"Errors","status":"watch","note":"up 5%"}]}',
};
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const isNum = (x) => typeof x === 'number' && Number.isFinite(x);
// Throws a helpful Error, or returns false when the kind is not one of ours.
export function validateViz(kind, j) {
  const need = (c, m) => { if (!c) throw new Error(m); };
  const obj = (x) => x && typeof x === 'object' && !arr(x);
  const stOk = (x, where) => need(x == null || st(x), `${where}: status must be one of ${STATUSES.join(', ')}`);
  const list = (x, name, what) => need(arr(x) && x.length, `needs a non-empty "${name}" list (${what})`);
  switch (kind) {
    case 'sankey': {
      const ls = links(j);
      need(ls.length, 'needs "links":[{"from","to","value"}]');
      ls.forEach((l, i) => { need(l.from != null && l.to != null, `link ${i + 1} needs "from" and "to"`); need(isNum(l.value) && l.value > 0, `link ${i + 1} needs a positive number "value"`); need(String(l.from) !== String(l.to), `link ${i + 1} goes from "${l.from}" to itself`); });
      const out = new Map();
      ls.forEach((l) => out.set(String(l.from), [...(out.get(String(l.from)) || []), String(l.to)]));
      const seen = new Set(), stack = new Set();
      const dfs = (n, pathv) => { if (stack.has(n)) throw new Error(`links loop back (${[...pathv, n].join(' -> ')}); a sankey must flow one way`); if (seen.has(n)) return; seen.add(n); stack.add(n); (out.get(n) || []).forEach((m) => dfs(m, [...pathv, n])); stack.delete(n); };
      [...out.keys()].forEach((n) => dfs(n, []));
      return true;
    }
    case 'quadrant':
      need(obj(j), 'must be an object with "points"');
      list(j.points, 'points', '{"label","x":0..1,"y":0..1}');
      ['x', 'y'].forEach((a) => need(j[a] == null || (arr(j[a]) && j[a].length === 2), `"${a}" must be two labels, low end first: ["Low","High"]`));
      need(j.quadrants == null || (obj(j.quadrants) && Object.keys(j.quadrants).every((k) => QK.includes(k))), `"quadrants" keys must be ${QK.join(', ')}`);
      j.points.forEach((p, i) => { need(p && p.label != null, `point ${i + 1} needs "label"`); ['x', 'y'].forEach((a) => need(isNum(p[a]) && p[a] >= 0 && p[a] <= 1, `point ${i + 1} ("${p.label}"): "${a}" must be a number from 0 to 1`)); stOk(p.status, `point ${i + 1}`); });
      return true;
    case 'gantt':
      need(obj(j), 'must be an object with "tasks"');
      list(j.tasks, 'tasks', '{"label","start":"YYYY-MM-DD","end":"YYYY-MM-DD"}');
      j.tasks.forEach((t, i) => {
        need(t && t.label != null, `task ${i + 1} needs "label"`);
        need(DATE.test(String(t.start)), `task ${i + 1} ("${t.label}"): "start" must be a date like "2026-12-01"`);
        need(t.end != null || isNum(t.days), `task ${i + 1} ("${t.label}"): add "end" (date) or "days" (number)`);
        need(t.end == null || (DATE.test(String(t.end)) && t.end >= t.start), `task ${i + 1} ("${t.label}"): "end" must be a date on or after "start"`);
        stOk(t.status, `task ${i + 1}`);
      });
      return true;
    case 'sequence':
      need(obj(j), 'must be an object with "steps"');
      list(j.steps, 'steps', '{"from","to","text"}');
      j.steps.forEach((s, i) => need(s && s.from != null && s.to != null && s.text != null, `step ${i + 1} needs "from", "to" and "text"`));
      return true;
    case 'mindmap': {
      need(obj(j) && j.root != null, 'needs "root" (the centre topic)');
      list(j.children, 'children', 'strings or {"label","children"}');
      const walk = (l, d) => l.forEach((n, i) => { need(typeof n === 'string' || (n && n.label != null), `a branch at depth ${d} (item ${i + 1}) needs "label"`); need(d <= 4, 'keep the mindmap to 4 levels deep'); if (n && n.children) { need(arr(n.children), `"children" of "${n.label}" must be a list`); walk(n.children, d + 1); } });
      walk(j.children, 1);
      return true;
    }
    case 'pie':
      need(obj(j), 'must be an object with "data"');
      list(j.data, 'data', '{"label","value"}');
      j.data.forEach((d, i) => { need(d && d.label != null && isNum(d.value) && d.value >= 0, `item ${i + 1} needs "label" and a number "value" (0 or more)`); stOk(d.status, `item ${i + 1}`); });
      need(j.data.length <= 8, `a pie reads badly with ${j.data.length} parts; keep 8 or fewer (use chart hbar)`);
      return true;
    case 'journey':
      need(obj(j), 'must be an object with "sections"');
      list(j.sections, 'sections', '{"label","steps":[...]}');
      j.sections.forEach((s, i) => { need(s && s.label != null, `section ${i + 1} needs "label"`); need(arr(s.steps) && s.steps.length, `section ${i + 1} ("${s.label}") needs "steps"`); s.steps.forEach((x, k) => { need(x && x.label != null, `section "${s.label}" step ${k + 1} needs "label"`); need(isNum(x.score) && x.score >= 1 && x.score <= 5, `section "${s.label}" step ${k + 1}: "score" must be 1 (bad) to 5 (great)`); need(x.who == null || arr(x.who), `section "${s.label}" step ${k + 1}: "who" must be a list of names`); }); });
      return true;
    case 'radar':
      need(obj(j), 'must be an object with "axes" and "series"');
      need(arr(j.axes) && j.axes.length >= 3, 'needs at least 3 "axes" (names of the spokes)');
      list(j.series, 'series', '{"name","values":[...]}');
      need(j.max == null || (isNum(j.max) && j.max > 0), '"max" must be a positive number');
      j.series.forEach((s, i) => { need(arr(s.values) && s.values.length === j.axes.length && s.values.every((x) => isNum(x) && x >= 0), `series ${i + 1}${s.name ? ` ("${s.name}")` : ''} needs ${j.axes.length} numbers (0 or more) in "values", one per axis`); stOk(s.status, `series ${i + 1}`); });
      return true;
    case 'waterfall':
      need(obj(j), 'must be an object with "data"');
      list(j.data, 'data', '{"label","value"} steps; {"label","total":true} for a level');
      need(j.better == null || ['up', 'down'].includes(j.better), '"better" must be "up" or "down"');
      need(j.data[0].total && isNum(j.data[0].value), 'start with the starting level: {"label":"Before","value":120,"total":true}');
      j.data.forEach((d, i) => { need(d && d.label != null, `item ${i + 1} needs "label"`); need(d.total || isNum(d.value), `item ${i + 1} ("${d.label}") needs a number "value" (the change), or "total":true`); });
      return true;
    case 'heatmap':
      need(obj(j), 'must be an object with "x", "y" and "values"');
      need(arr(j.x) && j.x.length && arr(j.y) && j.y.length, 'needs "x" (column names) and "y" (row names)');
      need(arr(j.values) && j.values.length === j.y.length, `"values" needs ${j.y.length} rows, one per "y" name`);
      j.values.forEach((r, i) => need(arr(r) && r.length === j.x.length && r.every(isNum), `values row ${i + 1} ("${j.y[i]}") needs ${j.x.length} numbers, one per "x" name`));
      return true;
    case 'bullet':
      need(obj(j), 'must be an object with "rows"');
      list(j.rows, 'rows', '{"label","value","target"}');
      j.rows.forEach((r, i) => { need(r && r.label != null && isNum(r.value) && isNum(r.target), `row ${i + 1} needs "label", number "value" (actual) and number "target"`); need(r.better == null || ['up', 'down'].includes(r.better), `row ${i + 1}: "better" must be "up" or "down"`); });
      return true;
    case 'slope': case 'dumbbell':
      need(obj(j), 'must be an object with "rows"');
      list(j.rows, 'rows', '{"label","before","after"}');
      need(j.better == null || ['up', 'down'].includes(j.better), '"better" must be "up" or "down"');
      j.rows.forEach((r, i) => need(r && r.label != null && isNum(r.before) && isNum(r.after), `row ${i + 1} needs "label", number "before" and number "after"`));
      return true;
    case 'scatter':
      need(obj(j), 'must be an object with "points"');
      list(j.points, 'points', '{"label","x","y","size"?}');
      j.points.forEach((p, i) => { need(p && p.label != null && isNum(p.x) && isNum(p.y), `point ${i + 1} needs "label", number "x" and number "y"`); need(p.size == null || (isNum(p.size) && p.size > 0), `point ${i + 1}: "size" must be a positive number`); stOk(p.status, `point ${i + 1}`); });
      return true;
    case 'multiples':
      need(obj(j), 'must be an object with "labels" and "panels"');
      list(j.labels, 'labels', 'x-axis names, e.g. weeks');
      list(j.panels, 'panels', '{"name","values":[...]}');
      j.panels.forEach((p, i) => { need(p && p.name != null, `panel ${i + 1} needs "name"`); need(arr(p.values) && p.values.length === j.labels.length && p.values.every(isNum), `panel ${i + 1} ("${p.name}") needs ${j.labels.length} numbers in "values", one per label`); stOk(p.status, `panel ${i + 1}`); });
      need(j.panels.length <= 9, 'keep small multiples to 9 panels or fewer');
      return true;
    case 'combo':
      need(obj(j), 'must be an object with "labels", "bars" and "line"');
      list(j.labels, 'labels', 'x-axis names');
      ['bars', 'line'].forEach((k) => need(obj(j[k]) && j[k].name != null && arr(j[k].values) && j[k].values.length === j.labels.length && j[k].values.every(isNum), `"${k}" needs {"name","values":[${j.labels.length} numbers]}`));
      return true;
    case 'scorecard':
      need(obj(j), 'must be an object with "rows"');
      list(j.rows, 'rows', '{"label","status","value"?,"note"?,"owner"?}');
      j.rows.forEach((r, i) => { need(r && r.label != null, `row ${i + 1} needs "label"`); need(st(r.status), `row ${i + 1} ("${r.label}"): "status" must be one of ${STATUSES.join(', ')}`); });
      return true;
    default: return false;
  }
}
