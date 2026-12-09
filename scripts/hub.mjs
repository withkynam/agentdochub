#!/usr/bin/env node
// Report hub CLI (agents). Store: $REPORT_HUB_DIR or ~/agent-reports (see config.mjs)
//   hub.mjs add <file.md> [--title T] [--folder F] [--after <id>] [--icon 📊] [--author NAME] [--comments <old.comments.json>] [--id ID]
//   hub.mjs icon <id> <emoji>                set (or clear, with no emoji) the tab icon
//   hub.mjs update <id> [<file.md>] [--job J] re-render (optionally replace the Markdown first; --job marks edit J done)
//          [--note "<heading>: <what changed>"]...   your one-line summary per added / changed / removed section
//          (shown to the user as an update note on that section. Rule: name WHAT changed. The hub adds the changed
//          rows' and bullets' own words and the line counts after it; without --note that summary is all there is)
//          [--allow-detach "<why>"]   update refuses a text that would detach open comments or highlights (their
//          words are gone, not just moved) and lists them; pass this, with the reason, only when that text must go
//   hub.mjs progress <id> <job> "step" | --fail "why"   live status of an "Edit with the agent" job
//   hub.mjs list [--json] [--all]
//   hub.mjs mine [--agent-session NAME] [--json] [--all]   reports owned by this session + how long since each update
//   hub.mjs ref <id>                         the "Copy reference" text
//   hub.mjs open [<id>]                      print the hub URL
//   hub.mjs move <id> <folder|"A/B"|"">  |  rename <id> <title>  |  pin|unpin|archive|unarchive|delete|restore <id>
//   hub.mjs folder add <name|"Parent/Child"> | folder move <id|name> <parent|"A/B"|""> | folder rename <id|name> <new> | folder archive <id|name>
//   hub.mjs purge                            remove deleted items from hub.json (files stay on disk)
//   hub.mjs team setup [--repo owner/name] [--public] | team init <url> | team join <owner/repo|url> [--dir P]
//   hub.mjs team sync | team status | team rebuild | team pages on|off   (see team.mjs / oss/TEAM.md)
//   team setup publishes Pages by default: private repo -> a separate public <repo>-hub repo with only the sign-in
//   shell (--pages-on-repo: serve it from the private repo, paid plans); public repo -> full site; --no-pages to skip
//   team pages on [--public|--private] [--on-repo] | off
//   hub.mjs team pages on [--public|--private] | off
import fs from 'node:fs';
import path from 'node:path';
import { config, localNow } from './config.mjs';
import { compactRef, stablePath, allAgents, cleanClaudeEnv } from './agent-link.mjs';
import { execFileSync as execSyncCli } from 'node:child_process';
import { reanchorFile, summaryLines, commentsKit, preflight, preflightLines, detachCount, detachNotes } from './reanchor.mjs';
import { hubDir, paths, loadHub, hubOp, purgeHub, newId, pathName, homeOf } from './hub-store.mjs';
import { renderReport, lintReport } from './report-lib.mjs';
import { renderHtml } from './render-store.mjs';
import { load as loadComments } from './comments-store.mjs';
import { load as loadHighlights } from './highlights-store.mjs';
import { isMain } from './is-main.mjs';
import { sendable } from './comments-core.mjs';
import { seedBase } from './team.mjs';
import { readBase, writeBase, noteUpdate, noteFlags, resultLines } from './update-notes.mjs'; // update notes

