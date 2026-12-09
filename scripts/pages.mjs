// GitHub Pages site for a team store (on by default from `team setup`; `hub.mjs team pages on|off`).
// Default host: a separate PUBLIC repo <owner>/<name>-hub that holds only the app shell (git config hub.pagesRemote).
// buildSite(): a static, phone-first copy of every live report: index of tabs (folders in hub order), each report
// page with its outline/blocks, charts and diagrams from vendored libs, comments/highlights/decisions read-only
// from the built data, and live + writable after a GitHub sign-in (static-client.mjs).
// publish(): commit the built folder to the gh-pages branch with plumbing (no checkout, no Actions) and push.
// Two modes (git config hub.pagesMode):
//   private (default; the reports repo is private): ONLY an app shell is published. No report text, titles, ids,
//            comments or logs: after a GitHub sign-in the shell reads the private repo with the visitor's token.
//   public  (the reports repo is public anyway): the full site, readable by anyone; commenting still needs sign-in.
// Reports are shown from the committed report.html (rendered by the hub on sync; the renderer needs Node).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { paths, loadHub, topKeys } from './hub-store.mjs';
import { VENDOR, vendorPath } from './viz.mjs';
import { writeIcons } from './favicon.mjs';
import crypto from 'node:crypto';
import { scriptHashes, reportCsp, SANITIZE_MARK } from './sanitize.mjs';
import { renderHtml } from './render-store.mjs';
import { sendable } from './comments-core.mjs';
import { reportPage, shellIndex, shellReport, tabList, page } from './site-core.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const LIB = ['oplog-core.mjs', 'comments-core.mjs', 'highlights-core.mjs', 'checklist-core.mjs', 'hub-core.mjs', 'site-core.mjs', 'static-client.mjs', 'shell.mjs'];
const KINDS = ['comments', 'highlights', 'checklist', 'decisions'];
export const PAGES_WARNING = 'GitHub Pages sites are PUBLIC on most plans, even for a private repo. Private mode publishes only the sign-in shell; public mode publishes every report.';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const git = (dir, args, env) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...env } }).trim();
const tryGit = (dir, args, env) => { try { return git(dir, args, env); } catch { return ''; } };
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };

// owner/name from the origin URL (github.com only); hub.pagesRepo overrides (tests, enterprise hosts)
export function repoSlug(dir) {
  const o = tryGit(dir, ['config', '--get', 'hub.pagesRepo']);
  if (o) return o;
  const m = tryGit(dir, ['config', '--get', 'remote.origin.url']).match(/github\.com[:/]([^/]+)\/([^/]+?)(\.git)?$/);
  return m ? `${m[1]}/${m[2]}` : null;
}
export const pagesUrl = (slug) => (slug ? `https://${slug.split('/')[0]}.github.io/${slug.split('/')[1]}/` : null);
export const pagesEnabled = (dir) => tryGit(dir, ['config', '--get', 'hub.pages']) === 'true';
// Where the site is published: a separate PUBLIC shell repo (git config hub.pagesRemote = its URL; the default from
// `team setup`, free on any plan) or the reports repo itself (origin; private-repo Pages needs a paid plan).
export const pagesRemote = (dir) => tryGit(dir, ['config', '--get', 'hub.pagesRemote']) || null;
const slugOfUrl = (u) => { const m = String(u || '').match(/github\.com[:/]([^/]+)\/([^/]+?)(\.git)?\/?$/); return m ? `${m[1]}/${m[2]}` : null; };
// owner/name of the repo that serves the site (hub.pagesHostRepo overrides, for tests)
export const pagesHost = (dir) => tryGit(dir, ['config', '--get', 'hub.pagesHostRepo']) || (pagesRemote(dir) ? slugOfUrl(pagesRemote(dir)) : repoSlug(dir));
// A separate shell repo only ever gets the shell, whatever the mode says.
export const pagesMode = (dir) => (pagesRemote(dir) ? 'private' : tryGit(dir, ['config', '--get', 'hub.pagesMode']) === 'public' ? 'public' : 'private');
export function setPages(dir, on, mode, { remote } = {}) {
  git(dir, ['config', 'hub.pages', on ? 'true' : 'false']);
  if (mode) git(dir, ['config', 'hub.pagesMode', mode === 'public' ? 'public' : 'private']);
  if (remote) git(dir, ['config', 'hub.pagesRemote', remote]);
  if (remote === false) tryGit(dir, ['config', '--unset', 'hub.pagesRemote']);
  const m = pagesMode(dir);
  return { enabled: on, mode: m, shellRepo: pagesRemote(dir) ? pagesHost(dir) : null, url: pagesUrl(pagesHost(dir)), why: on ? modeWhy(m, !!pagesRemote(dir)) : null };
}
export const modeWhy = (m, shellRepo) => (m === 'public'
  ? 'Pages: full site (the reports repo is public, so its content already is). Commenting needs a GitHub sign-in.'
  : shellRepo
    ? 'Pages: a separate public repo holds only the app shell (free on any plan); your reports stay in the private repo, and readers sign in with a GitHub token to read them.'
    : 'Pages: app shell only, served from the private reports repo itself (needs a plan with Pages for private repos); readers sign in with GitHub to read the repo.');

