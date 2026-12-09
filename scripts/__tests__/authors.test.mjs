// authors: guards for the one "who wrote it" colour registry (templates/report/authors.js).
//   1. No author colour literal lives outside the registry (any template CSS / JS / HTML).
//   2. No page code names a kind: it stamps data-kind and reads --k tokens, so a new agent needs ONE registry entry.
//   3. Adding a fake agent kind colours its messages with zero other edits.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { reportTemplate } from '../report-lib.mjs';
import { apply } from '../comments-core.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const TPL = path.join(here, '..', '..', 'templates');
const REG = path.join(TPL, 'report', 'authors.js');
const SRC = fs.readFileSync(REG, 'utf8');
// a fresh copy of the registry, as a browser without a document would load it
const load = () => { const c = {}; c.globalThis = c; vm.runInNewContext(SRC, c); return c.__authors; };
// every template text file except the registry itself
const others = () => {
  const out = [];
  const walk = (d) => { for (const n of fs.readdirSync(d)) { const p = path.join(d, n); if (fs.statSync(p).isDirectory()) walk(p); else if (/\.(css|js|html)$/.test(n) && p !== REG) out.push(p); } };
  walk(TPL); return out;
};
const rgbOf = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

test('authors: the registry has the kinds the page needs, each with a colour and a label', () => {
  const A = load();
  for (const k of ['you', 'teammate', 'claude', 'codex', 'decision']) assert.ok(A.KINDS[k] && A.KINDS[k].label, k);
  assert.equal(A.KINDS.claude.color, '#D97757');
  assert.ok(A.KINDS.teammate.palette.length >= 3);
  assert.deepEqual([...A.kinds()], Object.keys(A.KINDS));
});

test('authors: kindOf names the author of a thread, a message, a decision and a hub Inbox item', () => {
  const A = load();
  const mine = { author: 'you' }, mate = { author: 'you', by: { name: 'Mai Tran', email: 'mai@example.com' }, who: { login: 'mai' } };
  const cl = { author: 'claude', agent: { name: 's1' } }, cx = { author: 'claude', agent: { name: 's2', app: 'codex' } };
  assert.equal(A.kindOf(mine), 'you');
  assert.equal(A.kindOf(mate), 'teammate');
  assert.equal(A.kindOf(cl), 'claude');
  assert.equal(A.kindOf(cx), 'codex');
  assert.equal(A.kindOf({ author: 'claude', agent: { app: 'nobody-knows-me' } }), 'claude'); // unknown app: drawn as Claude
  assert.equal(A.kindOf({ author: 'claude', agent: { app: 'decision' } }), 'claude'); // a non-agent kind is never an app
  // a thread is who started it; its last agent is tracked apart (the small mark, the unread dot)
  assert.equal(A.kindOf({ messages: [mine, cl] }), 'you');
  assert.equal(A.lastAgent({ messages: [mine, cl, cx] }), 'codex');
  assert.equal(A.lastAgent({ messages: [mine] }), '');
  assert.equal(A.kindOf({ kind: 'update', messages: [cl] }), 'claude');
  assert.equal(A.kindOf({ type: 'decision' }), 'decision');
  // hub Inbox items
  const item = (kind, who) => ({ kind, report: 'r1', target: { id: 't1' }, who });
  assert.equal(A.kindOf(item('reply', { name: 'Claude', login: 'claude' })), 'claude');
  assert.equal(A.kindOf(item('reply', { name: 'Claude', login: 'claude', app: 'codex' })), 'codex');
  assert.equal(A.kindOf(item('mention', { name: 'Mai', login: 'mai' })), 'teammate');
  assert.equal(A.kindOf(item('decision')), 'decision');
  assert.equal(A.kindOf(item('callout')), '');
  assert.equal(A.kindOf(item('new-report')), '');
  // a teammate keeps one palette colour; two people can differ
  assert.equal(A.variant(mate), A.variant({ ...mate }));
  assert.match(A.variant(mate), /^[0-2]$/);
  assert.equal(A.variant(mine), '');
  // meta: what another part needs to draw an author
  const m = A.meta('claude');
  assert.deepEqual({ kind: m.kind, label: m.label, agent: m.agent, color: m.color, bg: m.bg, mark: m.mark }, { kind: 'claude', label: 'Claude', agent: true, color: 'var(--k-claude)', bg: 'var(--k-claude-bg)', mark: 'var(--k-claude-mark)' });
  assert.equal(A.meta(mate).color, `var(--k-teammate-${A.variant(mate)})`);
  assert.equal(A.meta('nope'), null);
});

