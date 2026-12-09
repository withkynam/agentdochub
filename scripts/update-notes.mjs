// Update notes: when an agent session updates a report, the hub leaves one short note per section that was
// ADDED, CHANGED or REMOVED, anchored at that section's heading and written by Claude (session name + id).
//
//   "Added this section: <its first lines> (14:32)"
//   "Changed: <the agent's --note> · <what changed, in the changed lines' own words> (<line counts>) (14:32)"
//   "Removed section '<heading>' (14:32)"   anchored at the nearest remaining heading; the old text rides along
//
// A note is a comment thread of kind 'update' (comments-core op 'note'): its own "Updates" filter in the page,
// and a real comment otherwise (reply, follow-up to its agent session, resolve, Open/Unread). The note itself is
// never sent; a human reply on it is, like any reply. One open thread per heading: a later update to
// the same section adds a line to that thread instead of a second card.
// The agent's own words win: hub.mjs update <id> <file> --note "<heading>: <what>" (repeatable).
// What "old" is: the Markdown as it was before this update (hub.mjs keeps <report>/update-base.md for in-place edits).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { renderBody } from './report-lib.mjs';
import { textModel } from './reanchor.mjs';
import { makeAnchor, similarity } from './anchor.mjs';
import { load, applyToFile } from './comments-store.mjs';
import { isNote } from './comments-core.mjs';
import { rid } from './oplog-core.mjs';
import { replySession, reportOwner, reportOwnerId } from './reply-session.mjs';
import { config } from './config.mjs';

export const TOP = 'Top of the report';
const sha = (s) => crypto.createHash('sha1').update(String(s)).digest('hex').slice(0, 12);
const clip = (s, n) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t; };
// ids and in-page links are renumbered when a block is added above: they are not a change of this section
const stable = (html) => String(html || '').replace(/\s(id|for|name|aria-labelledby|aria-controls|aria-describedby)="[^"]*"/g, '').replace(/\shref="#[^"]*"/g, '').replace(/\sdata-[\w-]+="[a-z]{0,12}\d+"/g, '').replace(/\s+/g, ' ').trim();

// ---------- the base: report.md as it was at the last add / update ----------
export const basePath = (reportDir) => path.join(reportDir, 'update-base.md');
export function readBase(reportDir) { try { return fs.readFileSync(basePath(reportDir), 'utf8'); } catch { return null; } }
export function writeBase(reportDir, md) {
  try { fs.writeFileSync(basePath(reportDir), md ?? fs.readFileSync(path.join(reportDir, 'report.md'), 'utf8')); } catch (e) { console.warn(`update base: ${e.message}`); }
}

// ---------- sections: the report cut at every heading (h2..h6), as the page shows it ----------
// -> {model:{text, secs}, list:[{id, heading, start, end, lines, sigT, sigH}]}  ('' = the text above the first heading)
export function sectionsOf(md) {
  const { html, headings } = renderBody(String(md || '').replace(/\r\n/g, '\n').replace(/^---\n[\s\S]*?\n---\n/, ''), { repoRoot: null });
  const model = textModel(html);
  // the same text with every table row on ONE line ("cell | cell"): the units a summary quotes (a row, a bullet, a line)
  const rows = textModel(html.replace(/<\/t[dh]>\s*<t[dh]\b[^>]*>/gi, ' | '));
  const okRows = rows.secs.length === model.secs.length;
  const clean = (t) => t.split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const cuts = [...html.matchAll(/<h[2-6][^>]*\sid="([^"]+)"/gi)].map((m) => m.index);
  const okHtml = cuts.length === model.secs.length; // else: compare text only
  const name = new Map(headings.map((h) => [h.id, h.text]));
  const list = [], seen = new Set();
  const push = (id, start, end, chunk, r) => {
    if (seen.has(id)) return; // a repeated heading id: the first one owns it
    const stop = Math.min(end, model.text.length);
    const lines = clean(model.text.slice(start, stop));
    if (!id && !lines.length) return; // nothing above the first heading
    seen.add(id);
    const body = id ? lines.slice(1) : lines;
    const u = r ? clean(rows.text.slice(r.start, Math.min(r.end, rows.text.length))) : null;
    list.push({ id, heading: id ? String(name.get(id) || lines[0] || id).trim() : TOP, start, end: stop, lines: body, units: u ? (id ? u.slice(1) : u) : body, sigT: sha(body.join('\n')), sigH: okHtml ? sha(stable(chunk)) : '' });
  };
  push('', 0, model.secs[0] ? model.secs[0].start : model.text.length, okHtml ? html.slice(0, cuts[0] ?? html.length) : '', okRows ? { start: 0, end: rows.secs[0] ? rows.secs[0].start : rows.text.length } : null);
  model.secs.forEach((s, i) => push(s.id, s.start, s.end, okHtml ? html.slice(cuts[i], cuts[i + 1] ?? html.length) : '', okRows ? rows.secs[i] : null));
  return { model, list };
}

