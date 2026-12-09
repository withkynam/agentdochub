// Page builders for the Pages site (no Node APIs): used by pages.mjs at build time and by shell.mjs in the browser.
//   public mode:  every report built into the site (r/<id>/index.html + data/<id>.json)
//   private mode: only an app shell (index.html, r.html, lib/, vendor/). Reports, logs and op files are read from
//                 the private repo with the visitor's own GitHub token; without access nothing but sign-in shows.
import { topKeys, childKeys } from './hub-core.mjs';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const BAR_CSS = `#hub-gh-bar{position:fixed;left:0;right:0;bottom:0;z-index:50;display:flex;gap:10px;align-items:center;padding:8px 14px calc(8px + env(safe-area-inset-bottom));font:13px/1.3 -apple-system,system-ui,sans-serif;background:color-mix(in srgb,Canvas 92%,transparent);border-top:1px solid color-mix(in srgb,CanvasText 15%,transparent);backdrop-filter:blur(8px);color:CanvasText}
#hub-gh-bar a{color:inherit;text-decoration:none;font-weight:600;white-space:nowrap}#hub-gh-bar .msg{flex:1;opacity:.75;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}#hub-gh-bar.err .msg{color:#d33;opacity:1}
#hub-gh-bar button{font:inherit;padding:8px 12px;min-height:44px;border-radius:10px;border:1px solid color-mix(in srgb,CanvasText 25%,transparent);background:transparent;color:inherit}body{padding-bottom:64px}`;
export const SHIM = `<script>(function(){var K=['comments','highlights','checklist','decisions'],of=window.fetch.bind(window),ready;window.__hubPage=new Promise(function(r){ready=r});window.__hubReady=ready;window.fetch=function(u,o){var k=typeof u==='string'?u.replace(/^\\.?\\//,''):'';if(k==='team/me')k='me';if(K.indexOf(k)>=0||k==='me')return window.__hubPage.then(function(p){return p.handle(k,o||{})});return of(u,o)}})()</script>`;
const PAGE_CSS = `:root{color-scheme:light dark}body{margin:0;font:16px/1.4 -apple-system,system-ui,sans-serif;background:Canvas;color:CanvasText;padding:16px 16px calc(24px + env(safe-area-inset-bottom))}main{max-width:720px;margin:0 auto}h1{font-size:22px;margin:8px 0 16px}h2{font-size:13px;text-transform:uppercase;letter-spacing:.04em;opacity:.6;margin:22px 0 6px}ul{list-style:none;margin:0;padding:0}li a{display:flex;align-items:center;gap:8px;min-height:44px;padding:6px 10px;border-radius:10px;color:inherit;text-decoration:none}li a:active{background:color-mix(in srgb,CanvasText 8%,transparent)}.n{margin-left:auto;font-size:12px;padding:1px 8px;border-radius:10px;background:color-mix(in srgb,CanvasText 10%,transparent)}p{opacity:.7;font-size:13px}button{font:inherit;min-height:44px;padding:8px 16px;border-radius:10px;border:1px solid color-mix(in srgb,CanvasText 25%,transparent);background:transparent;color:inherit}.err{color:#d33;opacity:1}`;

