// Test helper: a minimal GitHub REST fake over a local bare repo (ref ETags, raw contents, dir listing,
// create-only PUT committed + pushed as 'octo'). Not a test file itself.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const tryGit = (cwd, ...a) => { try { return git(cwd, ...a); } catch { return null; } };
export function fakeGitHub(bare, root) {
  const work = path.join(root, `gh-work-${Date.now()}`);
  git(root, 'clone', '-q', bare, work);
  git(work, 'config', 'user.name', 'octo'); git(work, 'config', 'user.email', 'octo@users.noreply.github.com');
  const log = [];
  const res = (body, status = 200, headers = {}) => new Response(body == null ? null : typeof body === 'string' ? body : JSON.stringify(body), { status, headers });
  async function fetch(url, opts = {}) {
    const u = new URL(url), h = opts.headers || {}, method = opts.method || 'GET';
    log.push({ method, path: u.pathname + u.search, h, body: opts.body });
    if (!h.authorization) return res({ message: 'Requires authentication' }, 401);
    if (u.pathname === '/user') return res({ login: 'octo' });
    const m = u.pathname.match(/^\/repos\/acme\/reports\/(git\/ref\/heads\/(.+)|contents\/(.+))$/);
    if (!m) return res({ message: 'Not Found' }, 404);
    if (m[2]) {
      const sha = git(bare, 'rev-parse', m[2]), etag = `"${sha}"`;
      if (h['if-none-match'] === etag) { log[log.length - 1].status = 304; return res(null, 304, { etag }); }
      return res({ object: { sha } }, 200, { etag });
    }
    const p = decodeURIComponent(m[3]);
    if (method === 'PUT') {
      const b = JSON.parse(opts.body);
      git(work, 'pull', '-q', '--rebase', 'origin', b.branch);
      const fp = path.join(work, p);
      if (fs.existsSync(fp)) return res({ message: 'sha wasn\'t supplied' }, 422);
      fs.mkdirSync(path.dirname(fp), { recursive: true });
      fs.writeFileSync(fp, Buffer.from(b.content, 'base64'));
      git(work, 'add', '--', p); git(work, 'commit', '-q', '-m', b.message); git(work, 'push', '-q', 'origin', `HEAD:${b.branch}`);
      return res({ content: { path: p } }, 201);
    }
    const ref = u.searchParams.get('ref') || 'main';
    if ((h.accept || '').includes('raw') && /\/assets\//.test(p)) { // binary: the exact bytes
      try { return new Response(execFileSync('git', ['show', `${ref}:${p}`], { cwd: bare, stdio: ['ignore', 'pipe', 'ignore'] }), { status: 200 }); } catch { return res({ message: 'Not Found' }, 404); }
    }
    if ((h.accept || '').includes('raw')) { const t = tryGit(bare, 'show', `${ref}:${p}`); return t == null ? res({ message: 'Not Found' }, 404) : res(t + '\n'); }
    const ls = tryGit(bare, 'ls-tree', '--name-only', `${ref}:${p}`);
    if (ls == null) return res({ message: 'Not Found' }, 404);
    return res(ls.split('\n').filter(Boolean).map((name) => ({ name, path: `${p}/${name}`, type: 'file' })));
  }
  return { fetch, log };
}