function indexPage(dir, live, repo) {
  const h = loadHub(dir);
  const counts = Object.fromEntries(live.map((r) => [r.id, (readJson(path.join(paths(dir).report(r.id), 'comments.json'), { threads: [] }).threads || []).filter((t) => t.status === 'open' && sendable(t)).length])); // an update note nobody replied to is not counted per report
  return page('Reports', `<main><h1>Reports</h1>${tabList(h, live, (id) => `r/${id}/`, counts)}<p>${esc(repo || '')} · built ${esc(new Date().toISOString().slice(0, 16).replace('T', ' '))} UTC</p></main>`);
}

// Build the site into `out` (mode: 'private' = shell only, 'public' = every live report).
export async function buildSite(dir, out, { repo = repoSlug(dir), branch = 'main', mode = pagesMode(dir) } = {}) {
  fs.rmSync(out, { recursive: true, force: true });
  for (const d of ['lib', 'vendor']) fs.mkdirSync(path.join(out, d), { recursive: true });
  for (const f of LIB) fs.copyFileSync(path.join(here, f), path.join(out, 'lib', f));
  fs.copyFileSync(path.join(here, '..', 'templates', 'inline-ui.js'), path.join(out, 'lib', 'inline-ui.js')); // shared inline confirm/input/toast
  for (const v of VENDOR) if (fs.existsSync(vendorPath(v))) fs.copyFileSync(vendorPath(v), path.join(out, 'vendor', v));
  fs.writeFileSync(path.join(out, 'team.json'), JSON.stringify({ repo, branch }));
  fs.writeFileSync(path.join(out, '.nojekyll'), '');
  writeIcons(out); // tab icon + home-screen icon for the index and the private shell pages
  if (mode !== 'public') {
    fs.writeFileSync(path.join(out, 'index.html'), shellIndex());
    fs.writeFileSync(path.join(out, 'r.html'), shellReport());
    return { out, mode: 'private', reports: [] };
  }
  fs.mkdirSync(path.join(out, 'data'), { recursive: true });
  const live = loadHub(dir).reports.filter((r) => !r.deleted && !r.archived);
  const built = [];
  for (const r of live) {
    const d = paths(dir).report(r.id);
    // publish only a page rendered HERE from report.md through the sanitizer; a report.html file is never trusted
    // (a teammate's commit or an older kit). A report that cannot render is left out, never published as-is.
    let html;
    try { html = renderHtml(dir, r.id); } catch (e) { console.warn(`pages: skip ${r.id}: ${String(e.message).split('\n')[0]}`); continue; }
    const od = path.join(out, 'r', r.id);
    fs.mkdirSync(od, { recursive: true });
    const built1 = reportPage(html, { id: r.id, repo, branch });
    // GitHub Pages sends no headers: the same CSP as the hub goes in a meta tag, hashing the scripts of this page
    // we just built ourselves (the sanitized body holds none)
    const csp = reportCsp(scriptHashes(built1, crypto.createHash), { connect: 'https://api.github.com' });
    fs.writeFileSync(path.join(od, 'index.html'), built1.replace(/<head>/i, () => `<head><meta http-equiv="Content-Security-Policy" content="${csp.replace(/; frame-ancestors[^;]*/, '').replace(/"/g, '&quot;')}">`));
    writeIcons(od, r); // the report's own emoji / colour icon, else the logo
    if (fs.existsSync(path.join(d, 'assets'))) fs.cpSync(path.join(d, 'assets'), path.join(od, 'assets'), { recursive: true, filter: (s) => !fs.lstatSync(s).isSymbolicLink() }); // never publish a symlink
    const data = {};
    for (const k of KINDS) data[k] = readJson(path.join(d, `${k}.json`), k === 'comments' ? { threads: [] } : k === 'highlights' ? { highlights: [] } : { lists: {}, decisions: {} });
    fs.writeFileSync(path.join(out, 'data', `${r.id}.json`), JSON.stringify(data));
    built.push(r.id);
  }
  fs.writeFileSync(path.join(out, 'index.html'), indexPage(dir, live.filter((r) => built.includes(r.id)), repo));
  return { out, mode: 'public', reports: built };
}