// the anchor of one line of a section (default: its first line = the heading), in the page's own text
function lineAnchor(doc, sec, want = '') {
  const t = doc.model.text;
  let pos = sec.start, first = null, hit = null;
  for (const raw of t.slice(sec.start, sec.end).split('\n')) {
    const lead = raw.length - raw.trimStart().length, body = raw.trim();
    if (body) {
      const at = { start: pos + lead, end: pos + lead + body.length };
      if (!first) first = at;
      if (want && !hit && body.replace(/\s+/g, ' ') === want) hit = at;
    }
    pos += raw.length + 1;
  }
  const r = hit || first;
  if (!r) return null;
  let end = r.end;
  if (end - r.start > 120) { const cut = t.lastIndexOf(' ', r.start + 120); end = cut > r.start + 40 ? cut : r.start + 120; }
  return makeAnchor(t, r.start, end, sec.id);
}

// lines only in b (added) and only in a (removed), counting repeats
function lineDiff(a, b) {
  const left = new Map();
  for (const l of a) left.set(l, (left.get(l) || 0) + 1);
  const add = [];
  for (const l of b) { if (left.get(l)) left.set(l, left.get(l) - 1); else add.push(l); }
  const rem = [];
  for (const l of a) { if (left.get(l)) { rem.push(l); left.set(l, left.get(l) - 1); } }
  return { add, rem };
}
// two long lines that start the same: show them from just before where they differ
function focusPair(a, b, n = 46) {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  if (i < 24) return [clip(a, n), clip(b, n)];
  const from = Math.max(0, a.lastIndexOf(' ', Math.max(0, i - 12)));
  return [clip('…' + a.slice(from).trim(), n), clip('…' + b.slice(from).trim(), n)];
}
const count = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
export const ITEM_MAX = 120, ITEMS_MAX = 3; // one quoted item is about 120 characters; a summary quotes at most 3
const wordy = (s) => /[\p{L}\p{N}]/u.test(s); // has words to quote (not just "—" or "| |")
const lineCounts = (a, r) => [a ? `${count(a, 'line')} added` : '', r ? (a ? `${r} removed` : `${count(r, 'line')} removed`) : ''].filter(Boolean).join(', ');
// removed + added lines that are one line reworded (the same table row by its first cell, or close text) -> pairs
function pairUp(rem, add) {
  if (rem.length === 1 && add.length === 1) return { pairs: [{ old: rem[0], now: add[0], at: 0 }], add: [], rem: [] };
  const first = (l) => { const i = l.indexOf(' | '); return i > 0 ? l.slice(0, i).toLowerCase() : ''; };
  const used = new Set(), pairs = [], left = [];
  const A = add.slice(0, 60).map((a) => ({ low: a.toLowerCase(), first: first(a) })); // bounded: a huge rewrite is not paired line by line
  rem.forEach((r, k) => {
    let best = -1, score = 0;
    if (k < 60) {
      const low = r.toLowerCase(), f = first(r);
      A.forEach((a, i) => { if (used.has(i)) return; const s = f && f === a.first ? 1 : similarity(low, a.low); if (s > score) { score = s; best = i; } });
    }
    if (best >= 0 && score >= 0.5) { used.add(best); pairs.push({ old: r, now: add[best], at: best }); } else left.push(r);
  });
  return { pairs, add: add.map((l, at) => ({ l, at })).filter((x) => !used.has(x.at)), rem: left };
}
// What changed, in the changed lines' own words: at most 3 quoted items (each about 120 characters), "+N more",
// then the line counts. Counts alone only when the diff has no words to quote.
//   added "Export dropdown | live"; "Search | wip" → "Search | done"; removed "Old row"; +2 more (4 lines added, 3 removed)
export function summarize(oldLines, newLines, { renamed = '', textSame = false } = {}) {
  const { add, rem } = lineDiff(oldLines, newLines), parts = [];
  if (renamed) parts.push(`heading renamed from '${clip(renamed, 40)}'`);
  if (add.length || rem.length) {
    const p = pairUp(rem, add);
    const items = [
      ...p.pairs.filter((x) => wordy(x.old) || wordy(x.now)).map((x) => { const [a, b] = focusPair(x.old, x.now, ITEM_MAX / 2 - 2); return { at: x.at, text: `"${a}" → "${b}"` }; }),
      ...p.add.filter((x) => wordy(x.l)).map((x) => ({ at: x.at, text: `added "${clip(x.l, ITEM_MAX)}"` })),
    ].sort((a, b) => a.at - b.at).concat(p.rem.filter(wordy).map((l) => ({ text: `removed "${clip(l, ITEM_MAX)}"` })));
    const shown = items.slice(0, ITEMS_MAX).map((x) => x.text);
    if (items.length > ITEMS_MAX) shown.push(`+${items.length - ITEMS_MAX} more`);
    const counts = lineCounts(add.length, rem.length);
    if (!shown.length) parts.push(counts); // nothing to quote: the counts are all there is
    else parts.push(shown.join('; ') + (add.length + rem.length > 2 ? ` (${counts})` : ''));
  } else if (!renamed) {
    const i = newLines.findIndex((l, k) => l !== oldLines[k]);
    parts.push(textSame || i < 0 ? 'a chart, diagram or layout changed' : `moved "${clip(newLines[i], ITEM_MAX)}"`);
  }
  return parts.join('; ');
}
// a new section, by its first lines:  "First line"; "Second line"; "Third"; +4 more
export function overview(lines) {
  const items = lines.filter(wordy);
  return items.slice(0, ITEMS_MAX).map((l) => `"${clip(l, ITEM_MAX)}"`).concat(items.length > ITEMS_MAX ? [`+${items.length - ITEMS_MAX} more`] : []).join('; ');
}

