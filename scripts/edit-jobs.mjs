#!/usr/bin/env node
// Edit with the agent: a selection in a report -> a job -> your own agent session edits report.md.
//
// Files (per report dir):
//   edits.json            {jobs:[job]}  (personal job log; newest last)
//   versions/index.json   [{n, at, by, job, note}]  one entry per saved report.md
//   versions/<n>.md       report.md as it was (n = 1, 2, ...)
//
// job = {id, kind:'edit'|'extend', instruction, anchor, quote, context, requester, agent,
//        state:'queued'|'received'|'editing'|'done'|'failed'|'offline', reason, steps:[{at,text}],
//        at, updatedAt, before:<version n>, after:<version n>|null, changed:[text]}
// State flow: queued -> received (socket delivery) -> editing (first progress step) -> done | failed.
//             offline = the agent session is not running; the hook hands the job over when it starts.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const ACTIVE = new Set(['queued', 'received', 'editing', 'offline']);
export const isActive = (j) => ACTIVE.has(j.state);

const writeJson = (f, v) => { const tmp = `${f}.${process.pid}.${Date.now()}.tmp`; fs.writeFileSync(tmp, JSON.stringify(v, null, 1) + '\n'); fs.renameSync(tmp, f); };
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const editsFile = (d) => path.join(d, 'edits.json');
const vDir = (d) => path.join(d, 'versions');

export function loadJobs(reportDir) { const j = readJson(editsFile(reportDir), { jobs: [] }); return Array.isArray(j.jobs) ? j : { jobs: [] }; }
export function getJob(reportDir, id) { return loadJobs(reportDir).jobs.find((j) => j.id === id) || null; }
function saveJob(reportDir, job) {
  const doc = loadJobs(reportDir), i = doc.jobs.findIndex((j) => j.id === job.id);
  if (i >= 0) doc.jobs[i] = job; else doc.jobs.push(job);
  if (doc.jobs.length > 200) doc.jobs = doc.jobs.slice(-200);
  writeJson(editsFile(reportDir), doc);
  return job;
}

// ---------- versions ----------
export function listVersions(reportDir) { return readJson(path.join(vDir(reportDir), 'index.json'), []); }
// save the current report.md as a new version (skipped when it equals the newest one) -> n
export function saveVersion(reportDir, { by = 'you', job = null, note = '' } = {}) {
  const md = fs.readFileSync(path.join(reportDir, 'report.md'), 'utf8');
  const list = listVersions(reportDir), last = list[list.length - 1];
  if (last && readVersion(reportDir, last.n) === md) {
    if (job && !last.job) { last.job = job; writeJson(path.join(vDir(reportDir), 'index.json'), list); }
    return last.n;
  }
  fs.mkdirSync(vDir(reportDir), { recursive: true });
  const n = (last ? last.n : 0) + 1;
  fs.writeFileSync(path.join(vDir(reportDir), `${n}.md`), md);
  list.push({ n, at: new Date().toISOString(), by, job, note });
  writeJson(path.join(vDir(reportDir), 'index.json'), list);
  return n;
}
export function readVersion(reportDir, n) { try { return fs.readFileSync(path.join(vDir(reportDir), `${Number(n)}.md`), 'utf8'); } catch { return null; } }

// plain text of the lines added or changed from a to b (for the "what changed" flash on the page)
const plain = (s) => s.replace(/<[^>]+>/g, ' ').replace(/!\[[^\]]*\]\([^)]*\)/g, ' ').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
  .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/, '').replace(/[*_`~|]/g, ' ').replace(/\s+/g, ' ').trim();
const cells = (l) => l.trim().replace(/^\||\|$/g, '').split('|').map(plain);
export function changedText(a, b) {
  const al = String(a || '').split('\n'), old = new Map();
  for (const l of al) old.set(l, (old.get(l) || 0) + 1);
  const gone = al.filter((l) => /^\s*\|/.test(l)); // old table rows, to diff a changed row cell by cell
  const out = [];
  for (const l of String(b || '').split('\n')) {
    if (old.get(l)) { old.set(l, old.get(l) - 1); continue; }
    if (/^\s*(\|\s*:?-+|```|---\s*$)/.test(l)) continue;
    if (/^\s*\|/.test(l)) {
      const nc = cells(l), prev = gone.map(cells).filter((c) => c.length === nc.length && c[0] === nc[0])[0];
      for (let i = 0; i < nc.length; i++) if (nc[i] && (!prev || prev[i] !== nc[i])) out.push(nc[i].slice(0, 120));
      continue;
    }
    const t = plain(l); if (t.length >= 3) out.push(t.slice(0, 120));
  }
  return [...new Set(out)].slice(0, 40);
}

