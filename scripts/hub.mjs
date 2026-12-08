#!/usr/bin/env node
// Report hub CLI (agents). Store: $REPORT_HUB_DIR or ~/agent-reports (see config.mjs)
//   hub.mjs add <file.md> [--title T] [--folder F] [--after <id>] [--icon 📊] [--author NAME] [--comments <old.comments.json>] [--id ID]
//   hub.mjs icon <id> <emoji>                set (or clear, with no emoji) the tab icon
//   hub.mjs update <id> [<file.md>] [--job J] re-render (optionally replace the Markdown first; --job marks edit J done)
//   hub.mjs progress <id> <job> "step" | --fail "why"   live status of an "Edit with the agent" job
//   hub.mjs list [--json] [--all]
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
import { compactRef, stablePath } from './agent-link.mjs';
import { reanchorFile, summaryLines, commentsKit } from './reanchor.mjs';
import { hubDir, paths, loadHub, hubOp, purgeHub, newId, pathName, homeOf } from './hub-store.mjs';
import { renderReport, lintReport, renderSince } from './report-lib.mjs';
import { sinceFromDir } from './blocks-more.mjs';
import { load as loadComments } from './comments-store.mjs';
import { load as loadHighlights } from './highlights-store.mjs';
import { isMain } from './is-main.mjs';
import { seedBase } from './team.mjs';

const HERE = path.dirname(new URL(import.meta.url).pathname).replace(/(\.report-hub-kit\/)[^/]+\//, '$1current/');
export const PORT = config.port;
const die = (m) => { console.error(m); process.exit(2); };

// Copy local images referenced as ![alt](path) next to the source into reports/<id>/assets/ and rewrite the links.
export function importImages(md, srcFile, reportDir) {
  return md.replace(/!\[([^\]]*)\]\(([^)\s]+)(\s+"[^"]*")?\)/g, (all, alt, src, title = '') => {
    if (/^(https?:|data:|assets\/)/.test(src)) return all;
    const abs = path.resolve(path.dirname(srcFile), decodeURIComponent(src));
    if (!fs.existsSync(abs)) return all;
    fs.mkdirSync(path.join(reportDir, 'assets'), { recursive: true });
    const name = path.basename(abs).replace(/[^A-Za-z0-9._-]/g, '_');
    fs.copyFileSync(abs, path.join(reportDir, 'assets', name));
    return `![${alt}](assets/${name}${title})`;
  });
}

function stampFor(dir, id) {
  const d = paths(dir).report(id);
  let meta = {};
  try { meta = JSON.parse(fs.readFileSync(path.join(d, 'meta.json'), 'utf8')); } catch {}
  const src = meta.source ? loadHub(dir).reports.find((r) => r.id === meta.source) : null;
  return { author: meta.author, created: meta.created, follows: src ? { id: src.id, title: src.title } : null };
}
export function renderInto(dir, id) {
  const d = paths(dir).report(id);
  const md = fs.readFileSync(path.join(d, 'report.md'), 'utf8');
  for (const w of lintReport(md)) console.warn(`lint ${id}:${w.line}: ${w.msg}`);
  // "Since last report" is recomputed on every render, so later ticks/decisions on the source show up.
  let since = '';
  const st = stampFor(dir, id);
  if (st.follows && fs.existsSync(path.join(paths(dir).report(st.follows.id), 'report.md'))) since = renderSince(sinceFromDir(paths(dir).report(st.follows.id), md), st.follows.title);
  fs.writeFileSync(path.join(d, 'report.html'), renderReport(md, { strict: true, stamp: stampFor(dir, id), since, displayTitle: (loadHub(dir).reports.find((r) => r.id === id) || {}).title || '' }));
  // keep comments on their text after an edit (reworded / moved text is found again; the rest is marked detached)
  try { return reanchorFile(path.join(d, 'comments.json'), md); } catch (e) { console.warn(`re-anchor ${id}: ${e.message.split('\n')[0]}`); return null; }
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
        if (file) fs.writeFileSync(path.join(paths(dir).report(id), 'report.md'), importImages(fs.readFileSync(file, 'utf8'), file, paths(dir).report(id)));
        const ra = renderInto(dir, id);
        // lane 8 (edit with the agent): --job <id> marks that edit done and saves the new version
        if (typeof o.job === 'string') { const { finish } = await import('./edit-jobs.mjs'); const j = finish(paths(dir).report(id), o.job); console.log(`edit ${j.id} done (version ${j.after})`); }
        console.log(`re-rendered ${id}`);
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
        const [id, ...name] = o._;
        if (!id) die('usage: hub.mjs agent-session <id> <session name>   (alias: owner; empty name clears it)');
        hubOp({ op: 'owner', id, owner: name.join(' ') }, dir);
        console.log(`owner of ${id}: ${name.join(' ') || '(none)'}`);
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
          const open = loadComments(path.join(paths(dir).report(r.id), 'comments.json')).threads.filter((t) => t.status === 'open').length;
          const hl = loadHighlights(path.join(paths(dir).report(r.id), 'highlights.json')).highlights.filter((h) => !h.deleted).length;
          console.log(`${r.id}  [${fname(r.folder)}]  ${r.title}${r.pinned ? '  (pinned)' : ''}${r.archived ? '  (archived)' : ''}${r.deleted ? '  (deleted)' : ''}  ${open} open comments${hl ? `  ${hl} highlights` : ''}`);
        }
        break;
      }
      case 'ref': console.log(reference(dir, o._[0])); break;
      case 'send': { const { pushInbox } = await import('./agent-link.mjs'); const r = loadHub(dir).reports.find((x) => x.id === o._[0]); if (!r || !r.owner) die('no owner'); pushInbox(dir, r.owner, compactRef(dir, r.id), { report: r.id, kind: 'send' }); console.log(`queued for ${r.owner}`); break; }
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
        if (sub === 'setup') {
          res = await T.setup(dir, { repo: o.repo, public: !!o.public, pages: !o['no-pages'], pagesOnRepo: !!o['pages-on-repo'] });
          console.log(`team store: ${res.dir} -> ${res.repo}${res.error ? `\npush failed: ${res.error}` : ''}\nteammates join with:\n  ${res.join}`);
          if (res.pages) console.log(`${res.pages.why}\n  ${res.pages.url}${res.pages.shellRepo ? ` (shell repo ${res.pages.shellRepo})` : ''}${res.pages.error ? `; could not switch Pages on: ${res.pages.error}` : ''}`);
          else console.log('Pages: off (--no-pages). Turn on later: hub.mjs team pages on');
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
        else die('usage: hub.mjs team setup [--repo owner/name] [--public] | init <url> | join <owner/repo|url> [--dir P] | sync | status | rebuild');
        console.log(JSON.stringify(res, null, 2));
        if (sub === 'join' && res.config) console.log(`kit now uses ${res.dir} (storeDir in ${res.config}); restart the hub. Or set ${res.envHint}`);
        break;
      }
      case 'purge': console.log(`purged ${purgeHub(dir)} deleted reports from hub.json (files kept)`); break;
      default: die('usage: hub.mjs add|update|list|ref|open|move|rename|pin|unpin|archive|unarchive|delete|restore|folder|purge');
    }
  } catch (e) {
    die(e.message);
  }
}
