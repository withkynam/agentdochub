// Agent sessions in a team store: machines, presence (display only), and the one rule for delivering a tag.
//
// Machine: a stable id per computer (git config hub.machine in the store > $REPORT_MACHINE_ID >
//   ~/.config/report-hub/machine.json, created once) + host name.
// Presence (shared, synced, DISPLAY ONLY): presence/<machine>.json = {machine, host, person, at, agents:[{name, slug,
//   status, kind, lastSeen, live}]}. Written by sync at most every 5 min unless the agent list changed; agents stopped
//   more than 7 days are hidden; files older than 30 days are pruned. Never holds paths or session ids.
// Delivery: you can only address YOUR OWN agent sessions. A tag (`@claude` = the report's agent session,
//   `@<you>/<agent-slug>` or lane 6's op.agent = '<name>') is delivered only when the tagger is that agent's own
//   person AND this hub runs on the agent's machine. A tag written by anyone else (`@alice/x`, or `@claude` on Alice's
//   report) is never delivered to any agent: it is a mention of Alice and lands in her Inbox (needs-you.mjs).
//   A tag synced in from a teammate is just a comment here. The live hub delivers with lane 6's deliverNow
//   (serve-report.mjs) after reportAgentIsMine(); routeLocal() is the same rule over the inbox queue.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { paths, loadHub } from './hub-store.mjs';
import { machineId } from './oplog.mjs';
import { load as loadComments } from './comments-store.mjs';
import { pushInbox, compactRef, slug as slugOf, currentNames, nameNow } from './agent-link.mjs';
import { whoAmI, handleOf } from './people.mjs';

const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const lc = (s) => String(s || '').toLowerCase();
const DAY = 86400000;
export const ONLINE_MS = 6 * 60000, IDLE_MS = 60 * 60000, HEARTBEAT_MS = 5 * 60000;

// ---------- machine ----------
export const machine = (dir) => ({ id: machineId(dir), host: os.hostname().replace(/\.local$/, '') });
const personOf = (dir) => { const me = whoAmI(dir); return { login: me.login || handleOf(me.email, me.name), name: me.name, email: me.email }; };

// ---------- presence (display only) ----------
const presenceDir = (dir) => path.join(dir, 'presence');
const seenFile = (dir) => path.join(dir, '.git', 'hub-agents-seen.json');
// list = `claude agents --json` (name, state, kind). Returns true when the file changed (sync commits it).
export function writePresence(dir, list, { now = Date.now() } = {}) {
  const m = machine(dir);
  const seen = readJson(seenFile(dir), {});
  const live = new Set();
  for (const s of list || []) {
    if (!s || !s.name) continue;
    live.add(s.name);
    seen[s.name] = { status: s.state || 'unknown', kind: s.kind || null, lastSeen: new Date(now).toISOString() };
  }
  for (const [n, s] of Object.entries(seen)) if (!live.has(n) && now - Date.parse(s.lastSeen) > 7 * DAY) delete seen[n];
  try { fs.writeFileSync(seenFile(dir), JSON.stringify(seen) + '\n'); } catch {}
  const agents = Object.entries(seen).map(([name, s]) => ({ name, slug: slugOf(name), status: live.has(name) ? s.status : 'stopped', kind: s.kind, lastSeen: s.lastSeen, live: live.has(name) }))
    .sort((a, b) => b.live - a.live || b.lastSeen.localeCompare(a.lastSeen));
  const doc = { machine: m.id, host: m.host, person: personOf(dir), agents };
  const f = path.join(presenceDir(dir), `${m.id}.json`);
  const old = readJson(f, null);
  const same = old && JSON.stringify({ ...old, at: 0, agents: old.agents.map((a) => ({ ...a, lastSeen: 0 })) }) === JSON.stringify({ ...doc, at: 0, agents: agents.map((a) => ({ ...a, lastSeen: 0 })) });
  if (same && now - Date.parse(old.at) < HEARTBEAT_MS) return false;
  fs.mkdirSync(presenceDir(dir), { recursive: true });
  fs.writeFileSync(f, JSON.stringify({ ...doc, at: new Date(now).toISOString() }, null, 2) + '\n');
  return true;
}
export function prunePresence(dir, { now = Date.now() } = {}) {
  let n = 0;
  try { for (const f of fs.readdirSync(presenceDir(dir))) { const d = readJson(path.join(presenceDir(dir), f), null); if (!d || now - Date.parse(d.at) > 30 * DAY) { fs.rmSync(path.join(presenceDir(dir), f), { force: true }); n++; } } } catch {}
  return n;
}
export const stateOf = (at, now = Date.now()) => { const age = now - Date.parse(at || 0); return age < ONLINE_MS ? 'online' : age < IDLE_MS ? 'idle' : 'offline'; };
export function readPresence(dir, { now = Date.now() } = {}) {
  let files = [];
  try { files = fs.readdirSync(presenceDir(dir)).filter((f) => f.endsWith('.json')); } catch {}
  return files.map((f) => readJson(path.join(presenceDir(dir), f), null)).filter(Boolean).map((d) => ({ ...d, state: stateOf(d.at, now) }));
}
// Every advertised agent, grouped by person (display: online / idle / offline · last seen).
export function teamAgents(dir, opts = {}) {
  const me = whoAmI(dir), by = new Map();
  for (const p of readPresence(dir, opts)) {
    const key = lc(p.person && (p.person.login || p.person.email || p.person.name));
    const e = by.get(key) || { person: p.person, isMe: me.handles.includes(lc(p.person.login)) || lc(p.person.email) === lc(me.email), machines: [], agents: [] };
    e.machines.push({ machine: p.machine, host: p.host, state: p.state, lastSeen: p.at });
    for (const a of p.agents || []) e.agents.push({ ...a, machine: p.machine, host: p.host, online: p.state !== 'offline' && a.live, label: `${a.name} (${(p.person.name || p.person.login).split(' ')[0]})` });
    by.set(key, e);
  }
  return [...by.values()];
}
// Presence of one report's agent session, for display ("online / idle / offline · last seen"). null = unknown.
export function agentPresence(dir, report) {
  if (!report || !report.owner) return null;
  const p = readPresence(dir).find((x) => x.machine === report.ownerMachine) || readPresence(dir).find((x) => (x.agents || []).some((a) => a.name === report.owner));
  if (!p) return null;
  const a = (p.agents || []).find((x) => x.name === report.owner);
  return { person: p.person, machine: p.state, agent: a ? (a.live ? a.status : 'stopped') : 'unknown', state: a && a.live ? p.state : 'offline', lastSeen: (a && a.lastSeen) || p.at };
}

