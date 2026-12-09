// Export ▾ (was the PDF button): templates/report/keys.js run against a small stand-in page.
// Covers the remembered toggles, what a PDF export puts on the page (html.pc / html.ph, the comments list, diagram
// highlights), the clean-up after printing, the panel the hub bar and the report page both show, and the page markup.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

import { reportTemplate } from '../report-lib.mjs';
const KEYS = fs.readFileSync(new URL('../../templates/report/keys.js', import.meta.url), 'utf8');
const HUB = fs.readFileSync(new URL('../../templates/hub.html', import.meta.url), 'utf8');
const REP = reportTemplate();

// ---- a tiny DOM: ids, classes, a tree, events. Selectors: "#id", ".class", "a .b" (last part decides), "x,y" ----
class El {
  constructor(tag, doc) { this.tagName = String(tag).toUpperCase(); this.doc = doc; this.children = []; this.parentNode = null; this.dataset = {}; this.style = {}; this.attrs = {}; this._cls = new Set(); this.textContent = ''; this.id = ''; this.L = {}; }
  get className() { return [...this._cls].join(' '); }
  set className(v) { this._cls = new Set(String(v).split(/\s+/).filter(Boolean)); }
  get classList() { const s = this._cls; return { add: (...a) => a.forEach((x) => s.add(x)), remove: (...a) => a.forEach((x) => s.delete(x)), contains: (x) => s.has(x), toggle: (x, on) => { const v = on === undefined ? !s.has(x) : !!on; if (v) s.add(x); else s.delete(x); return v; } }; }
  appendChild(c) { if (c.parentNode) c.remove(); c.parentNode = this; this.children.push(c); return c; }
  remove() { if (!this.parentNode) return; const k = this.parentNode.children; k.splice(k.indexOf(this), 1); this.parentNode = null; }
  setAttribute(k, v) { this.attrs[k] = String(v); } getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  addEventListener(t, f) { (this.L[t] = this.L[t] || []).push(f); }
  contains(n) { for (; n; n = n.parentNode) if (n === this) return true; return false; }
  closest() { return null; } focus() { this.doc.activeElement = this; }
  getBoundingClientRect() { return { top: 0, left: 0, right: 100, bottom: 36, width: 100, height: 36 }; }
  get offsetWidth() { return 300; }
  all() { return this.children.flatMap((c) => [c, ...c.all()]); }
  get text() { return this.textContent + this.children.map((c) => c.text).join(' '); }
  querySelectorAll(sel) { const parts = sel.split(',').map((s) => s.trim().split(/\s+/).pop()); return this.all().filter((e) => parts.some((p) => (p[0] === '#' ? e.id === p.slice(1) : p[0] === '.' ? e._cls.has(p.slice(1)) : false))); }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  click() { if (this.onclick) this.onclick.call(this, { stopPropagation() {}, target: this }); }
}