// Commit `out` as the next gh-pages commit (parent = the target's gh-pages when it exists) and push it to the target
// (the separate shell repo when hub.pagesRemote is set, else origin).
export function publish(dir, out, { push = true } = {}) {
  const idx = path.join(os.tmpdir(), `hub-pages-idx-${process.pid}-${Date.now()}`);
  const env = { GIT_INDEX_FILE: idx };
  const remote = pagesRemote(dir) || 'origin';
  const local = pagesRemote(dir) ? 'refs/heads/hub-pages' : 'refs/heads/gh-pages';
  const track = pagesRemote(dir) ? 'refs/remotes/hub-pages/gh-pages' : 'refs/remotes/origin/gh-pages';
  try {
    if (push) tryGit(dir, ['fetch', '-q', remote, `+refs/heads/gh-pages:${track}`]);
    const parent = tryGit(dir, ['rev-parse', '-q', '--verify', track]) || tryGit(dir, ['rev-parse', '-q', '--verify', local]);
    git(dir, ['--work-tree', out, 'add', '-A', '-f', '.'], env);
    const tree = git(dir, ['write-tree'], env);
    if (parent && tryGit(dir, ['rev-parse', `${parent}^{tree}`]) === tree) return { commit: parent, changed: false };
    const commit = git(dir, ['commit-tree', tree, ...(parent ? ['-p', parent] : []), '-m', `pages: ${new Date().toISOString()}`]);
    git(dir, ['update-ref', local, commit]);
    if (push) git(dir, ['push', '-q', remote, `${local}:refs/heads/gh-pages`]);
    return { commit, changed: true, remote };
  } finally { fs.rmSync(idx, { force: true }); }
}

export async function buildAndPublish(dir, { push = true } = {}) {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-pages-'));
  try {
    // team.json names the DATA repo (the private reports repo), whatever repo serves the site
    const b = await buildSite(dir, out, { repo: repoSlug(dir), branch: tryGit(dir, ['rev-parse', '--abbrev-ref', 'HEAD']) || 'main' });
    return { ...publish(dir, out, { push }), mode: b.mode, reports: b.reports, url: pagesUrl(pagesHost(dir)) };
  } finally { fs.rmSync(out, { recursive: true, force: true }); }
}
