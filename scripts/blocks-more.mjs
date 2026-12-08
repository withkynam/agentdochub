// Decision cards, glossary, callouts, path links, strict block validation, "since last report".
import fs from 'node:fs';
import path from 'node:path';
import { validateViz, VIZ_EX } from './blocks-viz.mjs';
import { itemKey } from './blocks-extra.mjs';

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const cleanId = (s) => String(s || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);
const words = (s) => String(s || '').trim().split(/\s+/).filter(Boolean).length;

// ---------- decision ----------
// {id?, question, options:[string | {id?, label, note?}], recommended: <option id or label>, why}
let decCount = 0;
export function resetDecisionCount() { decCount = 0; }
export function decisionOptions(spec) {
  return (spec.options || []).map((o, i) => {
    const x = typeof o === 'string' ? { label: o } : o;
    return { id: cleanId(x.id || `o${i + 1}`), label: String(x.label), note: x.note || '' };
  });
}
export function decisionId(spec, n) { return cleanId(spec.id || `d${n}`); }
export function renderDecision(spec) {
  const id = decisionId(spec, ++decCount), opts = decisionOptions(spec);
  const rec = opts.find((o) => o.id === spec.recommended || o.label === spec.recommended);
  const btns = opts.map((o) => `<button type="button" class="dopt${rec && rec.id === o.id ? ' rec' : ''}" data-dec="${id}" data-opt="${o.id}"><b>${esc(o.label)}</b>${rec && rec.id === o.id ? '<span class="rtag">Recommended</span>' : ''}${o.note ? `<span class="dnote">${esc(o.note)}</span>` : ''}</button>`);
  return `<figure class="decision" data-dec="${id}"><div class="dq"><span class="dlabel">Decision for you</span>${esc(spec.question)}</div>` +
    `<div class="dopts">${btns.join('')}</div>` +
    (rec ? `<div class="dwhy"><b>Recommended: ${esc(rec.label)}.</b> ${esc(spec.why || '')}</div>` : '') +
    `<div class="dstate" aria-live="polite">Not decided yet.</div></figure>`;
}

// ---------- glossary ----------
// {"term":"meaning", ...} or [{term, meaning}]
export function glossaryEntries(spec) {
  return Array.isArray(spec) ? spec.map((x) => ({ term: String(x.term), meaning: String(x.meaning) })) : Object.entries(spec).map(([term, meaning]) => ({ term, meaning: String(meaning) }));
}
export function renderGlossary(spec) {
  const e = glossaryEntries(spec);
  return `<aside class="glossary"><div class="gh">Words used here</div><dl>${e.map((x) => `<div><dt>${esc(x.term)}</dt><dd>${esc(x.meaning)}</dd></div>`).join('')}</dl></aside>`;
}
// Wrap later occurrences of each term (outside code, links, headings, svg, glossary itself) with a tooltip.
export function applyGlossary(html, entries, startAt) {
  if (!entries.length) return html;
  const head = html.slice(0, startAt), tail = html.slice(startAt);
  const sorted = [...entries].sort((a, b) => b.term.length - a.term.length);
  const re = new RegExp(`(^|[^A-Za-z0-9_-])(${sorted.map((e) => e.term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?![A-Za-z0-9_])`, 'gi');
  const skip = /^<(code|pre|a|h[1-6]|svg|script|style|abbr|button|figcaption|aside|summary|textarea)\b/i;
  let depth = 0, stack = [];
  const out = tail.split(/(<[^>]+>)/).map((seg) => {
    if (seg.startsWith('<')) {
      const close = seg.match(/^<\/([a-z0-9]+)/i);
      if (close && stack.length && stack[stack.length - 1] === close[1].toLowerCase()) { stack.pop(); depth--; }
      else if (skip.test(seg) && !seg.endsWith('/>')) { stack.push(seg.match(/^<([a-z0-9]+)/i)[1].toLowerCase()); depth++; }
      return seg;
    }
    if (depth > 0 || !seg.trim()) return seg;
    return seg.replace(re, (all, pre, term) => {
      const e = entries.find((x) => x.term.toLowerCase() === term.toLowerCase());
      return `${pre}<abbr class="gl" tabindex="0" data-def="${esc(e.meaning)}" title="${esc(e.meaning)}">${term}</abbr>`;
    });
  });
  return head + out.join('');
}

