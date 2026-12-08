// More fenced-JSON blocks: line chart, sparkline, progress, compare, checklist, graph. Inline SVG/HTML only.
import { vizTag, sparkToVegaLite, graphToMermaid } from './viz.mjs';
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const ST = ['ok', 'watch', 'bad', 'info', 'done', 'open', 'blocked'];
const st = (s) => (ST.includes(String(s || '').toLowerCase()) ? String(s).toLowerCase() : '');
const num = (v) => (typeof v === 'number' ? v.toLocaleString('en-US') : esc(v));
const cap = (t) => (t ? `<figcaption>${esc(t)}</figcaption>` : '');

// line: {title?, labels:[...], series:[{name, values:[...], status?}]}
export function lineSvg(spec, W) {
  const labels = spec.labels || [], series = spec.series || [];
  const all = series.flatMap((s) => s.values || []).filter((v) => typeof v === 'number');
  const max = Math.max(1, ...all), min = Math.min(0, ...all), h = W > 500 ? 220 : 200, l = 36, r = 24, t = 14, b = 30;
  const n = Math.max(2, labels.length || Math.max(...series.map((s) => (s.values || []).length))), cw = W - l - r, ch = h - t - b;
  const x = (i) => l + (i / (n - 1)) * cw, y = (v) => t + ch - ((v - min) / (max - min || 1)) * ch;
  const grid = [0, 0.5, 1].map((f) => { const v = min + (max - min) * f; return `<line class="base" x1="${l}" x2="${W - r}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}"/><text class="ax" x="${l - 6}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end">${Math.round(v).toLocaleString('en-US')}</text>`; }).join('');
  const step = Math.ceil(labels.length / (W > 500 ? 10 : 5));
  const xl = labels.map((lb, i) => (i % step === 0 || i === labels.length - 1 ? `<text class="ax" x="${x(i).toFixed(1)}" y="${h - 8}" text-anchor="middle">${esc(lb)}</text>` : '')).join('');
  const lines = series.map((s, k) => {
    const cls = st(s.status) ? `s-${st(s.status)}` : `c${(k % 6) + 1}`;
    const pts = (s.values || []).map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`);
    const last = (s.values || []).length - 1;
    return `<polyline class="ln ${cls}" points="${pts.join(' ')}"/>` + (s.values || []).map((v, i) => `<circle class="${cls}" cx="${x(i).toFixed(1)}" cy="${y(v).toFixed(1)}" r="${i === last ? 4 : 2.5}"><title>${esc(s.name)} · ${esc(labels[i] ?? i)}: ${num(v)}</title></circle>`).join('') +
      (last >= 0 ? `<text class="val" x="${Math.min(W - 4, x(last) + 6).toFixed(1)}" y="${(y(s.values[last]) - 8).toFixed(1)}" text-anchor="end">${num(s.values[last])}</text>` : '');
  }).join('');
  return `<svg viewBox="0 0 ${W} ${h}" role="img">${grid}${xl}${lines}</svg>`;
}
export function lineLegend(spec) {
  return (spec.series || []).length > 1 ? `<div class="legend">${spec.series.map((s, k) => `<span><i class="${st(s.status) ? `s-${st(s.status)}` : `c${(k % 6) + 1}`}"></i>${esc(s.name)}</span>`).join('')}</div>` : '';
}

export function sparkline(values, status) {
  const v = (values || []).filter((x) => typeof x === 'number');
  if (v.length < 2) return '';
  const w = 100, h = 26, max = Math.max(...v), min = Math.min(...v);
  const pts = v.map((n, i) => `${((i / (v.length - 1)) * (w - 4) + 2).toFixed(1)},${(h - 3 - ((n - min) / (max - min || 1)) * (h - 6)).toFixed(1)}`);
  const cls = st(status) ? `s-${st(status)}` : 'c1';
  return `<div class="spark-wrap"><svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true"><polyline class="ln ${cls}" points="${pts.join(' ')}"/></svg>${vizTag('vl', sparkToVegaLite(v, status))}</div>`;
}

// progress: {title?, items:[{label, done, total, status?}]}
export function renderProgress(spec) {
  const items = Array.isArray(spec) ? spec : spec.items || [];
  if (!items.length) throw new Error('progress block needs items');
  const rows = items.map((it) => {
    const pct = it.total ? Math.max(0, Math.min(100, Math.round((it.done / it.total) * 100))) : 0;
    const cls = st(it.status) || (pct >= 100 ? 'done' : pct >= 50 ? 'info' : 'watch');
    return `<div class="pg"><div class="pg-h"><span>${esc(it.label)}</span><b>${num(it.done)} / ${num(it.total)} <span class="mut">${pct}%</span></b></div><div class="pg-t"><div class="pg-f s-${cls}" style="width:${pct}%"></div></div></div>`;
  });
  return `<figure class="chart chart-progress">${cap(spec.title)}${rows.join('')}</figure>`;
}

// compare: {title?, before:"Before", after:"After", rows:[{label, before, after, better:"up"|"down", unit?}]}
export function renderCompare(spec) {
  const rows = spec.rows || [];
  if (!rows.length) throw new Error('compare block needs rows');
  const body = rows.map((r) => {
    const a = +r.before, b = +r.after, d = b - a, has = Number.isFinite(d);
    const good = !has || d === 0 ? '' : (d > 0) === ((r.better || 'up') === 'up') ? 'good' : 'worse';
    const arrow = !has ? '' : d === 0 ? '→' : d > 0 ? '▲' : '▼';
    const pct = has && a ? ` (${d > 0 ? '+' : ''}${Math.round((d / a) * 100)}%)` : '';
    const u = r.unit ? ` ${esc(r.unit)}` : '';
    return `<tr><td>${esc(r.label)}</td><td class="num">${num(r.before)}${u}</td><td class="num">${num(r.after)}${u}</td><td class="num dl ${good}">${has ? `${arrow} ${d > 0 ? '+' : ''}${num(Math.round(d * 100) / 100)}${pct}` : ''}</td></tr>`;
  });
  return `<figure class="chart chart-compare">${cap(spec.title)}<div class="tbl"><table><thead><tr><th></th><th>${esc(spec.before || 'Before')}</th><th>${esc(spec.after || 'After')}</th><th>Change</th></tr></thead><tbody>${body.join('')}</tbody></table></div></figure>`;
}

// checklist: {id?, title?, items:[{id?, text, done?}]} - state lives in <report>/checklist.json when served
let clCount = 0;
export function resetChecklistCount() { clCount = 0; }
// stable checklist item key from its text: "t" + 32-bit FNV-1a of the trimmed, space-collapsed text, base 36
export function itemKey(text) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return 't' + h.toString(36);
}
export function renderChecklist(spec) {
  const items = (Array.isArray(spec) ? spec : spec.items || []).map((x) => (typeof x === 'string' ? { text: x } : x));
  if (!items.length) throw new Error('checklist block needs items');
  const id = String(spec.id || `list${++clCount}`).replace(/[^A-Za-z0-9_-]/g, '');
  // ticks are keyed by a stable hash of the item text (adding or reordering rows keeps each tick on its text);
  // data-old = the former position key (i1, i2..) so the page can move an old tick over once
  const seen = {};
  const li = items.map((it, i) => {
    let iid = it.id ? String(it.id).replace(/[^A-Za-z0-9_-]/g, '') : itemKey(it.text);
    if (!it.id) { seen[iid] = (seen[iid] || 0) + 1; if (seen[iid] > 1) iid += `-${seen[iid]}`; }
    return `<li><label><input type="checkbox" data-cl="${id}" data-item="${iid}"${it.id ? '' : ` data-old="i${i + 1}"`}${it.done ? ' checked' : ''}${it.done ? ' data-default="1"' : ''}><span>${esc(it.text)}</span></label></li>`;
  });
  const done = items.filter((x) => x.done).length;
  return `<figure class="chart checklist" data-cl="${id}">${spec.title ? `<figcaption>${esc(spec.title)} <span class="mut cl-n">${done} / ${items.length}</span></figcaption>` : ''}<ul>${li.join('')}</ul></figure>`;
}

// graph: {title?, nodes:[{id, label?, status?}], edges:[[from,to] | {from,to,label?}]}  laid out left -> right
export function renderGraph(spec) {
  const nodes = (spec.nodes || []).map((n) => (typeof n === 'string' ? { id: n } : n));
  const edges = (spec.edges || []).map((e) => (Array.isArray(e) ? { from: e[0], to: e[1] } : e)).filter((e) => nodes.find((n) => n.id === e.from) && nodes.find((n) => n.id === e.to));
  if (!nodes.length) throw new Error('graph block needs nodes');
  // layer = longest path from a root; back edges (cycles) ignored
  const layer = {}, out = {}, seen = {}, onStack = {};
  for (const e of edges) (out[e.from] ||= []).push(e.to);
  const back = new Set();
  const dfs = (u) => { seen[u] = onStack[u] = 1; for (const v of out[u] || []) { if (onStack[v]) back.add(`${u}>${v}`); else if (!seen[v]) dfs(v); } onStack[u] = 0; };
  nodes.forEach((n) => { if (!seen[n.id]) dfs(n.id); });
  const fwd = edges.filter((e) => !back.has(`${e.from}>${e.to}`));
  nodes.forEach((n) => (layer[n.id] = 0));
  for (let k = 0; k < nodes.length; k++) for (const e of fwd) layer[e.to] = Math.max(layer[e.to], layer[e.from] + 1);
  const cols = [];
  nodes.forEach((n) => (cols[layer[n.id]] ||= []).push(n));
  const bw = 150, bh = 44, gx = 70, gy = 18;
  const pos = {};
  cols.forEach((c, i) => c.forEach((n, j) => (pos[n.id] = { x: 4 + i * (bw + gx), y: 4 + j * (bh + gy) })));
  const W = 8 + cols.length * bw + (cols.length - 1) * gx, H = 8 + Math.max(...cols.map((c) => c.length)) * (bh + gy) - gy;
  const paths = edges.map((e) => {
    const a = pos[e.from], b = pos[e.to], x1 = a.x + bw, y1 = a.y + bh / 2, x2 = b.x - 4, y2 = b.y + bh / 2, mx = (x1 + x2) / 2;
    const d = b.x > a.x ? `M${x1} ${y1} C${mx} ${y1} ${mx} ${y2} ${x2} ${y2}` : `M${a.x + bw / 2} ${a.y + bh} C${a.x + bw / 2} ${H} ${b.x + bw / 2} ${H} ${b.x + bw / 2} ${b.y + bh + 4}`;
    return `<path class="arr" d="${d}" marker-end="url(#gh)"/>` + (e.label ? `<text class="fn" x="${mx}" y="${(y1 + y2) / 2 - 4}" text-anchor="middle">${esc(e.label)}</text>` : '');
  });
  const boxes = nodes.map((n) => {
    const p = pos[n.id], s = st(n.status), label = String(n.label || n.id);
    const short = label.length > 20 ? label.slice(0, 19) + '…' : label;
    return `<g><title>${esc(label)}</title><rect class="fbox${s ? ` fb-${s}` : ''}" x="${p.x}" y="${p.y}" width="${bw}" height="${bh}" rx="9"/><text class="fl" x="${p.x + bw / 2}" y="${p.y + bh / 2 + 5}" text-anchor="middle">${esc(short)}</text></g>`;
  });
  const defs = '<defs><marker id="gh" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path class="arrh" d="M0 0 L10 5 L0 10 z"/></marker></defs>';
  return `<figure class="chart chart-graph">${cap(spec.title)}<div class="hscroll"><svg viewBox="0 0 ${W} ${H}" style="min-width:${Math.min(W, 1400)}px" role="img">${defs}${paths.join('')}${boxes.join('')}</svg></div>${vizTag('mm', graphToMermaid(nodes, edges))}</figure>`;
}