function page({ protocol = 'http:', threads = [], stored = null, fetchFails = false } = {}) {
  const L = {}, mem = new Map(); if (stored) mem.set('hub.exp', JSON.stringify(stored));
  const doc = new El('#document'); doc.doc = doc;
  const html = new El('html', doc), head = new El('head', doc), body = new El('body', doc);
  doc.appendChild(html); html.appendChild(head); html.appendChild(body);
  doc.documentElement = html; doc.head = head; doc.body = body; html.scrollHeight = 2000;
  doc.createElement = (t) => new El(t, doc); doc.getElementById = (id) => doc.querySelector('#' + id);
  const add = (parent, tag, id, cls) => { const e = new El(tag, doc); if (id) e.id = id; if (cls) e.className = cls; parent.appendChild(e); return e; };
  const main = add(body, 'main', 'doc'); const viz = add(main, 'div', '', 'viz-out'); const node = add(viz, 'g', '', 'hl-hit');
  const exportBtn = add(body, 'button', 'exportBtn'), topMore = add(body, 'button', 'topMore');
  const printed = [];
  const win = {
    document: doc, location: { protocol, pathname: '/r/x/' }, innerHeight: 800, innerWidth: 1440, scrollY: 0, console,
    localStorage: { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)) },
    addEventListener: (t, f) => { (L[t] = L[t] || []).push(f); },
    setTimeout: (f) => { f(); return 0; }, clearTimeout() {},
    fetch: (u) => (fetchFails ? Promise.reject(new Error('down')) : Promise.resolve({ json: () => Promise.resolve(u === 'comments' ? { threads } : {}) })),
    // what the "printer" sees at the moment the print window opens
    print: () => printed.push({ pc: html.classList.contains('pc'), ph: html.classList.contains('ph'), list: main.querySelector('#printComments'), nodeMarked: node.classList.contains('hl-hit') }),
  };
  win.window = win; win.parent = win; win.top = win;
  vm.runInNewContext(KEYS, win);
  const fire = (t) => (L[t] || []).forEach((f) => f({ type: t }));
  const settle = () => new Promise((r) => setImmediate(r));
  return { win, doc, html, main, node, exportBtn, topMore, printed, mem, fire, settle };
}
const T = [
  { id: 'a', status: 'open', anchor: { quote: 'Ship on Monday' }, messages: [{ author: 'you', text: 'Is Monday safe?' }, { author: 'claude', text: 'Yes, tests are green.' }, { author: 'you', text: 'gone', deleted: true }] },
  { id: 'b', status: 'resolved', anchor: { quote: 'Two flaky tests' }, messages: [{ author: 'you', text: 'Fixed?' }] },
  { id: 'c', status: 'deleted', anchor: { quote: 'old' }, messages: [{ author: 'you', text: 'never shown' }] },
];

test('export prefs: first use = comments off, highlights on; a change is remembered in this browser', () => {
  const p = page();
  assert.deepEqual({ ...p.win.__exportPrefs() }, { comments: false, highlights: true, format: 'pdf' });
  p.win.__exportPrefs({ comments: true });
  p.win.__exportPrefs({ highlights: false });
  assert.deepEqual(JSON.parse(p.mem.get('hub.exp')), { comments: true, highlights: false });
  // a second page (the hub bar and the report page share the storage) reads the same choice
  assert.deepEqual({ ...page({ stored: { comments: true, highlights: false } }).win.__exportPrefs() }, { comments: true, highlights: false, format: 'pdf' });
  // junk in storage never breaks the defaults
  assert.deepEqual({ ...page({ stored: { comments: 'yes', highlights: null } }).win.__exportPrefs() }, { comments: false, highlights: true, format: 'pdf' });
  // the Format choice (PDF / HTML) is remembered too
  p.win.__exportPrefs({ format: 'html' }); assert.equal(page({ stored: JSON.parse(p.mem.get('hub.exp')) }).win.__exportPrefs().format, 'html');
});

test('PDF export honours the toggles: comments as a list after the report, highlights keep their marks', async () => {
  const p = page({ threads: T });
  p.win.__export({ format: 'pdf', comments: true, highlights: true }); await p.settle();
  assert.equal(p.printed.length, 1);
  const a = p.printed[0];
  assert.ok(a.pc && a.ph && a.nodeMarked);
  assert.equal(a.list.parentNode, p.main);
  assert.equal(p.main.children[p.main.children.length - 1], a.list, 'the list comes after the report');
  const text = a.list.text;
  assert.match(text, /Comments \(2\)/);                       // the deleted thread is left out
  assert.match(text, /1\. “Ship on Monday”/);
  assert.match(text, /You: Is Monday safe\?/);
  assert.match(text, /Claude: Yes, tests are green\./);
  assert.match(text, /2\. “Two flaky tests” \(resolved\)/);
  assert.doesNotMatch(text, /gone|never shown/);
});