// ---------- callouts: > [!needs-you] text ----------
// Known types get their colour; any other type ([!note], [!info], [!question] ...) is a neutral note box
// titled with its own name, so a raw "[!note]" never shows in the page.
const CALLOUTS = { 'needs-you': 'Needs you', warning: 'Warning', done: 'Done', tip: 'Tip' };
export function applyCallouts(html) {
  return html.replace(/<blockquote>\s*<p>\[!([a-z][a-z0-9-]{0,30})\]\s*([\s\S]*?)<\/blockquote>/gi, (all, kind, body) => {
    const k = kind.toLowerCase();
    if (CALLOUTS[k]) return `<div class="callout co-${k}"><div class="co-h">${CALLOUTS[k]}</div><p>${body}</div>`;
    const title = k.replace(/-+/g, ' ').replace(/^./, (c) => c.toUpperCase());
    return `<div class="callout co-note"><div class="co-h">${title}</div><p>${body}</div>`;
  });
}

// ---------- `path/in/repo` -> vscode://file link ----------
export function findRepoRoot(start = process.cwd()) {
  let d = path.resolve(start);
  for (;;) {
    if (fs.existsSync(path.join(d, '.git'))) return d;
    const up = path.dirname(d);
    if (up === d) return null;
    d = up;
  }
}
export function linkPaths(html, root) {
  if (!root) return html;
  return html.replace(/(<pre[\s\S]*?<\/pre>)|<code>([^<\s]+?)<\/code>/g, (all, pre, text) => {
    if (pre) return pre;
    const m = text.match(/^((?:\.{0,2}\/)?[A-Za-z0-9_.@\[\]()-]+(?:\/[A-Za-z0-9_.@\[\]()-]+)+\/?)(?::(\d+))?$/);
    if (!m) return all;
    const rel = m[1].replace(/&amp;/g, '&');
    const abs = path.isAbsolute(rel) ? rel : path.join(root, rel);
    if (!abs.startsWith(root) && !path.isAbsolute(rel)) return all;
    if (!fs.existsSync(abs)) return all;
    return `<a class="path" href="vscode://file${encodeURI(abs)}${m[2] ? ':' + m[2] : ''}" title="Open in VS Code"><code>${text}</code></a>`;
  });
}