// ---------- the diff ----------
// -> [{type:'added'|'changed'|'removed', id, heading, summary, removed?, anchor, key}] in report order (removed last)
export function diffSections(oldMd, newMd) {
  const A = sectionsOf(oldMd), B = sectionsOf(newMd);
  const oldBy = new Map(A.list.map((s) => [s.id, s])), newBy = new Map(B.list.map((s) => [s.id, s]));
  let added = B.list.filter((s) => !oldBy.has(s.id)), removed = A.list.filter((s) => !newBy.has(s.id));
  // a heading that was only renamed (its text is the same or close) is one change, not a removal plus an addition
  const renamedFrom = new Map();
  for (const r of [...removed]) {
    const body = r.lines.join(' ').toLowerCase();
    if (!r.id || body.length < 20) continue;
    const hit = added.find((a) => { const b = a.lines.join(' ').toLowerCase(); return a.id && (b === body || similarity(body, b) >= 0.8); });
    if (!hit) continue;
    renamedFrom.set(hit.id, r);
    added = added.filter((x) => x !== hit); removed = removed.filter((x) => x !== r);
  }
  const out = [];
  const item = (type, sec, old, extra) => {
    const anchor = extra.anchor || lineAnchor(B, sec);
    if (!anchor || !anchor.quote) return;
    out.push({ type, id: (type === 'removed' ? old : sec).id, heading: (type === 'removed' ? old : sec).heading, summary: extra.summary || '', ...(extra.removed ? { removed: extra.removed } : {}), anchor,
      key: sha([type, (type === 'removed' ? old : sec).id, old ? old.sigT + old.sigH + old.heading : '', type === 'removed' ? '' : sec.sigT + sec.sigH + sec.heading].join('|')) });
  };
  for (const s of B.list) {
    if (added.includes(s)) {
      // new text above the first heading has no heading of its own: it is a change of the top, at its first line
      if (!s.id) item('changed', s, null, { summary: summarize([], s.units) });
      else item('added', s, null, { summary: overview(s.units) });
      continue;
    }
    const o = renamedFrom.get(s.id) || oldBy.get(s.id);
    if (!o) continue;
    const same = o.sigT === s.sigT;
    if (same && o.sigH === s.sigH && o.heading === s.heading) continue;
    const ren = renamedFrom.has(s.id) || o.heading !== s.heading ? o.heading : '';
    const { add } = lineDiff(o.lines, s.lines);
    item('changed', s, o, { summary: summarize(o.units, s.units, { renamed: ren, textSame: same }), ...(!s.id ? { anchor: lineAnchor(B, s, add[0] || '') } : {}) });
  }
  for (const r of removed) {
    // the nearest heading that is still there: the closest one before it, else the closest one after it
    const i = A.list.indexOf(r);
    let near = null;
    for (let k = i - 1; k >= 0 && !near; k--) if (A.list[k].id && newBy.has(A.list[k].id)) near = newBy.get(A.list[k].id);
    for (let k = i + 1; k < A.list.length && !near; k++) if (A.list[k].id && newBy.has(A.list[k].id)) near = newBy.get(A.list[k].id);
    near = near || B.list.find((s) => s.id) || B.list[0];
    if (!near) continue; // the report has no text left to anchor to
    const text = A.model.text.slice(r.start, r.end).split('\n').map((l) => l.trim()).filter(Boolean).join('\n');
    item('removed', near, r, { removed: text.slice(0, 20000) });
  }
  return out;
}

