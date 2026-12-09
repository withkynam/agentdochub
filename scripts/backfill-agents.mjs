#!/usr/bin/env node
// Name the agent session of old Claude replies that were written before replies recorded it.
//   node backfill-agents.mjs [--store <dir>] [--dry-run]
//   node backfill-agents.mjs --ids [--store <dir>] [--dry-run]   add the session id to named replies / tags (see backfillIds)
// For each Claude reply without a session name, in this order:
//   1. the delivery record: the inbox entry (<store>/inbox/<session>.jsonl) for that report that triggered the reply,
//      i.e. the latest one before the reply, preferring one that names the thread (an @claude tag) over a "Send comments to agent"
//   2. the report's Agent Session at that time (hub.log.jsonl: the add / owner ops before the reply); if no owner was
//      ever set, the session that created the report (meta.json author), which is what the hub shows as its Agent Session
//   3. nothing -> left alone (the page shows plain "Claude")
// Each name is written once as a logged op {op:'agent', agent:{name, inferred:true, from}}; running it again changes nothing.
import fs from 'node:fs';
import path from 'node:path';
import { hubDir, paths, loadHub } from './hub-store.mjs';
import { load, applyToFile } from './comments-store.mjs';
import { isMain } from './is-main.mjs';

const lines = (f) => { try { return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); } catch { return []; } };

export function deliveries(store) {
  const dir = path.join(store, 'inbox');
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl')); } catch {}
  return files.flatMap((f) => lines(path.join(dir, f))).filter((e) => e.at && e.to && e.report);
}
export function ownerEvents(store) {
  return [...lines(path.join(store, 'hub.log.jsonl')), ...lines(path.join(store, 'hub.local.log.jsonl'))]
    .filter((e) => e.op && e.at && ((e.op.op === 'add' && e.op.owner) || e.op.op === 'owner'))
    .map((e) => ({ at: e.at, id: e.op.id, owner: e.op.owner || '' }))
    .sort((a, b) => a.at.localeCompare(b.at));
}
export function inferAgent({ inbox, owners, authors = {} }, reportId, threadId, at) {
  const before = inbox.filter((e) => e.report === reportId && e.at <= at).sort((a, b) => b.at.localeCompare(a.at));
  const tag = before.find((e) => Array.isArray(e.threads) && e.threads.includes(threadId));
  const send = before.find((e) => !Array.isArray(e.threads) || !e.threads.length);
  const hit = tag || send;
  if (hit) return { name: hit.to, from: tag ? 'tag delivery' : 'send delivery' };
  let o = '';
  for (const e of owners) if (e.id === reportId && e.at <= at) o = e.owner;
  if (o) return { name: o, from: 'agent session at that time' };
  // no owner was ever set: the report's Agent Session is the session that created it (meta.json author), as the hub shows it
  if (!owners.some((e) => e.id === reportId && e.owner) && authors[reportId]) return { name: authors[reportId], from: 'session that created the report' };
  return null;
}

export function backfillStore(store = hubDir(), { dry = false } = {}) {
  const authors = {};
  for (const r of loadHub(store).reports) { try { const a = JSON.parse(fs.readFileSync(path.join(paths(store).report(r.id), 'meta.json'), 'utf8')).author; if (a) authors[r.id] = String(a); } catch {} }
  const ctx = { inbox: deliveries(store), owners: ownerEvents(store), authors };
  const out = { reports: 0, claudeReplies: 0, alreadyNamed: 0, fromTag: 0, fromSend: 0, fromOwner: 0, unknown: 0, written: [] };
  for (const r of loadHub(store).reports) {
    const cf = path.join(paths(store).report(r.id), 'comments.json');
    if (!fs.existsSync(cf)) continue;
    out.reports++;
    for (const t of load(cf).threads) for (const m of t.messages) {
      if (m.author !== 'claude' || m.deleted) continue;
      out.claudeReplies++;
      if (m.agent && m.agent.name) { out.alreadyNamed++; continue; }
      const g = inferAgent(ctx, r.id, t.id, m.at);
      if (!g) { out.unknown++; continue; }
      out[g.from === 'tag delivery' ? 'fromTag' : g.from === 'send delivery' ? 'fromSend' : 'fromOwner']++;
      out.written.push({ report: r.id, thread: t.id, message: m.id, name: g.name, from: g.from });
      if (!dry) applyToFile(cf, { op: 'agent', threadId: t.id, messageId: m.id, agent: { name: g.name, inferred: true, from: g.from } });
    }
  }
  return out;
}