// ---------- strict validation ----------
const EX = {
  kpi: '[{"label":"Commits","value":368,"status":"ok"}]',
  chart: '{"type":"bar","data":[{"label":"A","value":3}]}',
  flow: '{"steps":["Branch","Queue","Main"]}',
  timeline: '{"events":[{"date":"12-06","label":"Main went red","status":"bad"}]}',
  progress: '{"items":[{"label":"Specs","done":3,"total":4}]}',
  compare: '{"rows":[{"label":"Load ms","before":900,"after":600,"better":"down"}]}',
  checklist: '{"items":["Run the phone test",{"text":"Add env ids","done":true}]}',
  graph: '{"nodes":[{"id":"a"},{"id":"b"}],"edges":[["a","b"]]}',
  decision: '{"question":"Enforce the e2e gate?","options":["Yes","Not yet"],"recommended":"Yes","why":"Stops untested UI."}',
  glossary: '{"merge queue":"the gate before main"}',
};
export const blockExample = (k) => EX[k] || VIZ_EX[k] || '';
const STATUSES = ['ok', 'watch', 'bad', 'info', 'done', 'open', 'blocked'];
export function validateBlock(kind, j) {
  const need = (c, m) => { if (!c) throw new Error(m); };
  const arr = (x) => Array.isArray(x);
  const stOk = (x) => x == null || STATUSES.includes(String(x).toLowerCase());
  switch (kind) {
    case 'kpi':
      need(arr(j) && j.length, 'must be a non-empty JSON array of tiles');
      j.forEach((k, i) => { need(k && k.label != null && k.value != null, `tile ${i + 1} needs "label" and "value"`); need(stOk(k.status), `tile ${i + 1}: status must be one of ${STATUSES.join(', ')}`); need(k.trend == null || (arr(k.trend) && k.trend.every((v) => typeof v === 'number')), `tile ${i + 1}: "trend" must be a list of numbers`); });
      break;
    case 'chart':
      need(['bar', 'hbar', 'stacked', 'donut', 'line'].includes(j.type), '"type" must be bar, hbar, stacked, donut or line');
      if (j.type === 'line') need(arr(j.series) && j.series.length && j.series.every((s) => arr(s.values)), 'line needs "series":[{"name","values":[...]}]');
      else need(arr(j.data) && j.data.length, 'needs a non-empty "data" list');
      if (j.type === 'stacked') j.data.forEach((d, i) => need(arr(d.parts), `row ${i + 1} needs "parts"`));
      else if (j.type !== 'line') j.data.forEach((d, i) => need(d.label != null && typeof d.value === 'number', `item ${i + 1} needs "label" and a number "value"`));
      break;
    case 'flow': need(arr(j) || arr(j.steps), 'needs "steps"'); break;
    case 'timeline': { const ev = arr(j) ? j : j.events; need(arr(ev) && ev.length, 'needs "events"'); ev.forEach((e, i) => need(e.date != null && e.label != null, `event ${i + 1} needs "date" and "label"`)); break; }
    case 'progress': { const it = arr(j) ? j : j.items; need(arr(it) && it.length, 'needs "items"'); it.forEach((x, i) => need(x.label != null && typeof x.done === 'number' && typeof x.total === 'number', `item ${i + 1} needs "label", number "done" and number "total"`)); break; }
    case 'compare': need(arr(j.rows) && j.rows.length, 'needs "rows"'); j.rows.forEach((r, i) => need(r.label != null && 'before' in r && 'after' in r, `row ${i + 1} needs "label", "before", "after"`)); break;
    case 'checklist': { const it = arr(j) ? j : j.items; need(arr(it) && it.length, 'needs "items"'); it.forEach((x, i) => need(typeof x === 'string' || (x && x.text), `item ${i + 1} needs "text"`)); break; }
    case 'graph': {
      need(arr(j.nodes) && j.nodes.length, 'needs "nodes"');
      const ids = new Set(j.nodes.map((n) => (typeof n === 'string' ? n : n.id)));
      (j.edges || []).forEach((e, i) => { const [a, b] = arr(e) ? e : [e.from, e.to]; need(ids.has(a) && ids.has(b), `edge ${i + 1} (${a} -> ${b}) names a node that does not exist`); });
      break;
    }
    case 'decision': {
      need(j.question, 'needs "question"');
      const o = decisionOptions(j);
      need(o.length >= 2, 'needs at least 2 "options"');
      need(j.recommended == null || o.some((x) => x.id === j.recommended || x.label === j.recommended), `"recommended" must match an option (${o.map((x) => x.label).join(' / ')})`);
      need(j.recommended == null || j.why, 'add "why" (one short sentence) for the recommendation');
      break;
    }
    case 'glossary': glossaryEntries(j).forEach((e) => need(words(e.meaning) <= 6 && words(e.meaning) > 0, `"${e.term}": meaning must be 1-6 words (has ${words(e.meaning)})`)); break;
    default: validateViz(kind, j); break;
  }
}