// ---------- jobs ----------
export function createJob(reportDir, { kind = 'edit', instruction, anchor, quote, context = '', requester = 'you', agent, agentSessionId }) {
  if (!['edit', 'extend', 'auto'].includes(kind)) throw new Error('kind must be edit | extend | auto');
  if (!String(instruction || '').trim()) throw new Error('say what should change');
  if (!agent) throw new Error('no agent session to send this to');
  const before = saveVersion(reportDir, { by: requester, note: 'before edit' });
  const now = new Date().toISOString();
  return saveJob(reportDir, { id: 'e' + crypto.randomBytes(4).toString('hex'), kind, instruction: String(instruction).trim().slice(0, 4000), anchor: anchor || null, quote: String(quote || (anchor && anchor.quote) || '').slice(0, 2000), context: String(context || '').slice(0, 200), requester, agent, ...(agentSessionId ? { agentSessionId: String(agentSessionId).slice(0, 80) } : {}), state: 'queued', reason: '', steps: [], at: now, updatedAt: now, before, after: null, changed: [] });
}
export function setState(reportDir, id, state, { reason = '', step = null, fork = null, subagent = false, background = false } = {}) {
  const j = getJob(reportDir, id);
  if (!j) throw new Error(`no edit job ${id}`);
  if (background) j.background = true; // a fresh background session (named in j.fork) makes the edit
  if (subagent) j.subagent = true; // a background subagent of the agent session makes the edit
  if (fork) { j.fork = String(fork).slice(0, 200); j.forkOf = j.agent; } // the edit runs in a fork of the agent session
  if (!isActive(j) && state !== j.state && !(j.state === 'failed' && state === 'editing')) return j; // done/failed stay put (a late "received" must not undo "done")
  if (j.state === 'editing' && (state === 'received' || state === 'queued' || state === 'offline')) state = 'editing';
  j.reason = reason || (state === j.state ? j.reason : ''); j.state = state; j.updatedAt = new Date().toISOString();
  if (step) j.steps = [...j.steps, { at: j.updatedAt, text: String(step).slice(0, 200) }].slice(-12);
  return saveJob(reportDir, j);
}
export const progress = (reportDir, id, text) => setState(reportDir, id, 'editing', { step: text });
export const fail = (reportDir, id, why) => setState(reportDir, id, 'failed', { reason: why || 'the agent could not make this edit', step: why ? `Failed: ${why}` : null });
// report.md was rewritten by the agent -> save it as a version and mark the job done
export function finish(reportDir, id) {
  const j = getJob(reportDir, id);
  if (!j) throw new Error(`no edit job ${id}`);
  const after = saveVersion(reportDir, { by: j.requester, job: j.id, note: `${j.kind === 'extend' ? 'added after' : j.kind === 'auto' ? 'agent edit near' : 'edited'} "${j.quote.slice(0, 40)}"` });
  j.after = after; j.state = 'done'; j.reason = ''; j.updatedAt = new Date().toISOString();
  j.changed = changedText(readVersion(reportDir, j.before), readVersion(reportDir, after));
  if (after === j.before) j.steps = [...j.steps, { at: j.updatedAt, text: 'No change made to the report' }];
  return saveJob(reportDir, j);
}
// put report.md back to version n (a new version entry records who did it); the caller re-renders
export function restore(reportDir, n, { by = 'you', note = '' } = {}) {
  const md = readVersion(reportDir, n);
  if (md == null) throw new Error(`no version ${n}`);
  saveVersion(reportDir, { by, note: 'before restore' });
  fs.writeFileSync(path.join(reportDir, 'report.md'), md);
  return saveVersion(reportDir, { by, note: note || `restored version ${n}` });
}
export function undo(reportDir, id, { by = 'you' } = {}) {
  const j = getJob(reportDir, id);
  if (!j || j.state !== 'done') throw new Error('only a finished edit can be undone');
  const n = restore(reportDir, j.before, { by, note: `undo edit of "${j.quote.slice(0, 40)}"` });
  j.undone = n; j.updatedAt = new Date().toISOString();
  saveJob(reportDir, j);
  return n;
}

// The message the agent session gets (hubMessage adds the "From the report hub" line and the one rule).
export function jobMessage(job, { reportId, title, mdPath, hubCli: cli, heading = '', store = '' }) {
  const where = [heading && `section "${heading}"`, job.context].filter(Boolean).join(', ');
  // the store goes in front of every command, so the agent's shell reaches the same hub whatever its own env says
  const hubCli = cli, node =store ? `REPORT_HUB_DIR=${JSON.stringify(store)} node` : 'node';
  return [
    `Edit request ${job.id} on report "${title}" (${reportId}).`,
    `Kind: ${job.kind === 'extend' ? 'EXTEND: add new sections or blocks right after the selected part (leave the selected part as it is)' : job.kind === 'auto' ? 'CHANGE OR ADD: change the selected part in place, or add new sections or blocks right after it, whichever the request asks for' : 'EDIT IN PLACE: change only the selected part'}.`,
    `Selected text${where ? ` (${where})` : ''}: "${job.quote}"`,
    `What ${job.requester === 'you' ? 'your user' : job.requester} wants: ${job.instruction}`,
    `You may read files and use your normal tools, but the ONLY file you write is ${mdPath}. Keep the report's markdown style; keep everything else unchanged.`,
    `1. ${node} ${hubCli} progress ${reportId} ${job.id} "Reading the report"   (send a few short steps as you go; they show live in the page)`,
    `2. Edit ${mdPath}.`,
    `3. ${node} ${hubCli} update ${reportId} --job ${job.id} --note "<heading of the section you changed>: <what changed, one line>"   (re-renders the report and marks the edit done; one --note per changed section, shown to the user as your update note)`,
    `If you cannot do it: ${node} ${hubCli} progress ${reportId} ${job.id} --fail "why"`,
  ].join('\n');
}
