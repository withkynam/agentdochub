// Private-mode Pages shell (browser). Holds no report content: after sign-in it reads the PRIVATE repo with the
// visitor's own token (GitHub enforces access) and renders tabs + reports in the browser.
import { createClient, explain, serveProxy } from './static-client.mjs';

// r.html after sign-in: one full-size sandboxed frame for the report (scripts yes, same origin no)
export const FRAME_PAGE = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>Report</title><style>html,body{margin:0;height:100%;background:Canvas;color-scheme:light dark}iframe{border:0;display:block;width:100%;height:100%}</style></head><body><iframe id="report-frame" title="Report" sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox allow-downloads" referrerpolicy="no-referrer"></iframe></body></html>`;
import { reportPage, tabList } from './site-core.mjs';

const KEY = 'hub.gh.token';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = (win) => ({ get: () => { try { return win.localStorage.getItem(KEY) || ''; } catch { return ''; } }, set: (v) => { try { if (v) win.localStorage.setItem(KEY, v); else win.localStorage.removeItem(KEY); } catch {} } });
const cfgOf = async (win, base = './') => (await win.fetch(`${base}team.json`)).json();

// QR sign-in: the desktop hub's QR opens this page with #t=<token>&ts=<ms>&n=<nonce>. Fragments never reach any
// server. Read it once, clear it from the address bar at once, then accept it only if it is under 2 minutes old and
// its nonce was never used on this phone. Returns null (no fragment) | {ok:true} | {ok:false, reason}.
export const LINK_TTL_MS = 2 * 60000;
const NONCES = 'hub.nonces';
export function takeFragment(win, { now = Date.now() } = {}) {
  const h = String((win.location && win.location.hash) || '');
  if (!/^#t=/.test(h)) return null;
  try { win.history.replaceState(null, '', win.location.pathname + win.location.search); } catch {}
  const p = new URLSearchParams(h.slice(1));
  const t = p.get('t'), ts = Number(p.get('ts')), n = p.get('n');
  if (!t || !ts || !n) return { ok: false, reason: 'This sign-in link is incomplete. Make a new one on your computer.' };
  if (now - ts > LINK_TTL_MS || ts - now > 30000) return { ok: false, reason: 'This sign-in link expired (links work for 2 minutes). Make a new one on your computer.' };
  let used = [];
  try { used = JSON.parse(win.localStorage.getItem(NONCES) || '[]'); } catch {}
  if (used.includes(n)) return { ok: false, reason: 'This sign-in link was already used on this phone. Make a new one on your computer.' };
  try { win.localStorage.setItem(NONCES, JSON.stringify([...used, n].slice(-200))); } catch {}
  store(win).set(t);
  return { ok: true };
}

// index.html: sign-in gate, then the tab list from hub.log.jsonl. Returns {state, error?} (tests).
export async function startShell({ win = globalThis, fetch, cfg, now } = {}) {
  const d = win.document, tok = store(win);
  const gate = d.getElementById('gate'), list = d.getElementById('list'), msg = d.getElementById('msg');
  const qr = takeFragment(win, { now: now || Date.now() });
  // a QR link opened while this page is already open only changes the #fragment (no new page load): run again
  if (win.addEventListener) win.addEventListener('hashchange', () => { if (/^#t=/.test(String(win.location.hash))) win.location.reload(); });
  const note = d.getElementById('phoneNote');
  const signin = d.getElementById('signin'), signout = d.getElementById('signout'), repoEl = d.getElementById('repo');
  // no browser dialogs: the token is pasted into an inline field in place of the button (templates/inline-ui.js)
  const UI = win.InlineUI;
  if (signin && UI) signin.addEventListener('click', () => {
    UI.input(d.getElementById('signinBox') || signin.parentNode, { type: 'password', placeholder: 'github_pat_…', label: 'Token', ok: 'Sign in' })
      .then((t) => { if (t) { tok.set(t); win.location.reload(); } });
  });
  // Sign out: forget the token (and this browser's seen-mentions list), back to the sign-in screen
  const out = () => { tok.set(''); try { win.localStorage.removeItem('hub.mentions.seen'); } catch {} win.location.reload(); };
  if (signout) signout.addEventListener('click', () => {
    if (!UI) return out();
    UI.confirm(signout.parentNode, { text: 'Sign out? This browser forgets your GitHub token.', ok: 'Sign out', danger: true }).then((ok) => { if (ok) out(); });
  });
  try { cfg = cfg || (await cfgOf(win)); } catch { cfg = cfg || {}; }
  if (repoEl && cfg.repo) repoEl.textContent = cfg.repo;
  const token = tok.get();
  if (qr && !qr.ok && msg) { msg.textContent = qr.reason; msg.className = 'err'; }
  if (!token) { if (signout) signout.hidden = true; if (note) note.hidden = true; return { state: 'signed-out', signOut: out, qr }; }
  if (signout) signout.hidden = false;
  if (note) note.hidden = false; // "This phone gets your GitHub access; use Sign out to remove it."
  try {
    const c = createClient({ ...cfg, token, ...(fetch ? { fetch } : {}) });
    const login = await c.whoami();
    const h = await c.hub();
    const live = h.reports.filter((r) => !r.deleted && !r.archived);
    list.innerHTML = tabList(h, live, (id) => `r.html?id=${encodeURIComponent(id)}`);
    list.hidden = false; gate.hidden = true;
    msg.textContent = `Signed in as ${login} · ${cfg.repo}`;
    // mentions of me (badge + list above the tabs); seen ones remembered in this browser
    let mine = [];
    try { mine = await c.mentions(live.map((r) => r.id), login); } catch {}
    const seenKey = 'hub.mentions.seen', seen = new Set((() => { try { return JSON.parse(win.localStorage.getItem(seenKey) || '[]'); } catch { return []; } })());
    const unseen = mine.filter((m) => !seen.has(m.message)).length;
    if (mine.length) {
      const title = (id) => (h.reports.find((r) => r.id === id) || {}).title || id;
      list.innerHTML = `<h2>Mentions${unseen ? ` <span class="n">${unseen}</span>` : ''}</h2><ul>${mine.slice(0, 20).map((m) => `<li><a href="r.html?id=${encodeURIComponent(m.report)}#c-${encodeURIComponent(m.thread)}">${esc(m.who)}: ${esc(m.text.length > 90 ? m.text.slice(0, 89) + '…' : m.text)}<span class="n">${esc(title(m.report))}</span></a></li>`).join('')}</ul>` + list.innerHTML;
      try { win.localStorage.setItem(seenKey, JSON.stringify(mine.map((m) => m.message).slice(0, 500))); } catch {}
    }
    if (win.document) win.document.title = unseen ? `(${unseen}) Reports` : 'Reports';
    return { state: 'signed-in', reports: live.map((r) => r.id), mentions: mine, unseen, signOut: out, qr };
  } catch (e) {
    // plain words; only a refused token (or one that cannot see the repo) is forgotten; offline keeps you signed in
    const x = explain(e, cfg.repo);
    msg.textContent = x.text;
    msg.className = 'err';
    if (x.forget) { tok.set(''); if (signout) signout.hidden = true; if (note) note.hidden = true; }
    else if (gate && d.createElement) {
      // still signed in: no sign-in form, just one Reload button
      gate.hidden = true;
      const b = d.createElement('button'); b.type = 'button'; b.id = 'reload'; b.textContent = 'Reload';
      b.addEventListener('click', () => win.location.reload());
      msg.after ? msg.after(b) : msg.parentNode.insertBefore(b, msg.nextSibling);
    }
    return { state: x.forget ? 'no-access' : 'unreachable', error: e.message, message: x.text };
  }
}

// Swap every <img data-hub-asset="assets/x.png"> for an object URL of the file fetched through the API. Returns
// {loaded, failed}. A failed image keeps its alt text.
export async function loadAssets(win, client, id) {
  const imgs = [...(win.document.querySelectorAll ? win.document.querySelectorAll('img[data-hub-asset],video[data-hub-asset]') : [])];
  let loaded = 0, failed = 0;
  const URLs = win.URL || globalThis.URL;
  // comment attachments (media.js) load the same way, on demand
  win.__assetUrl = (rel) => client.asset(id, rel).then((b) => URLs.createObjectURL(b));
  await Promise.all(imgs.map(async (img) => {
    // a report video keeps its #t=0.1 poster hint on the object URL
    const [rel, frag] = img.getAttribute('data-hub-asset').split('#');
    try { img.src = URLs.createObjectURL(await client.asset(id, rel)) + (frag ? '#' + frag : ''); loaded++; }
    catch { failed++; }
  }));
  return { loaded, failed };
}

// r.html?id=<id>: fetch the committed report.html from the repo and render it as a live, commentable page.
export async function openReport({ win = globalThis, fetch, cfg, id } = {}) {
  const token = store(win).get();
  if (!token) { win.location.href = './'; return { state: 'signed-out' }; }
  cfg = cfg || (await cfgOf(win));
  id = id || new URLSearchParams(win.location.search).get('id');
  const c = createClient({ ...cfg, token, ...(fetch ? { fetch } : {}) });
  try {
    // report images live in the private repo (reports/<id>/assets/): keep them out of the page's src (the Pages site
    // does not have them) and load each one through the API with the token, as an object URL
    const raw = (await c.reportHtml(id)).replace(/(<(?:img|video)\b[^>]*?\s)src=(["'])(assets\/[^"']+)\2/gi, '$1src="" data-hub-asset=$2$3$2');
    // The committed report.html is NOT trusted (any teammate can commit one): it runs in a sandboxed iframe without
    // allow-same-origin, so it cannot read this page's localStorage (the token). Its comments, highlights and images
    // come through serveProxy, for this one report only.
    const html = reportPage(raw, { id, repo: cfg.repo, branch: cfg.branch, base: './', back: './', data: false, frame: true });
    win.document.open(); win.document.write(FRAME_PAGE); win.document.close();
    const frame = win.document.getElementById('report-frame');
    const stop = serveProxy(win, frame, c, id, { onSignOut: () => { store(win).set(''); try { win.localStorage.removeItem('hub.mentions.seen'); } catch {} win.location.href = './'; } });
    frame.srcdoc = html;
    return { state: 'shown', html, frame, stop };
  } catch (e) {
    const x = explain(e, cfg.repo);
    if (x.forget) store(win).set('');
    const m = win.document.getElementById('msg');
    if (m) { m.innerHTML = ''; m.textContent = x.text + ' '; m.className = 'err'; const a = win.document.createElement ? win.document.createElement('a') : null; if (a) { a.href = './'; a.textContent = 'Back to the list'; m.appendChild(a); } }
    return { state: 'error', error: e.message, message: x.text };
  }
}