// ---------- "since last report" ----------
const fence = (md, kind) => [...md.matchAll(new RegExp('^```' + kind + '[^\\n]*\\n([\\s\\S]*?)^```', 'gm'))].map((m) => { try { return JSON.parse(m[1]); } catch { return null; } }).filter(Boolean);
const headings = (md) => md.split('\n').filter((l) => /^#{2,3}\s/.test(l)).map((l) => l.replace(/^#+\s+/, '').replace(/\s*\{#[^}]+\}\s*$/, '').trim());
function checklistItems(md, state) {
  const out = [];
  fence(md, 'checklist').forEach((spec, n) => {
    const id = cleanId(spec.id || `list${n + 1}`), items = Array.isArray(spec) ? spec : spec.items || [];
    const L = (state.lists || {})[id] || {}, hashed = Object.keys(L).some((k) => /^t[0-9a-z]+(-\d+)?$/.test(k)), seen = {};
    items.forEach((it, i) => {
      const x = typeof it === 'string' ? { text: it } : it;
      // same keys as the page: text hash (duplicates -2, -3..), old position key only for a never-migrated list
      let iid = x.id ? cleanId(x.id) : itemKey(x.text);
      if (!x.id) { seen[iid] = (seen[iid] || 0) + 1; if (seen[iid] > 1) iid += `-${seen[iid]}`; }
      const s = L[iid] || (!x.id && !hashed ? L[`i${i + 1}`] : undefined);
      out.push({ text: x.text, done: s ? !!s.done : !!x.done });
    });
  });
  return out;
}
function decisions(md, state) {
  return fence(md, 'decision').map((spec, n) => {
    const id = decisionId(spec, n + 1), opts = decisionOptions(spec), s = (state.decisions || {})[id];
    const ch = s && s.choice ? opts.find((o) => o.id === s.choice) : null;
    return { question: spec.question, choice: ch ? ch.label : null };
  });
}
const kpis = (md) => Object.fromEntries(fence(md, 'kpi').flat().map((k) => [String(k.label), k.value]));
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return {}; } };

// prev = {md, checklist, decisions}, next = {md}. Returns {added:[], removed:[], done:[], todo:[], decided:[], kpi:[]}.
export function sinceDiff(prev, next) {
  const ph = headings(prev.md), nh = headings(next.md);
  const pc = checklistItems(prev.md, prev.checklist || {}), nc = checklistItems(next.md, {});
  const pd = decisions(prev.md, prev.decisions || {});
  const pk = kpis(prev.md), nk = kpis(next.md);
  return {
    added: nh.filter((h) => !ph.includes(h)),
    removed: ph.filter((h) => !nh.includes(h)),
    done: nc.filter((c) => c.done && !pc.some((p) => p.text === c.text && p.done)).map((c) => c.text),
    todo: nc.filter((c) => !c.done && !pc.some((p) => p.text === c.text)).map((c) => c.text),
    decided: pd.filter((d) => d.choice).map((d) => `${d.question} → ${d.choice}`),
    kpi: Object.keys(nk).filter((k) => k in pk && String(pk[k]) !== String(nk[k])).map((k) => `${k}: ${pk[k]} → ${nk[k]}`),
  };
}
export function sinceFromDir(prevDir, nextMd) {
  return sinceDiff({ md: fs.readFileSync(path.join(prevDir, 'report.md'), 'utf8'), checklist: readJson(path.join(prevDir, 'checklist.json')), decisions: readJson(path.join(prevDir, 'decisions.json')) }, { md: nextMd });
}
export function renderSince(d, prevTitle) {
  const rows = [['New sections', d.added, 'info'], ['Done since', d.done, 'done'], ['New todo', d.todo, 'open'], ['You decided', d.decided, 'ok'], ['Numbers changed', d.kpi, 'watch'], ['Dropped sections', d.removed, 'info']].filter((r) => r[1].length);
  if (!rows.length) return `<aside class="since"><div class="sh2">Since last report${prevTitle ? ` (${esc(prevTitle)})` : ''}</div><p class="mut">No changes in sections, todos, decisions or numbers.</p></aside>`;
  return `<aside class="since"><div class="sh2">Since last report${prevTitle ? ` (${esc(prevTitle)})` : ''}</div>${rows.map(([h, items, s]) => `<div class="srow"><span class="badge b-${s}">${h}</span><ul>${items.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>`).join('')}</aside>`;
}