// A rendered report.html turned into a static page: relative vendor paths, fetch shim, sign-in bar.
// base = path from the page to the site root; data = public mode only (built data/<id>.json).
// frame = private shell: the page runs in a sandboxed iframe with no token; its data and images come from the
// shell through a postMessage proxy (static-client.mjs proxyClient / serveProxy).
export function reportPage(html, { id, repo, branch, base = '../../', back = base, data = true, frame = false }) {
  const cfg = JSON.stringify({ id, repo, branch }).replace(/</g, '\\u003c');
  const load = data ? `await fetch('${base}data/${id}.json').then(r=>r.json()).catch(()=>null)` : 'null';
  const mod = frame
    ? `<script type="module">import{installPage,proxyClient}from'${base}lib/static-client.mjs';import{loadAssets}from'${base}lib/shell.mjs';const c=proxyClient(window.parent,window);window.__hubReady(installPage(Object.assign(${cfg},{data:null,client:c})));loadAssets(window,c,${JSON.stringify(id)});</script>`
    : `<script type="module">import{installPage}from'${base}lib/static-client.mjs';const data=${load};window.__hubReady(installPage(Object.assign(${cfg},{data})));</script>`;
  const bar = `<div id="hub-gh-bar"><a href="${back}">← Reports</a><span class="msg">Read-only.</span><button class="signin" type="button">Sign in with GitHub</button></div>`;
  return String(html)
    .replace(/(['"])\/vendor\//g, `$1${base}vendor/`)
    .replace(/<head>/i, `<head>${frame ? '<script>window.__hubServed=1</script>' : ''}${SHIM}<style>${BAR_CSS}</style>`)
    // the LAST </body>: the page's own scripts may hold that text (the HTML export builds a page as a string)
    .replace(/<\/body>(?![\s\S]*<\/body>)/i, () => `${bar}<script src="${base}lib/inline-ui.js"></script>${mod}</body>`);
}

// Tab list (folders in hub order, then loose tabs). href(id) gives each link; counts optional.
export function tabList(h, live, href, counts = {}) {
  const ids = new Set(live.map((r) => r.id));
  const li = (r) => `<li><a href="${esc(href(r.id))}">${r.icon ? esc(r.icon) + ' ' : ''}${esc(r.title)}${counts[r.id] ? `<span class="n">${counts[r.id]}</span>` : ''}</a></li>`;
  // nested folders: each folder with live tabs gets a heading with its path ("A / B"), tabs in the folder's order
  let body = '';
  const walk = (keys, trail, d) => {
    let tabs = '';
    const flush = () => { if (tabs) { body += `<ul>${tabs}</ul>`; tabs = ''; } };
    for (const k of keys) {
      if (k.startsWith('r:')) { const r = h.reports.find((x) => x.id === k.slice(2)); if (r && ids.has(r.id)) tabs += li(r); continue; }
      const f = h.folders.find((x) => x.id === k.slice(2));
      if (!f || f.archived || d > 6) continue;
      flush();
      const at = body.length, name = [...trail, `${f.icon ? esc(f.icon) + ' ' : ''}${esc(f.name)}`];
      body += `<h2>${name.join(' / ')}</h2>`;
      const mark = body.length;
      walk(childKeys(h, f.id), name, d + 1);
      if (body.length === mark) body = body.slice(0, at); // nothing live inside: no heading
    }
    flush();
  };
  walk(topKeys(h), [], 0);
  return body || '<p>No reports yet.</p>';
}
export const page = (title, body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="robots" content="noindex"><title>${esc(title)}</title><link rel="icon" href="favicon-32.png" sizes="32x32" type="image/png"><link rel="icon" href="favicon.svg" type="image/svg+xml"><link rel="apple-touch-icon" href="apple-touch-icon.png"><style>${PAGE_CSS}</style></head><body>${body}</body></html>`;

// Private-mode shell: nothing about the reports is in these two files.
export const shellIndex = () => page('Reports', `<main><h1>Reports</h1><div id="gate"><p>Sign in with GitHub to see your team's reports.</p>
<p>Use a <b>fine-grained token</b> scoped to only the reports repo <b id="repo"></b>, with <b>Contents: Read and write</b> (<a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">create one on GitHub</a>). The token is kept only in this browser; Sign out removes it.</p>
<p>Or scan the QR from "Sign in on phone" in the report hub on your computer.</p>
<div id="signinBox"><button id="signin" type="button">Sign in with GitHub</button></div></div><div id="list" hidden></div><p id="msg"></p><p id="phoneNote" hidden>This phone gets your GitHub access; use Sign out to remove it.</p><p><button id="signout" type="button" hidden>Sign out</button></p></main><script src="./lib/inline-ui.js"></script><script type="module">import{startShell}from'./lib/shell.mjs';startShell();</script>`);
export const shellReport = () => page('Report', `<main><p id="msg">Loading…</p></main><script type="module">import{openReport}from'./lib/shell.mjs';openReport();</script>`);