test('authors: the generated CSS gives every kind its tokens through [data-kind] (and agents through [data-ak])', () => {
  const css = load().css();
  assert.match(css, /--k-claude:#D97757;/);
  assert.match(css, /--k-claude-mark:url\("data:image\/svg\+xml,[^"]*%23D97757[^"]*"\)/);
  assert.equal((decodeURIComponent(css.match(/--k-claude-mark:url\("data:image\/svg\+xml,([^"]*)"\)/)[1]).match(/<path/g) || []).length, 8); // the 8-ray spark
  assert.match(css, /\[data-kind="claude"\]\{--k:var\(--k-claude\);--kbg:var\(--k-claude-bg\);--kmark:var\(--k-claude-mark\)\}/);
  assert.match(css, /\[data-ak="claude"\]\{--ak:var\(--k-claude\);--akbg:var\(--k-claude-bg\);--akmark:var\(--k-claude-mark\)\}/);
  assert.match(css, /\[data-kind="you"\]\{--k:var\(--k-you\)/);
  assert.match(css, /--k-you:var\(--facc\)/); // human threads = the purple accent
  assert.match(css, /--k-decision:var\(--swatch\);/); // decisions = the page's yellow
  assert.match(css, /\[data-kind="teammate"\]\[data-kv="2"\]\{--k:var\(--k-teammate-2\)/);
  assert.doesNotMatch(css, /\[data-ak="(you|teammate|decision)"\]/);
});

test('authors guard: no author colour literal outside the registry', () => {
  const hexes = [...new Set((SRC.match(/#[0-9a-fA-F]{6}\b/g) || []).map((h) => h.toLowerCase()))];
  assert.ok(hexes.includes('#d97757') && hexes.length >= 5, hexes.join(' ')); // Claude, Codex, three teammates
  const bad = [];
  for (const f of others()) {
    const text = fs.readFileSync(f, 'utf8'), low = text.toLowerCase(), name = path.relative(TPL, f);
    for (const h of hexes) {
      if (low.includes(h) || low.includes('%23' + h.slice(1))) bad.push(`${name}: ${h}`);
      const [r, g, b] = rgbOf(h);
      if (new RegExp(`\\b${r}\\s*,\\s*${g}\\s*,\\s*${b}\\b`).test(text)) bad.push(`${name}: rgb ${r},${g},${b}`);
    }
    // the old ad-hoc author classes and tokens must not come back
    for (const re of [/hc-claude/, /--claude\b/, /--spark\b/, /\bby-o\b/]) if (re.test(text)) bad.push(`${name}: ${re}`);
  }
  assert.deepEqual(bad, []);
});

test('authors guard: the consumer stylesheet has no colour literal at all, only kind tokens', () => {
  const css = fs.readFileSync(path.join(TPL, 'report', 'authors.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/);
  assert.match(css, /var\(--k\)/);
  assert.match(css, /var\(--ak,var\(--k\)\)/); // the unread dot: the agent that replied, else the thread's author
});

test('authors guard: no page code names a kind (a new agent = one registry entry, zero other edits)', () => {
  const names = Object.keys(load().KINDS).filter((k) => k !== 'decision' && k !== 'you'); // those two words are also plain UI words
  const bad = [];
  for (const f of others()) {
    const text = fs.readFileSync(f, 'utf8'), name = path.relative(TPL, f);
    if (/data-(kind|ak)=["']?(you|teammate|claude|codex|decision)\b/.test(text)) bad.push(`${name}: a selector or attribute hard-codes a kind`);
    if (/--k-(teammate|claude|codex|decision)\b/.test(text)) bad.push(`${name}: reads another kind's root token`);
    if (/\bcodex\b/i.test(text)) bad.push(`${name}: names codex`);
  }
  assert.deepEqual(bad, []);
  assert.ok(names.includes('claude'));
});

test('authors: adding a fake agent kind colours its messages with zero other edits', () => {
  const A = load();
  const msg = { author: 'claude', agent: { name: 'fake-lane', app: 'fakebot' } };
  assert.equal(A.kindOf(msg), 'claude'); // before: unknown, drawn as Claude
  A.add('fakebot', { label: 'Fakebot', agent: true, color: '#123456', mark: { text: 'Fb' } });
  assert.equal(A.kindOf(msg), 'fakebot');
  assert.equal(A.kindOf({ messages: [msg] }), 'fakebot');
  assert.equal(A.label(msg), 'Fakebot');
  const css = A.css();
  assert.match(css, /--k-fakebot:#123456;--k-fakebot-bg:color-mix\(in srgb,#123456 22%,transparent\);--k-fakebot-mark:url\("data:image\/svg\+xml,[^"]*%23123456[^"]*Fb[^"]*"\)/);
  assert.match(css, /\[data-kind="fakebot"\]\{--k:var\(--k-fakebot\)/);
  assert.match(css, /\[data-ak="fakebot"\]\{--ak:var\(--k-fakebot\)/);
  // stamp: the element now reads that kind (a tiny fake element is enough)
  const el = { a: {}, setAttribute(k, v) { this.a[k] = v; }, removeAttribute(k) { delete this.a[k]; } };
  A.stamp(el, { messages: [{ author: 'you' }, msg] });
  assert.deepEqual(el.a, { 'data-kind': 'you', 'data-ak': 'fakebot' });
});

test('authors: the page includes the registry before the code that stamps, and the hub loads the same file', () => {
  const REP = reportTemplate(), HUB = fs.readFileSync(path.join(TPL, 'hub.html'), 'utf8');
  assert.ok(REP.indexOf('root.__authors=root.Authors=A') > 0 && REP.indexOf('root.__authors=root.Authors=A') < REP.indexOf('var AU=window.__authors'));
  assert.match(HUB, /<script src="ui\/authors\.js"><\/script>/);
  assert.match(HUB, /window\.__authors\.stamp\(kk,i\)/);
  assert.match(fs.readFileSync(path.join(here, '..', 'serve-report.mjs'), 'utf8'), /p === '\/ui\/authors\.js'/);
  // every colour-by-author spot stamps: anchors, block badges, cards, collapsed rows, the panel quote, avatars, decisions
  for (const re of [/AU\.stamp\(mk,t\)\.removeAttribute\('data-ak'\)/, /'cm cm-blk'\+\(t\.status==='resolved'\?' res':''\);AU\.stamp\(mk,t\)/, /var c=AU\.stamp\(el\('div','th'/, /var c=AU\.stamp\(el\('div','th collapsed'/, /AU\.stamp\(el\('button','tp-quote'/, /AU\.avatar\(m\)/, /decs\.forEach\(function\(d\)\{window\.__authors\.stamp\(d,d\)\}\)/, /window\.__authors\.stamp\(el\('div','hrow drow'/]) assert.match(REP, re);
});

test('authors: a reply can record which agent app wrote it (agent.app), cleaned; Claude needs none', () => {
  const at = '2026-12-10T00:00:00.000Z';
  let s = apply({ threads: [] }, { op: 'add', anchor: { headingId: 'a', quote: 'q', prefix: '', suffix: '' }, text: 'hi', author: 'you' }, { at });
  const id = s.threads[0].id;
  s = apply(s, { op: 'reply', threadId: id, text: 'one', author: 'claude', agent: { name: 'fake-lane', app: 'Codex!' } }, { at });
  s = apply(s, { op: 'reply', threadId: id, text: 'two', author: 'claude', agent: { name: 'fake-lane', app: 'claude' } }, { at });
  s = apply(s, { op: 'reply', threadId: id, text: 'three', author: 'claude', agent: { name: 'fake-lane' } }, { at });
  const [, a, b, c] = s.threads[0].messages;
  assert.equal(a.agent.app, 'codex');
  assert.equal('app' in b.agent, false);
  assert.equal('app' in c.agent, false);
});