// ---------- tags ----------
// @tags in a message: [{kind:'claude'} | {kind:'agent', person, slug}]
export function tagsIn(text) {
  const out = [];
  for (const m of String(text || '').matchAll(/(^|[^\w@.])@([A-Za-z0-9][\w-]{0,38})(?:\/([a-z0-9][a-z0-9-]{0,79}))?(?![\w@])/g)) {
    if (m[3]) out.push({ kind: 'agent', person: lc(m[2]), slug: m[3] });
    else if (lc(m[2]) === 'claude') out.push({ kind: 'claude' });
  }
  return out;
}
export const samePerson = (by, person) => !!by && !!person && ((by.email && person.email && lc(by.email) === lc(person.email)) || (by.gh && person.login && lc(by.gh) === lc(person.login)) || (!!person.login && lc(handleOf(by.email, by.name)) === lc(person.login)));
// The agent a message addresses: {name, person, machine} or null.
export function targetOf(dir, report, msg) {
  const mine = machine(dir).id;
  if (msg.target && msg.target.name) return { name: nameNow(currentNames(dir), msg.target), person: personOf(dir), machine: mine, explicit: true }; // by session id: follows a /rename
  for (const t of tagsIn(msg.text)) {
    if (t.kind === 'agent') {
      const p = readPresence(dir).find((x) => lc(x.person && x.person.login) === t.person && (x.agents || []).some((a) => a.slug === t.slug));
      const a = p && p.agents.find((x) => x.slug === t.slug);
      return a ? { name: a.name, person: p.person, machine: p.machine } : { name: t.slug, person: { login: t.person }, machine: null };
    }
    if (t.kind === 'claude' && report && report.owner) return { name: report.owner, person: report.ownerPerson || null, machine: report.ownerMachine || null };
  }
  return null;
}

const doneFile = (dir) => path.join(dir, '.git', 'hub-delivered.json');

// Is this report's agent session MINE on THIS machine? (true for reports from before team sync: no person recorded)
export function reportAgentIsMine(dir, report) {
  if (!report) return false;
  if (!report.ownerPerson && !report.ownerMachine) return true;
  const me = whoAmI(dir);
  return report.ownerMachine === machine(dir).id && samePerson({ name: me.name, email: me.email, gh: me.login }, report.ownerPerson);
}

// A tag typed in THIS hub. Delivered only when the tagger is the agent's own person and the agent runs on this
// machine (once per message). Anything else: no delivery (a tag of someone else's agent is a mention of them).
export function routeLocal(dir, reportId, threadId) {
  const r = loadHub(dir).reports.find((x) => x.id === reportId);
  const t = loadComments(path.join(paths(dir).report(reportId), 'comments.json')).threads.find((x) => x.id === threadId);
  if (!r || !t) return null;
  const msg = [...t.messages].reverse().find((m) => !m.deleted && m.author !== 'claude');
  if (!msg) return null;
  const tgt = targetOf(dir, r, msg);
  if (!tgt) return { delivered: false, reason: 'no tag' };
  const legacy = !tgt.person && !tgt.machine; // report from before team sync: its agent session is this user's own
  if (!legacy && !(tgt.machine === machine(dir).id && samePerson(msg.by, tgt.person))) return { delivered: false, reason: 'not your agent', mention: tgt.person && tgt.person.login };
  const done = readJson(doneFile(dir), {});
  if (done[msg.id]) return { delivered: false, reason: 'already delivered' };
  pushInbox(dir, tgt.name, `@claude was tagged on a report comment. Reply there.\n${compactRef(dir, reportId, [t.id])}`, { report: reportId, threads: [t.id], kind: 'tag', mid: msg.id });
  done[msg.id] = new Date().toISOString();
  try { fs.writeFileSync(doneFile(dir), JSON.stringify(done) + '\n'); } catch {}
  return { delivered: true, report: reportId, thread: t.id, mid: msg.id, owner: tgt.name };
}
