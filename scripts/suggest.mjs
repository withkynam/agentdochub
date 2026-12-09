// Composer autocomplete data: GET /suggest?kind=skills|files|sessions|people&q=&report=<id>
//   skills   "/" list: <repo>/.claude/skills/*/SKILL.md + ~/.claude/skills/*/SKILL.md -> {name, desc, where}
//   files    "@" list: `git ls-files` of config.repo, fuzzy, top 20 -> {path, abs}
//   sessions "@" list: every local agent session (allAgents) -> {name, status, kind, isReportAgent}
//   people   "@" list: the team (GitHub collaborators / git authors) -> {login, name, avatar}
// Skills and files are cached 60 s per root, so a call is a filter over memory (well under 50 ms).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const TTL = 60000;
const cache = new Map(); // key -> {at, v}
function cached(key, make) {
  const c = cache.get(key);
  if (c && Date.now() - c.at < TTL) return c.v;
  const v = make();
  cache.set(key, { at: Date.now(), v });
  return v;
}
export function clearSuggestCache() { cache.clear(); }

// one-line description from SKILL.md frontmatter (description:, else the first non-heading line)
function skillInfo(file) {
  let t = '';
  try { t = fs.readFileSync(file, 'utf8').slice(0, 4000); } catch { return null; }
  const fm = t.match(/^---\n([\s\S]*?)\n---/);
  const get = (k) => { const m = fm && fm[1].match(new RegExp(`^${k}:\\s*(.*)$`, 'm')); return m ? m[1].replace(/^["']|["']$/g, '').trim() : ''; };
  const name = get('name') || path.basename(path.dirname(file));
  let desc = get('description');
  if (!desc) desc = (t.replace(/^---[\s\S]*?---/, '').split('\n').find((l) => l.trim() && !l.startsWith('#')) || '').trim();
  return { name, desc: desc.replace(/\s+/g, ' ').slice(0, 160) };
}
export function listSkills(roots) {
  return cached(`skills:${roots.join('|')}`, () => {
    const out = [], seen = new Set();
    for (const [root, where] of roots.map((r, i) => [r, i === 0 ? 'repo' : 'user'])) {
      let dirs = [];
      try { dirs = fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory() || d.isSymbolicLink()); } catch { continue; }
      for (const d of dirs) {
        const info = skillInfo(path.join(root, d.name, 'SKILL.md'));
        if (!info || seen.has(info.name)) continue;
        seen.add(info.name); out.push({ ...info, where });
      }
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  });
}
export function listFiles(repo) {
  return cached(`files:${repo}`, () => {
    try { return execFileSync('git', ['-C', repo, 'ls-files'], { encoding: 'utf8', maxBuffer: 64 << 20, timeout: 10000 }).split('\n').filter(Boolean); } catch { return []; }
  });
}

// fuzzy: every query char in order; contiguous runs, word starts and the basename score higher; shorter wins ties
export function fuzzyScore(q, s) {
  q = String(q || '').toLowerCase(); const t = String(s || '').toLowerCase();
  if (!q) return 1;
  let i = 0, score = 0, run = 0, last = -2;
  const base = t.lastIndexOf('/') + 1;
  for (let j = 0; j < t.length && i < q.length; j++) {
    if (t[j] !== q[i]) { run = 0; continue; }
    run = last === j - 1 ? run + 1 : 1;
    score += 1 + run * 2 + (j === 0 || /[\/\-_. ]/.test(t[j - 1]) ? 4 : 0) + (j >= base ? 2 : 0);
    last = j; i++;
  }
  if (i < q.length) return 0;
  if (t.includes(q)) score += 10 + (t.slice(base).startsWith(q) ? 10 : 0);
  return score - t.length * 0.01;
}
export function fuzzy(items, q, key, max = 20) {
  if (!q) return items.slice(0, max);
  return items.map((x) => [fuzzyScore(q, key(x)), x]).filter(([s]) => s > 0).sort((a, b) => b[0] - a[0]).slice(0, max).map(([, x]) => x);
}

export function suggestSkills(q, { repo, home = os.homedir() } = {}) {
  const all = listSkills([path.join(repo, '.claude', 'skills'), path.join(home, '.claude', 'skills')]);
  // the name decides; a description match only breaks ties / finds a skill whose name does not match
  const scored = q ? all.map((x) => [fuzzyScore(q, x.name) * 3 + fuzzyScore(q, x.desc) * 0.2, x]).filter(([s]) => s > 0).sort((a, b) => b[0] - a[0]).map(([, x]) => x) : all;
  return scored.slice(0, 20).map((x) => ({ name: x.name, desc: x.desc, where: x.where }));
}
// The repo root as the real path (symlinks resolved): what "inside the repo" is measured against, here and in the page.
export function repoRoot(repo) {
  return cached(`root:${repo}`, () => { try { return fs.realpathSync(repo); } catch { return ''; } });
}
// Files that are never offered: env files, keys, certificates, anything named like a secret (any folder on the way too).
const SECRET_NAME = /^(\.env.*|.*\.env|.*\.pem|.*\.key|.*key.*\.json|id_rsa.*|.*secret.*)$/i;
export const secretPath = (p) => String(p).split('/').some((seg) => SECRET_NAME.test(seg));
// abs is a real file inside root: not a symlink itself (lstat), and no symlinked folder leads out of the repo
function plainFileInside(root, abs) {
  try {
    if (!fs.lstatSync(abs).isFile()) return false;
    return fs.realpathSync(abs) === abs && abs.startsWith(root + path.sep);
  } catch { return false; }
}
// May the page draw "@/abs/path" as a link that opens the file? Only a real, non-secret file inside the repo
// (real paths compared). Comment text can come from anyone on a team store, so every other path stays plain text.
export function fileInRepo(abs, { repo } = {}) {
  const root = repoRoot(repo);
  abs = String(abs || '');
  if (!root || !path.isAbsolute(abs) || abs.length > 1024) return false;
  return plainFileInside(root, abs) && !secretPath(abs.slice(root.length + 1));
}
export function suggestFiles(q, { repo } = {}) {
  const root = repoRoot(repo);
  if (!root) return [];
  const safe = cached(`safe:${repo}`, () => listFiles(repo).filter((p) => !secretPath(p)));
  const out = [];
  // check a few more than 20 on disk, so skipped symlinks do not shorten the list
  for (const p of fuzzy(safe, q, (x) => x, 60)) {
    const abs = path.join(root, p);
    if (plainFileInside(root, abs)) out.push({ path: p, abs });
    if (out.length === 20) break;
  }
  return out;
}