// ---------- session ids (a /rename follows) ----------
// name -> the session ids it was seen with, from the hub's own records only:
//   inbox/interactive.json {name: {sessionId}}, inbox/sessions.json {sessionId: name}, inbox/aliases.json {sessionId: [names]},
//   hub.log / hub.local.log owner + my-agent ops that carry an id (an old owner name maps to the report's ownerSessionId).
export function idsByName(store) {
  const m = new Map(), add = (name, sid) => { if (!name || !sid) return; if (!m.has(name)) m.set(name, new Set()); m.get(name).add(String(sid)); };
  const rj = (f) => { try { return JSON.parse(fs.readFileSync(path.join(store, 'inbox', f), 'utf8')) || {}; } catch { return {}; } };
  const inter = rj('interactive.json');
  if (!Array.isArray(inter)) for (const [n, v] of Object.entries(inter)) add(n, v && v.sessionId);
  for (const [sid, n] of Object.entries(rj('sessions.json'))) add(n, sid);
  for (const [sid, ns] of Object.entries(rj('aliases.json'))) for (const n of ns || []) add(n, sid);
  // each report's owner names over time, tied to the id it ended up with (a rename op keeps the id, changes the name)
  const evs = [...lines(path.join(store, 'hub.log.jsonl')), ...lines(path.join(store, 'hub.local.log.jsonl'))].filter((e) => e.op);
  const last = {}; // report id -> its owner just before this event
  for (const e of evs.slice().sort((a, b) => String(a.at).localeCompare(String(b.at)))) {
    const o = e.op;
    if (o.op === 'my-agent' && o.name && o.sessionId) add(o.name, o.sessionId);
    if (!((o.op === 'add' || o.op === 'owner') && o.owner)) { if (o.op === 'owner' && !o.owner) delete last[o.id]; continue; }
    if (o.ownerSessionId) add(o.owner, o.ownerSessionId);
    // a rename / id op (hub-core 'owner' with rename: the SAME session) -> the owner name right before it is that id too
    const prev = last[o.id];
    if (o.op === 'owner' && o.rename && o.ownerSessionId && prev && (!prev.sid || prev.sid === o.ownerSessionId)) add(prev.name, o.ownerSessionId);
    last[o.id] = { name: o.owner, sid: o.ownerSessionId || (o.rename && prev && prev.sid) || null };
  }
  return m;
}
// Add agent.sessionId / target.sessionId where the stored name maps to exactly ONE id. Logged ops ('agent' with
// only {name, sessionId}; 'target-id'); never changes a name or any text. Running it again changes nothing.
export function backfillIds(store = hubDir(), { dry = false } = {}) {
  const byName = idsByName(store), out = { replies: 0, tags: 0, hadId: 0, ambiguous: 0, unknown: 0, written: [] };
  const one = (n) => { const s = byName.get(n); return !s ? null : s.size === 1 ? [...s][0] : 'many'; };
  for (const r of loadHub(store).reports) {
    const cf = path.join(paths(store).report(r.id), 'comments.json');
    if (!fs.existsSync(cf)) continue;
    for (const t of load(cf).threads) for (const m of t.messages) {
      const g = m.author === 'claude' ? m.agent : m.target;
      if (!g || !g.name || m.deleted) continue;
      if (g.sessionId) { out.hadId++; continue; }
      const sid = one(g.name);
      if (!sid) { out.unknown++; continue; }
      if (sid === 'many') { out.ambiguous++; continue; }
      out[m.author === 'claude' ? 'replies' : 'tags']++;
      out.written.push({ report: r.id, thread: t.id, message: m.id, name: g.name, sessionId: sid });
      if (!dry) applyToFile(cf, m.author === 'claude' ? { op: 'agent', threadId: t.id, messageId: m.id, agent: { name: g.name, sessionId: sid } } : { op: 'target-id', threadId: t.id, messageId: m.id, name: g.name, sessionId: sid });
    }
  }
  return out;
}

if (isMain(import.meta.url) && process.argv.includes('--ids')) {
  const a = process.argv.slice(2), si = a.indexOf('--store');
  const store = si >= 0 ? path.resolve(a[si + 1]) : hubDir(), dry = a.includes('--dry-run');
  const r = backfillIds(store, { dry });
  console.log(`${dry ? 'dry run: ' : ''}session ids${dry ? ' would be' : ''} added to ${r.replies} Claude replies and ${r.tags} tags; ${r.hadId} already had one, ${r.ambiguous} skipped (name used by more than one session), ${r.unknown} unknown (keep showing the stored name)`);
} else if (isMain(import.meta.url)) {
  const a = process.argv.slice(2), si = a.indexOf('--store');
  const store = si >= 0 ? path.resolve(a[si + 1]) : hubDir(), dry = a.includes('--dry-run');
  const r = backfillStore(store, { dry });
  console.log(`${dry ? 'dry run: ' : ''}${r.reports} reports, ${r.claudeReplies} Claude replies: ${r.alreadyNamed} already named, ${r.fromTag + r.fromSend + r.fromOwner}${dry ? ' would be' : ''} named (${r.fromTag} from an @claude delivery, ${r.fromSend} from a Send comments to agent, ${r.fromOwner} from the Agent Session at that time), ${r.unknown} unknown (shown as plain "Claude")`);
}