const HERE = path.dirname(new URL(import.meta.url).pathname).replace(/(\.report-hub-kit\/)[^/]+\//, '$1current/');
export const PORT = config.port;
const die = (m) => { console.error(m); process.exit(2); };

// Copy local images referenced as ![alt](path) next to the source into reports/<id>/assets/ and rewrite the links.
export function importImages(md, srcFile, reportDir) {
  // (image layouts) a plain link to a local image or video, [text](shot.png), is copied too: it opens in the viewer
  return md.replace(/(!?)\[([^\]]*)\]\(([^)\s]+)(\s+"[^"]*")?\)/g, (all, bang, alt, src, title = '') => {
    if (/^(https?:|data:|assets\/|#|mailto:)/.test(src)) return all;
    if (!bang && !/\.(png|jpe?g|gif|webp|mp4|m4v|webm|mov)$/i.test(src)) return all;
    const abs = path.resolve(path.dirname(srcFile), decodeURIComponent(src));
    if (!fs.existsSync(abs)) return all;
    fs.mkdirSync(path.join(reportDir, 'assets'), { recursive: true });
    const name = path.basename(abs).replace(/[^A-Za-z0-9._-]/g, '_');
    fs.copyFileSync(abs, path.join(reportDir, 'assets', name));
    return `${bang}[${alt}](assets/${name}${title})`;
  });
}

export { renderHtml };
export function renderInto(dir, id, ropts) {
  const d = paths(dir).report(id);
  const md = fs.readFileSync(path.join(d, 'report.md'), 'utf8');
  for (const w of lintReport(md, { dir: d })) console.warn(`lint ${id}:${w.line}: ${w.msg}`);
  fs.writeFileSync(path.join(d, 'report.html'), renderHtml(dir, id));
  // keep comments on their text after an edit (reworded / moved text is found again; the rest is marked detached)
  // (highlights get the same pass; ropts.why = the reason given with `update --allow-detach`)
  try { return reanchorFile(path.join(d, 'comments.json'), md, ropts && typeof ropts === 'object' && (typeof ropts.why === 'string' || ropts.already instanceof Set) ? { why: ropts.why, ids: ropts.ids, already: ropts.already } : {}); } catch (e) { console.warn(`re-anchor ${id}: ${e.message.split('\n')[0]}`); return null; }
}

export function reference(dir, id) {
  const h = loadHub(dir);
  const r = h.reports.find((x) => x.id === id);
  if (!r) throw new Error(`no report ${id}`);
  const f = h.folders.find((x) => x.id === r.folder);
  const d = paths(dir).report(id);
  return [
    `Report: ${r.title} (id ${id})`,
    `Open: http://127.0.0.1:${PORT}/#${id}`,
    `Markdown: ${path.join(d, 'report.md')}`,
    compactRef(dir, id),
    `Add a follow-up report: node ${path.join(HERE, 'hub.mjs')} add --after ${id}${f ? ` --folder "${f.name}"` : ''} --title "..." <file.md>`,
  ].join('\n');
}

// ---- anchors pre-flight (hub.mjs update): never silently drop the reader's comments and highlights ----
// Before the new text is written: which open comments and highlights would it DETACH (text gone, not just moved)?
// Any -> refuse with the list, unless --allow-detach "<why>" is given. The reason is kept on each detach op and,
// when update notes exist (update-notes.mjs), added to that section's update note.
export function detachGate(reportDir, file, allow) {
  const none = { why: '', would: null, already: new Set(), done: () => [] };
  if (allow === true || (typeof allow === 'string' && !allow.trim())) die('--allow-detach needs your reason: --allow-detach "<why this text had to go>"');
  let would;
  // "now" = report.md on disk when a new file replaces it; for an in-place edit, the text kept at the last update (if any).
  // Only marks that are in place now and would be gone block; ones already missing are marked lost quietly.
  try { would = preflight(reportDir, fs.readFileSync(file || path.join(reportDir, 'report.md'), 'utf8'), file ? undefined : readBase(reportDir)); } catch { return none; }
  none.already = new Set(would.already);
  if (!would.comments.length && !would.highlights.length) return none;
  if (typeof allow !== 'string') {
    die([...preflightLines(would), file ? 'Nothing was written.' : 'report.md on disk already has this change; this command did not re-render the page.'].join('\n'));
  }
  const why = allow.replace(/\s+/g, ' ').trim().slice(0, 300);
  return { why, would, already: none.already, done: () => { const n = detachNotes(reportDir, would, why); return [`detach allowed (${detachCount(would)}): ${why}${n ? `  (added to ${n} update note${n === 1 ? '' : 's'})` : ''}`]; } };
}

function flags(args) {
  const o = { _: [] };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith('--')) {
      const k = a.slice(2), v = args[i + 1];
      if (v === undefined || v.startsWith('--')) o[k] = true;
      else { o[k] = v; i++; }
    } else o._.push(a);
  }
  return o;
}

