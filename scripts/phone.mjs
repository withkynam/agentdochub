// "Sign in on phone": the desktop hub shows a QR that opens the Pages app with the GitHub token in the URL FRAGMENT
// (#t=<token>&ts=<ms>&n=<nonce>). Fragments are never sent in HTTP requests; the phone app reads it once, keeps the
// token in localStorage, clears the fragment at once (history.replaceState), refuses links older than 2 minutes, and
// refuses a nonce it has already used. No helper server.
//
// The token: a fine-grained token scoped to the reports repo, made once on GitHub's new-token page (opened
// pre-filled), pasted into the hub, and kept in a personal file in this store's .git folder (never committed,
// never synced). `gh auth token` is a fallback only after an explicit warning: it carries the CLI's broad access.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import qrcodegen from './vendor/qrcodegen.mjs';
import { pagesUrl, pagesHost, repoSlug, pagesEnabled } from './pages.mjs';

export const LINK_TTL_MS = 2 * 60000;
export const GH_WARNING = 'The GitHub CLI token gives this phone the same broad access as your `gh` login: every repo and org you can reach, not just the reports repo. Prefer a fine-grained token scoped to the reports repo.';
const tokenFile = (dir) => path.join(dir, '.git', 'hub-phone-token.json');
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };

// GitHub's new fine-grained token page, pre-filled where GitHub supports it (name, description, owner, expiry,
// Contents: read and write). You still pick the one repository on that page.
export function tokenPageUrl(dir) {
  const slug = repoSlug(dir) || '';
  const [owner = '', name = 'reports'] = slug.split('/');
  const q = new URLSearchParams({ name: 'report hub phone', description: `Phone access to ${slug || 'the reports repo'} for the report hub app. Select only this repository.`, target_name: owner, expires_in: '90', contents: 'write' });
  return `https://github.com/settings/personal-access-tokens/new?${q}`;
}

export function phoneStatus(dir) {
  const t = readJson(tokenFile(dir), null);
  const team = fs.existsSync(path.join(dir, '.git'));
  return { team, pages: team && pagesEnabled(dir), pagesUrl: team ? pagesUrl(pagesHost(dir)) : null, repo: team ? repoSlug(dir) : null, hasToken: !!(t && t.token), kind: t ? t.kind : null, savedAt: t ? t.at : null, tokenUrl: team ? tokenPageUrl(dir) : null, ...(t && t.kind === 'gh' ? { warning: GH_WARNING } : {}) };
}
function save(dir, token, kind) {
  if (!fs.existsSync(path.join(dir, '.git'))) throw new Error('Set up or join a team first: the phone app reads the team repo.');
  const f = tokenFile(dir);
  fs.writeFileSync(f, JSON.stringify({ token, kind, at: new Date().toISOString() }) + '\n', { mode: 0o600 });
  try { fs.chmodSync(f, 0o600); } catch {}
  return phoneStatus(dir);
}
// Paste once: only a fine-grained token (github_pat_…) is accepted here.
export function saveToken(dir, token) {
  const t = String(token || '').trim();
  if (!/^github_pat_[A-Za-z0-9_]{20,}$/.test(t)) throw new Error('That is not a fine-grained token (it starts with github_pat_). Make one on the GitHub page, for the reports repo only, with Contents: read and write.');
  return save(dir, t, 'fine-grained');
}
// Fallback: the GitHub CLI token, only with confirm:true (the caller showed GH_WARNING first).
export function useGhToken(dir, { confirm = false, gh = 'gh' } = {}) {
  if (!confirm) { const e = new Error(GH_WARNING); e.needsConfirm = true; throw e; }
  const t = execFileSync(gh, ['auth', 'token'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  if (!t) throw new Error('gh auth token returned nothing (run gh auth login)');
  return save(dir, t, 'gh');
}
export function forgetToken(dir) { fs.rmSync(tokenFile(dir), { force: true }); return phoneStatus(dir); }

// The QR target: <pages app>#t=<token>&ts=<ms>&n=<nonce>. Returns {svg, expiresAt}; `url` only when asked
// (tests): the page needs only the picture, so the token never appears as text on screen.
export function phoneLink(dir, { now = Date.now(), withUrl = false } = {}) {
  const t = readJson(tokenFile(dir), null);
  if (!t || !t.token) throw new Error('No phone token yet: paste a fine-grained token first.');
  const base = pagesUrl(pagesHost(dir));
  if (!base) throw new Error('No Pages site for this team yet (hub.mjs team pages on).');
  const nonce = crypto.randomBytes(8).toString('hex');
  const url = `${base}#t=${encodeURIComponent(t.token)}&ts=${now}&n=${nonce}`;
  return { svg: qrSvg(url), expiresAt: new Date(now + LINK_TTL_MS).toISOString(), ...(withUrl ? { url } : {}) };
}

// QR as a crisp SVG (one path; dark modules; 4-module quiet zone).
export function qrSvg(text, { ecc = 'MEDIUM' } = {}) {
  const qr = qrcodegen.QrCode.encodeText(text, qrcodegen.QrCode.Ecc[ecc]);
  const n = qr.size, q = 4, d = [];
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.getModule(x, y)) d.push(`M${x + q} ${y + q}h1v1h-1z`);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n + 2 * q} ${n + 2 * q}" shape-rendering="crispEdges" role="img" aria-label="Sign-in QR code"><rect width="100%" height="100%" fill="#fff"/><path d="${d.join('')}" fill="#000"/></svg>`;
}

// Loopback only (and a loopback Host header, against DNS rebinding): the token never leaves this computer except
// inside the QR picture on this screen.
export function isLocalRequest(req) {
  const ip = String(req.socket && req.socket.remoteAddress || '');
  const host = String(req.headers.host || '').replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
  return ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(ip) && ['127.0.0.1', 'localhost', '::1'].includes(host);
}
