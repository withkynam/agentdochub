// Link a report to its owner agent session: live status, an inbox the session reads, compact comment references.
//
// Status comes from `claude agents --json` (every live Claude Code session: name, sessionId, state).
//   busy -> working, blocked -> waiting for you, idle -> idle; not listed -> stopped (or unknown when the CLI is missing).
// Delivery: Claude Code has no public "send to a running session" command, so messages go to an inbox file
// (<store>/inbox/<owner>.jsonl). scripts/inbox-hook.mjs, installed as a Claude Code hook, hands pending messages
// to the owner session on its next tool call, end of turn or prompt. A busy session sees them within seconds;
// an idle one when it next runs (the page says so).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { paths, loadHub } from './hub-store.mjs';
import { load } from './comments-store.mjs';
import { load as loadHighlights, ordered } from './highlights-store.mjs';
import { reportOutline } from './highlights.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
// commands we print use ~/.report-hub-kit/current/... so they keep working after the next ship
export const stablePath = (p) => p.replace(/(\.report-hub-kit\/)[^/]+\//, '$1current/');
export const slug = (name) => String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'unknown';
export const inboxDir = (dir) => path.join(dir, 'inbox');

// ---------- status ----------
const STATE = { busy: 'working', blocked: 'waiting for you', idle: 'idle' };
let cache = { at: 0, list: null, err: null };
export function listSessions(maxAgeMs = 3000) {
  if (Date.now() - cache.at < maxAgeMs && (cache.list || cache.err)) return Promise.resolve(cache);
  return new Promise((ok) => {
    execFile('claude', ['agents', '--json'], { timeout: 5000, maxBuffer: 4 << 20 }, (err, out) => {
      try { cache = { at: Date.now(), list: err ? null : JSON.parse(out), err: err ? err.message : null }; } catch (e) { cache = { at: Date.now(), list: null, err: e.message }; }
      ok(cache);
    });
  });
}
export function statusOf(list, owner) {
  if (!owner) return { status: 'no owner' };
  if (!list) return { status: 'unknown' };
  const s = list.find((x) => x.name === owner) || list.find((x) => (x.name || '').toLowerCase() === String(owner).toLowerCase());
  if (!s) return { status: 'stopped' };
  return { status: STATE[s.state] || s.state || 'unknown', kind: s.kind, sessionId: s.sessionId };
}
// sessionId -> name map for the hook (it must stay fast, so it reads this file instead of spawning the CLI)
export function writeSessionMap(dir, list) {
  if (!list) return;
  fs.mkdirSync(inboxDir(dir), { recursive: true });
  const f = path.join(inboxDir(dir), 'sessions.json'), tmp = `${f}.${process.pid}.tmp`;
  let old = {};
  try { old = JSON.parse(fs.readFileSync(f, 'utf8')); } catch {}
  // merge: a session missing from one listing keeps its name (ids never change names)
  const map = { ...old, ...Object.fromEntries(list.filter((s) => s.sessionId && s.name).map((s) => [s.sessionId, s.name])) };
  fs.writeFileSync(tmp, JSON.stringify(map) + '\n'); fs.renameSync(tmp, f);
}

// ---------- inbox ----------
export function pushInbox(dir, owner, text, meta = {}) {
  fs.mkdirSync(inboxDir(dir), { recursive: true });
  const msg = { id: crypto.randomBytes(5).toString('hex'), at: new Date().toISOString(), to: owner, text, ...meta };
  fs.appendFileSync(path.join(inboxDir(dir), `${slug(owner)}.jsonl`), JSON.stringify(msg) + '\n');
  fs.writeFileSync(path.join(inboxDir(dir), '.pending'), msg.at + '\n'); // the hooks test this file in the shell first
  return msg;
}
export function pending(dir, owner) {
  const f = path.join(inboxDir(dir), `${slug(owner)}.jsonl`), c = `${f}.done`;
  let done = new Set();
  try { done = new Set(fs.readFileSync(c, 'utf8').split('\n').filter(Boolean)); } catch {}
  let all = [];
  try { all = fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch {}
  return all.filter((m) => !done.has(m.id));
}
// any undelivered message for anyone (the hook's quick exit)
export function anyPending(dir) {
  let files = [];
  try { files = fs.readdirSync(inboxDir(dir)).filter((f) => f.endsWith('.jsonl')); } catch { return false; }
  return files.some((f) => { const owner = f.replace(/\.jsonl$/, ''); return pendingBySlug(dir, owner).length > 0; });
}
function pendingBySlug(dir, s) {
  const f = path.join(inboxDir(dir), `${s}.jsonl`);
  let done = new Set(), all = [];
  try { done = new Set(fs.readFileSync(`${f}.done`, 'utf8').split('\n').filter(Boolean)); } catch {}
  try { all = fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l).id); } catch {}
  return all.filter((id) => !done.has(id));
}
export function ack(dir, owner, ids) {
  if (!ids.length) return;
  fs.appendFileSync(path.join(inboxDir(dir), `${slug(owner)}.jsonl.done`), ids.join('\n') + '\n');
}

// ---------- compact references ----------
const one = (s, n) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };
const words = (t, n) => { const w = String(t || '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean); return w.length > n ? w.slice(0, n).join(' ') + '…' : w.join(' '); };
export function compactRef(dir, id, threadIds = null) {
  const r = loadHub(dir).reports.find((x) => x.id === id);
  if (!r) throw new Error(`no report ${id}`);
  const file = path.join(paths(dir).report(id), 'comments.json');
  const ts = load(file).threads.filter((t) => t.status === 'open' && (!threadIds || threadIds.includes(t.id)));
  const kit = stablePath(path.join(here, 'comments.mjs'));
  const lines = [`Report ${id} "${words(r.title, 10)}" - ${ts.length} open comment${ts.length === 1 ? '' : 's'}:`];
  for (const t of ts) {
    const ms = t.messages.filter((m) => !m.deleted), ask = ms.filter((m) => m.author !== 'claude').slice(-1)[0] || ms.slice(-1)[0] || {};
    lines.push(`#${t.id} "${words(t.anchor.quote, 8)}" — ${words(ask.text, 20)}`);
  }
  lines.push(`Full context: node ${kit} show ${file} <id>   Reply: node ${kit} reply ${file} <id> "..."`);
  if (!threadIds) lines.push(...highlightLines(path.join(paths(dir).report(id), 'highlights.json')));
  return lines.join('\n');
}
// "Highlights (n):" + up to 10 lines in report order; nothing when the report has none
function highlightLines(file, max = 10) {
  const live = loadHighlights(file).highlights.filter((h) => !h.deleted);
  if (!live.length) return [];
  const { md, headings } = reportOutline(file);
  const hs = ordered(live, md, headings.map((h) => h.id));
  const out = [`Highlights (${hs.length}):`, ...hs.slice(0, max).map((h) => `#${h.id} [${h.color}] "${words(h.anchor.quote, 8)}"${h.threadId ? ` (note #${h.threadId})` : ''}`)];
  if (hs.length > max) out.push(`… ${hs.length - max} more: node ${stablePath(path.join(here, 'highlights.mjs'))} list ${file}`);
  return out;
}
export const tagged = (text) => /(^|[^\w@])@claude\b/i.test(String(text || ''));