// ---------- the agent's own summaries: --note "<heading>: <what>" ----------
export function noteFlags(args) {
  const out = [];
  for (let i = 0; i < args.length; i++) if (args[i] === '--note' && args[i + 1] !== undefined && !String(args[i + 1]).startsWith('--')) out.push(String(args[++i]));
  return out;
}
const lc = (s) => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();
// -> {by: Map(section id -> what), unmatched:[note text]}   ("top: ..." is the text above the first heading)
export function matchNotes(items, notes) {
  const by = new Map(), unmatched = [];
  for (const raw of notes || []) {
    const n = String(raw || '').replace(/\s+/g, ' ').trim(), low = n.toLowerCase();
    const names = (it) => [it.heading, it.id, ...(it.id ? [] : ['top'])].filter(Boolean).map(lc);
    // the longest heading the note starts with (a heading may itself contain ':')
    let best = null, len = -1;
    for (const it of items) for (const h of names(it)) if (low.startsWith(h + ':') && h.length > len && !by.has(it.id)) { best = it; len = h.length; }
    const what = best ? n.slice(len + 1).trim() : '';
    if (best && what) by.set(best.id, clip(what, 300));
    else unmatched.push(n);
  }
  return { by, unmatched };
}

export function hhmm(d = new Date()) {
  try { return new Intl.DateTimeFormat('en-GB', { timeZone: config.timeZone, hour: '2-digit', minute: '2-digit', hour12: false }).format(d); } catch { return d.toISOString().slice(11, 16); }
}
// The agent's own words (--note) come first, the hub's summary of the diff after them: every note says WHAT changed.
export function noteText(it, what, time) {
  const said = [what, it.summary].filter(Boolean).join(' · ');
  if (it.type === 'added') return `Added this section${said ? `: ${said}` : ''} (${time})`;
  if (it.type === 'removed') return `Removed section '${clip(it.heading, 80)}'${what ? `: ${what}` : ''} (${time})`;
  return `Changed: ${said} (${time})`;
}