test('PDF export without comments and highlights: no list, no marks; all of it is put back after printing', async () => {
  const p = page({ threads: T });
  p.win.__export({ format: 'pdf', comments: false, highlights: false }); await p.settle();
  assert.deepEqual({ ...p.printed[0], list: !!p.printed[0].list }, { pc: false, ph: false, list: false, nodeMarked: false });
  p.fire('afterprint');
  assert.ok(p.node.classList.contains('hl-hit') && !p.node.classList.contains('hl-off'), 'the diagram highlight is back on screen');
  // with comments: the list and both print modes leave the page again
  p.win.__export({ comments: true, highlights: true }); await p.settle();
  assert.ok(p.main.querySelector('#printComments'));
  p.fire('afterprint');
  assert.equal(p.main.querySelector('#printComments'), null);
  assert.ok(!p.html.classList.contains('pc') && !p.html.classList.contains('ph'));
});

test('PDF export uses the remembered toggles when none are passed; __pdf (older callers) still works', async () => {
  const p = page({ threads: T, stored: { comments: true, highlights: false } });
  p.win.__export(); await p.settle();
  assert.deepEqual([p.printed[0].pc, p.printed[0].ph, !!p.printed[0].list], [true, false, true]);
  p.fire('afterprint');
  p.win.__pdf(false); await p.settle();
  assert.deepEqual([p.printed[1].pc, p.printed[1].ph, !!p.printed[1].list], [false, false, false]);
});

test('PDF export still prints when the comments cannot be loaded, or there are none (no empty "Comments (0)" page)', async () => {
  const down = page({ fetchFails: true });
  down.win.__export({ comments: true, highlights: true }); await down.settle();
  assert.equal(down.printed.length, 1); assert.equal(down.printed[0].list, null);
  const none = page({ threads: [T[2]] });
  none.win.__export({ comments: true, highlights: true }); await none.settle();
  assert.equal(none.printed.length, 1); assert.equal(none.printed[0].list, null);
});

test("the browser's own Print (Ctrl/Cmd+P) applies the remembered highlights choice", () => {
  const off = page({ stored: { comments: true, highlights: false } });
  off.fire('beforeprint');
  assert.ok(!off.html.classList.contains('ph') && !off.html.classList.contains('pc') && !off.node.classList.contains('hl-hit'));
  off.fire('afterprint');
  assert.ok(off.node.classList.contains('hl-hit'));
  const on = page();
  on.fire('beforeprint');
  assert.ok(on.html.classList.contains('ph') && on.node.classList.contains('hl-hit'));
});

test('export panel: PDF + HTML formats, two switches showing the remembered choice, a flip is saved at once, Export runs it', async () => {
  const p = page({ threads: T, stored: { comments: false, highlights: true } });
  let closed = 0;
  const host = p.doc; // the hub passes its own document; the report page passes its own
  const panel = p.win.__exportPanel(host, () => closed++);
  assert.ok(host.getElementById('expp-css'), 'the panel brings its own styles to the document that shows it');
  assert.equal(panel.getAttribute('role'), 'dialog');
  const fmts = panel.querySelectorAll('.expo');
  assert.deepEqual(fmts.map((b) => [b.textContent, b.getAttribute('aria-checked')]), [['PDF', 'true'], ['HTML', 'false']]);
  // the Format choice: HTML relabels the button and is remembered; back to PDF for the rest of this test
  fmts[1].onclick();
  assert.equal(panel.querySelector('.expgo').textContent, 'Export HTML');
  assert.equal(JSON.parse(p.mem.get('hub.exp')).format, 'html');
  assert.equal(p.win.__exportPanel(p.doc).querySelector('.expgo').textContent, 'Export HTML', 'a new panel opens on the remembered format');
  fmts[0].onclick(); p.mem.set('hub.exp', JSON.stringify({ comments: false, highlights: true }));
  const sw = panel.querySelectorAll('.expsw');
  assert.deepEqual(sw.map((c) => [c.dataset.exp, c.checked, c.getAttribute('role')]), [['comments', false, 'switch'], ['highlights', true, 'switch']]);
  assert.match(panel.text, /Include comments/); assert.match(panel.text, /Include highlights/);
  sw[0].checked = true; sw[0].onchange();
  assert.deepEqual(JSON.parse(p.mem.get('hub.exp')), { comments: true, highlights: true });
  const go = panel.querySelector('.expgo');
  assert.equal(go.textContent, 'Export PDF');
  go.click(); await p.settle();
  assert.equal(closed, 1);
  assert.deepEqual([p.printed[0].pc, p.printed[0].ph, !!p.printed[0].list], [true, true, true]);
  // a second panel is not styled twice
  p.win.__exportPanel(host);
  assert.equal(host.head.children.filter((c) => c.id === 'expp-css').length, 1);
});