export function addReport(dir, file, o = {}) {
  const md = fs.readFileSync(file, 'utf8');
  renderReport(md, { strict: true }); // fail before anything is written when a block is malformed
  const prev = o.after ? loadHub(dir).reports.find((r) => r.id === o.after) : null;
  if (o.after && !prev) throw new Error(`no report ${o.after} (for --after)`);
  const title = o.title || (md.match(/^#\s+(.+)$/m) || [])[1] || path.basename(file, '.md');
  const id = o.id || newId(title);
  const d = paths(dir).report(id);
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'report.md'), importImages(md, file, d));
  if (o.comments) {
    fs.copyFileSync(o.comments, path.join(d, 'comments.json'));
    const oldLog = o.comments.replace(/comments\.json$/, 'comments.log.jsonl');
    if (fs.existsSync(oldLog)) fs.copyFileSync(oldLog, path.join(d, 'comments.log.jsonl'));
  }
  if (o.comments && fs.existsSync(path.join(dir, '.git'))) seedBase(dir);
  fs.writeFileSync(path.join(d, 'meta.json'), JSON.stringify({
    id, title, folder: o.folder || null, icon: o.icon || null, created: localNow(),
    author: o.author || config.author, source: o.after || null, from: path.resolve(file),
  }, null, 2) + '\n');
  writeBase(d); // update notes: the first update is compared with this text
  renderInto(dir, id);
  hubOp({ op: 'add', id, title, folder: o.folder || null, after: o.after || null, icon: o.icon || null, owner: o['agent-session'] || o.owner || o.author || config.author }, dir);
  return id;
}