// ---------- write the notes ----------
// oldMd -> newMd for the report in reportDir. who = {name, sessionId} of the updating session.
// -> {added, changed, removed, skipped, own, unmatched:[...], ids:[thread ids touched]}
export function applyUpdateNotes(reportDir, oldMd, newMd, { notes = [], who = {}, now = new Date() } = {}) {
  const res = { added: 0, changed: 0, removed: 0, skipped: 0, own: 0, unmatched: [], ids: [] };
  if (oldMd == null || newMd == null || oldMd === newMd) { res.unmatched = [...notes]; return res; }
  const file = path.join(reportDir, 'comments.json');
  const items = diffSections(oldMd, newMd);
  const { by, unmatched } = matchNotes(items, notes);
  res.unmatched = unmatched;
  let doc = load(file);
  // the newest note per section: the same change written twice (a crash between the note and the base) adds nothing
  const last = new Map();
  for (const t of doc.threads) if (isNote(t)) for (const m of t.messages) if (m.note && (!last.has(m.note.sec) || String(last.get(m.note.sec).at) <= String(m.at))) last.set(m.note.sec, { key: m.note.key, at: m.at });
  const time = hhmm(now);
  const agent = who && who.name ? { name: who.name, ...(who.sessionId ? { sessionId: who.sessionId } : {}) } : undefined;
  for (const it of items) {
    if (last.has(it.id) && last.get(it.id).key === it.key) { res.skipped++; continue; }
    const what = by.get(it.id) || '';
    if (what) res.own++;
    const open = doc.threads.find((t) => isNote(t) && t.status === 'open' && !t.detached && t.anchor.headingId === it.anchor.headingId && t.anchor.quote === it.anchor.quote);
    const tid = open ? open.id : rid();
    doc = applyToFile(file, {
      op: 'note', ...(open ? { threadId: tid } : { tid, anchor: it.anchor }), mid: rid(), text: noteText(it, what, time),
      note: { type: it.type, sec: it.id, heading: it.heading, key: it.key, ...(it.removed ? { removed: it.removed } : {}) }, ...(agent ? { agent } : {}),
    });
    res[it.type]++;
    if (!res.ids.includes(tid)) res.ids.push(tid);
  }
  return res;
}

// hub.mjs update: old = what the reader last saw; new = report.md now. Always leaves the base at the new text.
export function noteUpdate(reportDir, oldMd, { notes = [], flag = '', now = new Date(), who = null } = {}) {
  const md = fs.readFileSync(path.join(reportDir, 'report.md'), 'utf8');
  let res = null;
  if (oldMd != null) {
    const cf = path.join(reportDir, 'comments.json');
    let w = who || replySession({ flag, commentsFile: cf });
    // named like the report's own agent session: that session's recorded id, so the note follows a later rename
    if (w.name && !w.sessionId && reportOwner(cf) === w.name && reportOwnerId(cf)) w = { ...w, sessionId: reportOwnerId(cf) };
    res = applyUpdateNotes(reportDir, oldMd, md, { notes, now, who: w });
  }
  writeBase(reportDir, md);
  return res;
}
export function resultLines(res, notes = []) {
  if (!res) return notes.length ? ['update notes: none (no earlier text to compare with; the next update is compared with this one)'] : [];
  const n = res.added + res.changed + res.removed, lines = [];
  if (n) lines.push(`update notes: ${[res.added && `${res.added} added`, res.changed && `${res.changed} changed`, res.removed && `${res.removed} removed`].filter(Boolean).join(', ')} (${res.own} in your words)`);
  if (!n && res.unmatched.length) return [`update notes: no section changed since the last update, so ${count(res.unmatched.length, '--note')} had nothing to describe`];
  for (const u of res.unmatched) lines.push(`  --note ignored (no added, changed or removed section with that heading): "${clip(u, 80)}"`);
  if (n > res.own) lines.push(`  ${count(n - res.own, 'section')} got a plain diff summary. Rule: name what changed in each section, in your words: --note "<heading>: <what changed>" (one per section)`);
  return lines;
}