test('export panel on a report opened as a plain file: both switches are off and say why', () => {
  const p = page({ protocol: 'file:', stored: { comments: true, highlights: true } });
  const panel = p.win.__exportPanel(p.doc);
  assert.deepEqual(panel.querySelectorAll('.expsw').map((c) => [c.checked, c.disabled]), [[false, true], [false, true]]);
  assert.match(panel.text, /Open this report from the report hub to include comments and highlights\./);
  panel.querySelector('.expgo').click();
  assert.deepEqual([p.printed[0].pc, p.printed[0].ph], [false, false]);
});

test('report page: Export ▾ opens the panel under the button and closes it again; ⋯ opens the same panel', () => {
  const p = page();
  p.exportBtn.click();
  assert.equal(p.doc.body.querySelectorAll('.expp').length, 1);
  assert.equal(p.exportBtn.getAttribute('aria-expanded'), 'true');
  p.exportBtn.click();
  assert.equal(p.doc.body.querySelectorAll('.expp').length, 0);
  assert.equal(p.exportBtn.getAttribute('aria-expanded'), 'false');
  p.topMore.click(); p.exportBtn.click(); // switching buttons never leaves two panels
  assert.equal(p.doc.body.querySelectorAll('.expp').length, 1);
  assert.equal(p.topMore.getAttribute('aria-expanded'), 'false');
});

test('markup and print CSS: Export ▾ in both bars, ⋯ on a phone, colour marks survive the print', () => {
  assert.match(REP, /<button class="btn" id="exportBtn"[^>]*aria-haspopup="dialog"[^>]*>Export </);
  assert.match(REP, /<button class="btn" id="topMore"[^>]*aria-label="More: Export"/);
  assert.doesNotMatch(REP, /id="pdfBtn"|#pdfBtn|Include comments in the PDF\?/);
  assert.match(REP, /@media \(max-width:600px\)\{#exportBtn\{display:none\}#topMore\{display:inline-flex\}\}/);
  assert.match(REP, /html\.ph mark\.hlt,html\.ph \.viz-out \.hl-hit,html\.pc mark\.cm\{-webkit-print-color-adjust:exact;print-color-adjust:exact\}/);
  assert.match(REP, /html:not\(\.ph\) mark\.hlt\{background:none!important\}/);
  assert.match(REP, /@media print\{#exportBtn,#topMore\{display:none!important\}/);
  assert.match(HUB, /<span id="pdfWrap" hidden><button class="btn" id="exportBtn"[^>]*aria-haspopup="dialog"[^>]*>Export </);
  assert.doesNotMatch(HUB, /Save as PDF|__pdf\(/);
  assert.match(HUB, /it\.push\(\{t:'Export…',f:function\(\)\{exportPanel\(\$\('#barMore'\)\)\}\}\)/); // phone: Export lives in the ⋯ menu
  assert.match(HUB, /@media \(max-width:600px\)\{#bar #focusBtn,#bar #pdfWrap,/);
  assert.match(REP, /id="exportBtn"[^\n]*<button class="btn" id="topMore"[^\n]*\n\s*<button class="btn" id="cmtBtn"/); // ⋯ takes Export's place; Search stays last
  assert.match(REP, /#topMore\{display:none;/);                   // ...and leaves the bar there
});