if (isMain(import.meta.url)) {
  const [cmd, ...rest] = process.argv.slice(2);
  const o = flags(rest);
  const dir = hubDir();
  try {
    switch (cmd) {
      case 'add': {
        if (!o._[0]) die('usage: hub.mjs add <file.md> [--title T] [--folder F] [--after id]');
        const id = addReport(dir, o._[0], o);
        console.log(`added ${id}\n${reference(dir, id)}`);
        break;
      }
      case 'update': {
        const [id, file] = o._;
        const detach = detachGate(paths(dir).report(id), file, o['allow-detach']); // anchors pre-flight: refuses (exit 2) before anything is written
        // ---- update notes (update-notes.mjs): what the reader last saw, taken BEFORE report.md is replaced ----
        // a new file: the report.md it replaces; an edit job: the version saved when the job was made; an in-place
        // edit: the text kept at the last add / update (update-base.md)
        const rd0 = paths(dir).report(id);
        let oldMd = null;
        try {
          if (file) oldMd = fs.readFileSync(path.join(rd0, 'report.md'), 'utf8');
          else if (typeof o.job === 'string') { const ej = await import('./edit-jobs.mjs'); const j0 = ej.getJob(rd0, o.job); oldMd = j0 ? ej.readVersion(rd0, j0.before) : null; }
          if (oldMd == null) oldMd = readBase(rd0);
        } catch {}
        // ---- end update notes ----
        if (file) fs.writeFileSync(path.join(paths(dir).report(id), 'report.md'), importImages(fs.readFileSync(file, 'utf8'), file, paths(dir).report(id)));
        // lane 8 (edit with the agent): --job <id> marks that edit done BEFORE the re-render, so the page that reloads
        // on the new report.html already sees "done" (never a stale "Claude is editing…" card next to it)
        if (typeof o.job === 'string') { const { finish } = await import('./edit-jobs.mjs'); const j = finish(paths(dir).report(id), o.job); console.log(`edit ${j.id} done (version ${j.after})`); }
        // update notes: written BEFORE the re-render, so the page that reloads on the new report.html already has them
        let un = null; const noteArgs = noteFlags(rest);
        try { un = noteUpdate(rd0, oldMd, { notes: noteArgs, flag: typeof o['agent-session'] === 'string' ? o['agent-session'] : '' }); } catch (e) { console.warn(`update notes: ${e.message.split('\n')[0]}`); }
        const detachLines = detach.done(); // anchors: the allowed detach + its reason, added to those sections' update notes (also before the re-render)
        const ra = renderInto(dir, id, { already: detach.already, ...(detach.why ? { why: detach.why, ids: new Set([...detach.would.comments, ...detach.would.highlights].map((x) => x.id)) } : {}) });
        console.log(`re-rendered ${id}`);
        for (const l of resultLines(un, noteArgs)) console.log(l);
        for (const l of detachLines) console.log(l);
        for (const l of summaryLines(ra, path.join(paths(dir).report(id), 'comments.json'), stablePath(commentsKit()))) console.log(l);
        break;
      }
      // lane 8: live status steps for an edit job, shown in the page ("Reading the report"...); --fail "why" ends it
      case 'progress': {
        const [id, job, ...text] = o._;
        if (!id || !job) die('usage: hub.mjs progress <report id> <job id> "step text" | --fail "why"');
        const ej = await import('./edit-jobs.mjs'), d = paths(dir).report(id);
        const j = typeof o.fail === 'string' || o.fail === true ? ej.fail(d, job, typeof o.fail === 'string' ? o.fail : text.join(' ')) : ej.progress(d, job, text.join(' ') || 'Working');
        console.log(`${j.id}: ${j.state}`);
        break;
      }
      case 'agent-session':
      case 'owner': {
        // agent-session <id> <name>          the report's default agent session (shared; renames followed by id)
        // agent-session <id> <name> --mine   only MY pick for this report (personal, never synced); no name = my default
        const [id, ...name] = o._;
        if (!id) die('usage: hub.mjs agent-session <id> <session name> [--mine]   (alias: owner; empty name clears it)');
        const nm = name.join(' ');
        let sid = null;
        if (nm) try { const list = JSON.parse(execSyncCli('claude', ['agents', '--json'], { encoding: 'utf8', timeout: 8000, env: cleanClaudeEnv(), stdio: ['ignore', 'pipe', 'ignore'] })); sid = (allAgents(list).find((a) => a.name === nm) || {}).sessionId || null; } catch {}
        if (o.mine) {
          hubOp({ op: 'my-agent', id, name: nm, ...(sid ? { sessionId: sid } : {}) }, dir);
          console.log(nm ? `your agent session for ${id}: ${nm}${sid ? ` (${sid.slice(0, 8)})` : ' (not running now; matched by name)'}` : `your agent session for ${id}: the report's default`);
        } else {
          hubOp({ op: 'owner', id, owner: nm, ...(sid ? { ownerSessionId: sid } : {}) }, dir);
          console.log(`owner of ${id}: ${nm || '(none)'}${sid ? ` (${sid.slice(0, 8)})` : ''}`);
        }
        break;
      }
      case 'inbox': {
        // the hub's Inbox (what waits on the user), same as needs-you.mjs list
        const { execFileSync } = await import('node:child_process');
        process.stdout.write(execFileSync(process.execPath, [path.join(HERE.replace(/\/current\//, '/current/'), 'needs-you.mjs'), 'list', ...o._], { encoding: 'utf8' }));
        break;
      }
      case 'list': {
        const h = loadHub(dir);
        if (o.json) { console.log(JSON.stringify(h, null, 2)); break; }
        const fname = (id) => (id && pathName(h, homeOf(h, { folder: id }))) || '(no folder)';
        for (const r of h.reports.filter((x) => o.all || (!x.deleted && !x.archived))) {
          const open = loadComments(path.join(paths(dir).report(r.id), 'comments.json')).threads.filter((t) => t.status === 'open' && sendable(t)).length; // an update note nobody replied to is not an open comment here
          const hl = loadHighlights(path.join(paths(dir).report(r.id), 'highlights.json')).highlights.filter((h) => !h.deleted && !h.detached).length; // placed ones only
          console.log(`${r.id}  [${fname(r.folder)}]  ${r.title}${r.pinned ? '  (pinned)' : ''}${r.archived ? '  (archived)' : ''}${r.deleted ? '  (deleted)' : ''}  ${open} open comments${hl ? `  ${hl} highlights` : ''}`);
        }
        break;
      }
      // the reports this session owns (its Agent Session), with how long ago each was updated
      case 'mine': {
        const { mine, ageText, nudgeMin } = await import('./report-nudge.mjs');
        const m = mine(dir, { flag: typeof o['agent-session'] === 'string' ? o['agent-session'] : '', all: !!o.all });
        if (o.json) { console.log(JSON.stringify(m, null, 2)); break; }
        if (!m.name) die('cannot tell which session this is. Pass --agent-session "<session name>" (or set REPORT_AGENT_SESSION).');
        if (!m.reports.length) { console.log(`no reports owned by "${m.name}" (${m.source}). Take one over: hub.mjs agent-session <id> "${m.name}"`); break; }
        const stale = nudgeMin() * 60000;
        console.log(`Reports owned by "${m.name}" (${m.source}):`);
        for (const r of m.reports) console.log(`${r.id}  ${r.title}  updated ${ageText(r.ageMs)} ago${stale && r.ageMs > stale ? '  (stale)' : ''}${r.archived ? '  (archived)' : ''}${r.deleted ? '  (deleted)' : ''}`);
        console.log(`Update one: node ${path.join(HERE, 'hub.mjs')} update <id> <file.md>`);
        break;
      }
      case 'ref': console.log(reference(dir, o._[0])); break;
      case 'send': { const { pushInbox, currentNames, nameNow } = await import('./agent-link.mjs'); const r = loadHub(dir).reports.find((x) => x.id === o._[0]); if (!r || !r.owner) die('no owner'); const to = nameNow(currentNames(dir), { name: r.owner, sessionId: r.ownerSessionId }); pushInbox(dir, to, compactRef(dir, r.id), { report: r.id, kind: 'send' }); console.log(`queued for ${to}`); break; } // by session id: a renamed owner still gets it
      case 'open': console.log(`http://127.0.0.1:${PORT}/${o._[0] ? '#' + o._[0] : ''}`); break;
      case 'move': hubOp({ op: 'move', id: o._[0], folder: o._[1] || null }, dir); console.log('moved'); break;
      case 'icon': hubOp({ op: 'icon', id: o._[0], icon: o._[1] || null }, dir); console.log('icon set'); break;
      case 'rename': hubOp({ op: 'rename', id: o._[0], title: o._.slice(1).join(' ') }, dir); renderInto(dir, o._[0]); console.log('renamed'); break;
      case 'pin': case 'unpin': case 'archive': case 'unarchive': case 'delete': case 'restore':
        hubOp({ op: cmd, id: o._[0] }, dir); console.log(`${cmd} ${o._[0]}`); break;
      case 'folder': {
        const [sub, a, ...b] = o._;
        if (sub === 'move') {
          // destination path is created first (its own op), then the folder moves under it
          const dest = b.join(' ').split('/').map((x) => x.trim()).filter(Boolean).join('/');
          let parent = null;
          if (dest) { hubOp({ op: 'folder-add', name: dest }, dir); const h1 = loadHub(dir); parent = (h1.folders.find((f) => !f.deleted && pathName(h1, f.id) === dest) || {}).id || null; }
          hubOp({ op: 'folder-move', id: a, parent }, dir); console.log(`folder moved to ${dest || '(top)'}`); break;
        }
        const op = { add: { op: 'folder-add', name: a }, rename: { op: 'folder-rename', id: a, name: b.join(' ') }, archive: { op: 'folder-archive', id: a }, unarchive: { op: 'folder-unarchive', id: a }, delete: { op: 'folder-delete', id: a } }[sub];
        if (!op) die('usage: hub.mjs folder add|move|rename|archive|unarchive|delete ...');
        hubOp(op, dir); console.log(`folder ${sub} ok`);
        break;
      }
      case 'team': {
        const T = await import('./team.mjs');
        const [sub, arg] = o._;
        let res;
        if (sub === 'setup' && o['dry-run']) {
          // nothing is created or pushed: read this, then run the same command without --dry-run
          const p = await T.setupPlan(dir, { repo: o.repo, public: !!o.public, pages: !o['no-pages'], pagesOnRepo: !!o['pages-on-repo'] });
          const kb = (b) => (b < 1024 ? `${b} B` : `${(b / 1024).toFixed(1)} KB`);
          console.log(`DRY RUN: nothing is created, pushed or changed.\n\nReports repo: ${p.repo} (${p.visibility})`);
          if (p.pages) console.log(`Pages: ${p.pages.mode === 'private' ? `sign-in app only, in the PUBLIC repo ${p.pages.shellRepo || p.pages.host}` : `full read-only site in ${p.pages.host}`}  ->  ${p.pages.url}`);
          else console.log('Pages: off');
          console.log('\nWhat setup would run, in order:');
          p.steps.forEach((s, i) => console.log(`  ${i + 1}. ${s.what}\n     $ ${s.cmd}`));
          const total = p.files.reduce((a, f) => a + f.bytes, 0);
          console.log(`\nFiles pushed to ${p.repo} (${p.files.length} files, ${kb(total)}; personal state is never pushed):`);
          for (const f of p.files) console.log(`  ${f.path}  ${f.note ? `(${f.note})` : kb(f.bytes)}`);
          if (p.pages) {
            const pt = p.pages.files.reduce((a, f) => a + f.bytes, 0);
            console.log(`\nFiles pushed to ${p.pages.host} gh-pages (${p.pages.files.length} files, ${kb(pt)}${p.pages.mode === 'private' ? '; the app shell only: no report text, title or comment' : ''}):`);
            for (const f of p.pages.files) console.log(`  ${f.path}  ${kb(f.bytes)}`);
          }
          console.log(`\nTeammates would join with:\n  ${p.join}`);
          if (p.notes.length) console.log(`\nNotes:\n${p.notes.map((n) => `  - ${n}`).join('\n')}`);
          console.log(`\nTo do it for real: the same command without --dry-run.`);
          break;
        }
        if (sub === 'setup') {
          res = await T.setup(dir, { repo: o.repo, public: !!o.public, pages: !o['no-pages'], pagesOnRepo: !!o['pages-on-repo'] });
          console.log(`team store: ${res.dir} -> ${res.repo}${res.error ? `\npush failed: ${res.error}` : ''}\nteammates join with:\n  ${res.join}`);
          if (res.pages) console.log(`${res.pages.why}\n  ${res.pages.url}${res.pages.shellRepo ? ` (shell repo ${res.pages.shellRepo})` : ''}${res.pages.error ? `; could not switch Pages on: ${res.pages.error}` : ''}`);
          else console.log('Pages: off (--no-pages). Turn on later: hub.mjs team pages on');
          // who should get access: shown only; inviting needs an explicit `team access --invite <names>`
          try { const A = await import('./team-access.mjs'); const d = A.accessDiff(dir); if (!d.error && d.missing.length) console.log(`Give the team access: invite ${d.missing.length} project collaborator(s): ${d.missing.map((p) => p.login).join(', ')}\n  hub.mjs team access --invite ${d.missing.map((p) => p.login).join(',')}`); } catch {}
          break;
        }
        if (sub === 'access') {
          // hub.mjs team access                      who is missing / pending / no longer in the project
          // hub.mjs team access --invite a,b         invite exactly these (must be missing project collaborators)
          // hub.mjs team access --remove x           remove one person who has access but isn't a project collaborator
          const A = await import('./team-access.mjs');
          if (o.invite) { for (const r of A.invite(dir, String(o.invite).split(','))) console.log(`${r.ok ? 'invited' : 'not invited'} ${r.login}${r.error ? `: ${r.error}` : ''}`); break; }
          if (o.remove) { const r = A.removeAccess(dir, String(o.remove)); console.log(`${r.ok ? 'removed' : 'not removed'} ${r.login}${r.error ? `: ${r.error}` : ''}`); break; }
          const d = A.accessDiff(dir);
          if (d.error) { console.log(d.error); break; }
          console.log(`project ${d.project} -> reports ${d.reports}`);
          console.log(d.missing.length ? `missing (${d.missing.length}): ${d.missing.map((p) => p.login).join(', ')}\n  invite: hub.mjs team access --invite ${d.missing.map((p) => p.login).join(',')}` : 'everyone on the project can open the reports');
          if (d.pending.length) console.log(`invited, not accepted yet: ${d.pending.map((p) => p.login).join(', ')}`);
          if (d.extra.length) console.log(`has access but isn't a project collaborator: ${d.extra.map((p) => p.login).join(', ')}\n  remove one: hub.mjs team access --remove <login>`);
          if (d.note) console.log(d.note);
          break;
        }
        if (sub === 'pages') {
          if (arg === 'on') { const r = await T.enablePages(dir, { mode: o.public ? 'public' : o.private ? 'private' : undefined, shellRepo: o['on-repo'] ? false : undefined }); console.log(`${r.why}\n  ${r.url}`); }
          else if (arg === 'off') console.log(JSON.stringify(T.disablePages(dir), null, 2));
          else die('usage: hub.mjs team pages on|off');
          break;
        }
        if (sub === 'init') res = T.init(dir, arg);
        else if (sub === 'join') res = await T.join(arg, { dir: o.dir });
        else if (sub === 'sync') res = await T.sync(dir);
        else if (sub === 'status') res = T.status(dir);
        else if (sub === 'rebuild') res = await T.rebuild(dir);
        else die('usage: hub.mjs team setup [--repo owner/name] [--public] | access [--invite a,b | --remove x] | init <url> | join <owner/repo|url> [--dir P] | sync | status | rebuild');
        console.log(JSON.stringify(res, null, 2));
        if (sub === 'join' && res.config) console.log(`kit now uses ${res.dir} (storeDir in ${res.config}); restart the hub. Or set ${res.envHint}`);
        break;
      }
      case 'purge': console.log(`purged ${purgeHub(dir)} deleted reports from hub.json (files kept)`); break;
      default: die('usage: hub.mjs add|update|list|mine|ref|open|move|rename|pin|unpin|archive|unarchive|delete|restore|folder|purge');
    }
  } catch (e) {
    die(e.message);
  }
}
