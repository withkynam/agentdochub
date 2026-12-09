// Static Pages client (browser; no server). Reads a team store straight from GitHub and writes ops back.
//  - Read: the default branch's *.log.jsonl for a report + any not-yet-folded browser op files
//    (reports/<id>/ops/*.json), replayed with the same pure cores the hub uses.
//  - Poll: GET git/ref/heads/<branch> with If-None-Match (304 = nothing new, does not count against the
//    rate limit). ~20 s; 3 s for a minute after your own write; paused while the tab is hidden.
//  - Write: ONE new file per op, reports/<id>/ops/<at>-<oid>.json = {kind, line:{at, oid, by, op}}, created
//    through the contents API (create-only, never a rewrite). The hub's next sync folds it into the log.
import { replayText, rid } from './oplog-core.mjs';
import { apply as applyComment, parseMentions } from './comments-core.mjs';
import { apply as applyHighlight } from './highlights-core.mjs';
import { applyChecklist } from './checklist-core.mjs';
import { sharedHubStep } from './hub-core.mjs';

export const KINDS = ['comments', 'highlights', 'checklist', 'decisions'];

// A failure in plain words: what happened + what to do. forget = the token itself is the problem (refused, or it
// cannot see the repo), so the page signs out; any other failure keeps you signed in.
export function explain(e, repo = 'the reports repo') {
  const m = String((e && e.message) || e || '');
  const st = Number((m.match(/\b([45]\d\d)\b/) || [])[1]) || 0;
  const name = String(repo).split('/')[1] || repo;
  if (/rejected|\b401\b/.test(m)) return { forget: true, text: 'GitHub did not accept this token (it may be expired or mistyped). Make a new fine-grained token and sign in again.' };
  if (st === 403 && /write/.test(m)) return { forget: false, text: `This token can read ${repo} but not write to it. Edit the token on GitHub: Permissions → Contents: Read and write.` };
  if (st === 403 || st === 404 && /ref|user/.test(m)) return { forget: true, text: `This token can't see ${repo}. Make a fine-grained token with Repository access → Only select repositories → ${name}, and Contents: Read and write.` };
  if (st === 429) return { forget: false, text: 'GitHub says too many requests right now. Wait a minute, then reload.' };
  if (st >= 500) return { forget: false, text: 'GitHub is having trouble right now. Reload in a minute; nothing was lost.' };
  if (/no report|\b404\b/.test(m)) return { forget: false, text: 'This report is not in the repo any more (deleted, or not synced yet). Go back to the list.' };
  if (/Sign in with GitHub/.test(m)) return { forget: false, text: m };
  return { forget: false, text: "Can't reach GitHub. Check your connection, then reload. You are still signed in." };
}
const EMPTY = { comments: () => ({ threads: [] }), highlights: () => ({ highlights: [] }), checklist: () => ({ lists: {}, decisions: {} }), decisions: () => ({ lists: {}, decisions: {} }) };
function step(kind) {
  if (kind === 'comments') return (doc, e) => {
    let op = e.op;
    if (op.op === 'purge') { doc.threads = doc.threads.filter((t) => t.status !== 'deleted'); return doc; }
    if (!op.mid && Array.isArray(e.created)) op = op.op === 'add' ? { ...op, tid: e.created[0], mid: e.created[1] } : { ...op, mid: e.created[0] };
    return applyComment(doc, op, { at: e.at, by: e.by });
  };
  if (kind === 'highlights') return (doc, e) => { const op = e.op.op === 'add' && !e.op.hid && e.id ? { ...e.op, hid: e.id } : e.op; applyHighlight(doc, op, { at: e.at, by: e.by, threadId: e.threadId }); return doc; };
  return (doc, e) => applyChecklist(doc, e.op, { at: e.at, by: e.by });
}
export const replayKind = (kind, text) => replayText(text, EMPTY[kind], step(kind)).doc;

const b64 = (s) => { const u = new TextEncoder().encode(s); let bin = ''; for (const c of u) bin += String.fromCharCode(c); return btoa(bin); };

export function createClient({ repo, branch = 'main', token = '', fetch: f = globalThis.fetch.bind(globalThis), api = 'https://api.github.com', now = () => Date.now() } = {}) {
  const st = { sha: null, etag: null, login: null, lastWrite: 0, lines: {}, docs: {} };
  const headers = (extra = {}) => ({ accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', ...(token ? { authorization: `Bearer ${token}` } : {}), ...extra });
  const url = (p) => `${api}/repos/${repo}/${p}`;

  async function whoami() {
    if (st.login || !token) return st.login;
    const r = await f(`${api}/user`, { headers: headers() });
    if (!r.ok) throw new Error(r.status === 401 ? 'GitHub sign-in failed (token rejected)' : `GitHub /user ${r.status}`);
    st.login = (await r.json()).login;
    return st.login;
  }
  // Has the branch moved? One cheap conditional request.
  async function head() {
    const r = await f(url(`git/ref/heads/${branch}`), { headers: headers(st.etag ? { 'if-none-match': st.etag } : {}) });
    if (r.status === 304) return false;
    if (!r.ok) throw new Error(`GitHub ref ${r.status}`);
    st.etag = r.headers.get('etag');
    const sha = (await r.json()).object.sha;
    const moved = sha !== st.sha;
    st.sha = sha;
    return moved;
  }
  async function raw(p) {
    const r = await f(url(`contents/${p}?ref=${st.sha}`), { headers: headers({ accept: 'application/vnd.github.raw+json' }) });
    if (r.status === 404) return '';
    if (!r.ok) throw new Error(`GitHub contents ${r.status}`);
    return r.text();
  }
  async function list(p) {
    const r = await f(url(`contents/${p}?ref=${st.sha}`), { headers: headers() });
    if (r.status === 404) return [];
    if (!r.ok) throw new Error(`GitHub contents ${r.status}`);
    const a = await r.json();
    return Array.isArray(a) ? a.filter((x) => x.type === 'file' && x.name.endsWith('.json')) : [];
  }
  // Load every kind for one report at the current branch head (logs + unfolded browser ops + local writes).
  async function load(id) {
    if (!st.sha) await head();
    const pend = {};
    for (const o of await list(`reports/${id}/ops`)) {
      try { const j = JSON.parse(await raw(o.path)); (pend[j.kind] ||= []).push(JSON.stringify(j.line)); } catch {}
    }
    for (const k of KINDS) {
      const text = (await raw(`reports/${id}/${k}.log.jsonl`)) + '\n' + (pend[k] || []).join('\n') + '\n' + ((st.lines[id] || {})[k] || []).join('\n');
      (st.docs[id] ||= {})[k] = replayKind(k, text);
    }
    return st.docs[id];
  }
  async function put(id, kind, line) {
    const name = `${line.at.replace(/[:.]/g, '-')}-${line.oid}.json`;
    const r = await f(url(`contents/reports/${id}/ops/${name}`), {
      method: 'PUT',
      headers: headers({ 'content-type': 'application/json' }),
      body: JSON.stringify({ message: `hub: ${kind} ${line.op.op} from ${st.login} (web)`, content: b64(JSON.stringify({ kind, line }) + '\n'), branch }),
    });
    if (!r.ok) throw new Error(r.status === 401 || r.status === 403 ? 'GitHub refused the write (token needs Contents: read and write on this repo)' : `GitHub write ${r.status}`);
    ((st.lines[id] ||= {})[kind] ||= []).push(JSON.stringify(line));
  }
  // Append one op (same shapes the hub page sends). Returns the new doc for that kind (what the hub route returns).
  let lastHid = null;
  async function append(id, kind, op) {
    if (!token) throw new Error('Sign in with GitHub to comment');
    if (!KINDS.includes(kind) || !op || typeof op.op !== 'string' || 'threads' in op || 'highlights' in op) throw new Error('send one op, not a file');
    const login = await whoami();
    const by = { name: login, email: `${login}@users.noreply.github.com`, gh: login };
    const line = (o, extra = {}) => ({ at: new Date(now()).toISOString(), oid: rid(6), by, op: o, ...extra });
    const docs = st.docs[id] || (await load(id));
    if (kind === 'highlights' && op.op === 'note') {
      const h = docs.highlights.highlights.find((x) => x.id === op.id && !x.deleted);
      if (!h) throw new Error(`no highlight ${op.id}`);
      const linked = h.threadId && docs.comments.threads.find((t) => t.id === h.threadId && t.status !== 'deleted');
      const men = parseMentions(op.text), mm = men.length ? { mentioned: men } : {};
      const c = linked ? { op: 'reply', threadId: h.threadId, text: op.text, author: 'you', mid: rid(), ...mm } : { op: 'add', anchor: h.anchor, text: op.text, author: 'you', tid: rid(), mid: rid(), ...mm };
      applyComment(structuredClone(docs.comments), c, {}); // validate before writing
      await put(id, 'comments', line(c));
      await put(id, 'highlights', line({ op: 'note', id: h.id }, { threadId: c.tid || h.threadId }));
    } else {
      let o = op;
      if (kind === 'comments' && (op.op === 'add' || op.op === 'reply')) { const { mentioned: _d, ...rest } = op; const men = parseMentions(op.text); o = { ...rest, author: 'you', mid: rid(), ...(op.op === 'add' ? { tid: rid() } : {}), ...(men.length ? { mentioned: men } : {}) }; }
      if (kind === 'highlights' && op.op === 'add') { o = { ...op, hid: rid() }; lastHid = o.hid; }
      const l = line(o);
      const test = structuredClone(docs[kind]);
      step(kind)(test, l); // throws on a bad op -> nothing is written
      await put(id, kind, l);
    }
    st.lastWrite = now();
    await load(id);
    return kind === 'highlights' ? { ...st.docs[id].highlights, id: op.op === 'add' ? lastHid : op.id } : st.docs[id][kind];
  }
  // Private shell: the shared hub (tabs, folders, order) and a report's committed report.html, from the repo.
  async function hub() {
    if (!st.sha) await head();
    return replayText(await raw('hub.log.jsonl'), () => ({ folders: [], reports: [], top: [] }), sharedHubStep).doc;
  }
  async function reportHtml(id) {
    if (!st.sha) await head();
    const t = await raw(`reports/${id}/report.html`);
    if (!t) throw new Error(`no report ${id}`);
    return t;
  }
  // One report asset (reports/<id>/assets/...) as a Blob, through the contents API with the token (private repos).
  async function asset(id, rel) {
    if (!/^assets\/[^?#]+$/.test(rel) || rel.includes('..')) throw new Error(`bad asset path ${rel}`);
    if (!st.sha) await head();
    const r = await f(url(`contents/reports/${encodeURIComponent(id)}/${rel.split('/').map(encodeURIComponent).join('/')}?ref=${st.sha}`), { headers: headers({ accept: 'application/vnd.github.raw+json' }) });
    if (!r.ok) throw new Error(`GitHub asset ${r.status}`);
    return r.blob();
  }
  // Mentions of `login` across reports (newest first): [{report, thread, message, text, at, who}]
  async function mentions(ids, login) {
    const me = String(login || '').toLowerCase(), out = [];
    for (const id of ids) {
      const docs = await load(id);
      for (const t of docs.comments.threads) {
        if (t.status === 'deleted') continue;
        for (const m of t.messages) {
          if (m.deleted || !m.mentioned || !m.mentioned.includes(me) || (m.by && String(m.by.gh || '').toLowerCase() === me)) continue;
          out.push({ report: id, thread: t.id, message: m.id, text: m.text, at: m.at, who: (m.by && m.by.name) || 'someone' });
        }
      }
    }
    return out.sort((a, b) => String(b.at).localeCompare(String(a.at)));
  }
  const interval = () => (now() - st.lastWrite < 60000 ? 3000 : 20000);
  // One poll tick: returns the reloaded docs when the branch moved, else null.
  async function poll(id) { return (await head()) ? load(id) : null; }
  return { st, head, load, append, poll, whoami, interval, hub, reportHtml, asset, mentions };
}

// Private shell: the report runs in a sandboxed iframe (opaque origin: no localStorage, no token). Its data calls
// go to the shell by postMessage; the shell holds the token and answers ONLY these ops, ONLY for that report id.
const PROXY_OPS = ['load', 'whoami', 'append', 'poll', 'asset', 'signout'];
export function proxyClient(parent, win = globalThis) {
  let n = 0, interval = 20000;
  const wait = new Map(), st = { docs: {} };
  win.addEventListener('message', (e) => {
    const m = e.data;
    if (e.source !== parent || !m || m.__hubProxy !== 1 || !wait.has(m.rid)) return;
    const { ok, no } = wait.get(m.rid); wait.delete(m.rid);
    if (m.docs) st.docs[m.id] = m.docs;
    if (m.interval) interval = m.interval;
    if (m.error) no(Object.assign(new Error(m.error), { status: m.status })); else ok(m.value);
  });
  const call = (op, args) => new Promise((ok, no) => { const rid = ++n; wait.set(rid, { ok, no }); parent.postMessage({ __hubProxy: 1, rid, op, args }, '*'); });
  return { st, proxied: true, load: (id) => call('load', [id]), whoami: () => call('whoami', []), append: (id, k, op) => call('append', [id, k, op]),
    poll: (id) => call('poll', [id]), asset: (id, rel) => call('asset', [id, rel]), signOut: () => call('signout', []), interval: () => interval };
}
// The shell side: answer the frame's calls with the real (token-holding) client. Returns a stop function.
// onSignOut: the frame's Sign out button (the shell forgets the token; the frame never had it).
export function serveProxy(win, frame, client, id, { onSignOut = () => {} } = {}) {
  const on = async (e) => {
    const m = e.data;
    if (!frame.contentWindow || e.source !== frame.contentWindow || !m || m.__hubProxy !== 1 || !PROXY_OPS.includes(m.op)) return;
    const args = Array.isArray(m.args) ? m.args : [];
    const reply = (o) => e.source.postMessage({ __hubProxy: 1, rid: m.rid, id, interval: client.interval(), ...o }, '*');
    if (m.op === 'signout') { reply({ value: true }); return onSignOut(); }
    if (m.op !== 'whoami' && args[0] !== id) return reply({ error: 'This page can only reach its own report.' });
    try {
      const value = m.op === 'load' ? await client.load(id) : m.op === 'whoami' ? await client.whoami() : m.op === 'poll' ? await client.poll(id)
        : m.op === 'append' ? await client.append(id, args[1], args[2]) : await client.asset(id, args[1]);
      reply({ value, docs: client.st.docs[id] || null });
    } catch (err) { reply({ error: String(err && err.message || err), status: err && err.status }); }
  };
  win.addEventListener('message', on);
  return () => win.removeEventListener('message', on);
}

// Browser glue: patch fetch('comments'|'highlights'|'checklist'|'decisions') of a built report page.
// client = a proxyClient (private shell frame): signed in through the shell, never sees a token.
export function installPage({ id, repo, branch, win = globalThis, data, fetch, client: given }) {
  const F = fetch ? { fetch } : {};
  const ls = { get: (k) => { try { return win.localStorage.getItem(k) || ''; } catch { return ''; } }, set: (k, v) => { try { if (v) win.localStorage.setItem(k, v); else win.localStorage.removeItem(k); } catch {} } };
  let token = given ? 'shell' : ls.get('hub.gh.token');
  let client = given || createClient({ repo, branch, token, ...F });
  let docs = data || null, live = false;
  const bar = win.document.getElementById('hub-gh-bar');
  const say = (t, err) => { if (bar) { bar.querySelector('.msg').textContent = t; bar.classList.toggle('err', !!err); } };
  const signedOut = () => say('Read-only. Sign in with GitHub to comment.');
  async function refresh() {
    if (!token) return;
    try { docs = await client.load(id); live = true; say(`Signed in as ${await client.whoami()} · live`); } catch (e) { say(explain(e, repo).text, true); }
  }
  async function handle(kind, opts = {}) {
    const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'content-type': 'application/json' } });
    // "me" for the report page: the signed-in GitHub login (its web comments carry by.gh = login). Signed out: an
    // identity that matches nobody, so every comment shows its author instead of "You".
    if (kind === 'me') {
      let login = null;
      try { login = token ? await client.whoami() : null; } catch {}
      return json(login ? { login, name: login, email: `${login}@users.noreply.github.com`, gh: login } : { login: null, name: '', email: '(signed out)' });
    }
    if ((!opts.method || opts.method === 'GET') && kind === 'comments' && docs && docs.comments) return json(withWhoWeb(docs.comments));
    if (!opts.method || opts.method === 'GET') return json((docs && docs[kind]) || (kind === 'comments' ? { threads: [] } : kind === 'highlights' ? { highlights: [] } : { lists: {}, decisions: {} }));
    // double click / double submit: the same op again within 3 s reuses the first request (one op file, not two)
    const key = `${kind}:${opts.body}`;
    if (lastPost && lastPost.key === key && Date.now() - lastPost.at < 3000) return lastPost.res.then((r) => r.clone());
    const res = post(kind, opts);
    lastPost = { key, at: Date.now(), res };
    return res.then((r) => r.clone());
  }
  let lastPost = null;
  // who-did-what on the web: the author's name, and the GitHub avatar when the comment came from a GitHub login
  // (web ops, noreply emails); a copy, the doc itself is unchanged
  function withWhoWeb(doc) {
    const ghOf = (by) => by.gh || ((String(by.email || '').match(/^(?:\d+\+)?([a-z0-9-]+)@users\.noreply\.github\.com$/i) || [])[1]) || null;
    return { ...doc, threads: (doc.threads || []).map((t) => ({ ...t, messages: (t.messages || []).map((m) => {
      if (m.who || !m.by) return m;
      const gh = ghOf(m.by);
      return { ...m, who: { login: gh, name: m.by.name || gh, avatar: gh ? `https://avatars.githubusercontent.com/${encodeURIComponent(gh)}?s=64` : null } };
    }) })) };
  }
  async function post(kind, opts) {
    const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'content-type': 'application/json' } });
    try {
      const d = await client.append(id, kind, JSON.parse(opts.body));
      docs = client.st.docs[id];
      say('Saved — on GitHub now; the hub folds it in on its next sync.');
      return json(d);
    } catch (e) { const x = explain(e, repo); say(x.text, true); return json({ error: x.text }, token ? 400 : 401); }
  }
  async function tick() {
    if (token && !win.document.hidden) { try { const d = await client.poll(id); if (d) docs = d; } catch (e) { say(explain(e, repo).text, true); } }
    win.setTimeout(tick, client.interval());
  }
  if (bar && given) {
    // private shell frame: signed in through the shell. Sign out asks inline, then the shell forgets the token and
    // goes back to its sign-in screen (the frame never holds the token, so there is no Undo here)
    const btn = bar.querySelector('.signin');
    btn.textContent = 'Sign out';
    btn.addEventListener('click', async () => {
      const UI = win.InlineUI;
      if (UI && !(await UI.confirm(bar, { text: 'Sign out? This browser forgets your GitHub token.', ok: 'Sign out', danger: true }))) return;
      client.signOut();
    });
  }
  if (bar && !given) {
    // no browser dialogs: inline token field / inline sign-out confirm on the bar, Undo toast after sign out
    const UI = win.InlineUI;
    const signIn = async (t) => {
      token = t; ls.set('hub.gh.token', token); client = createClient({ repo, branch, token, ...F });
      bar.querySelector('.signin').textContent = 'Sign out';
      await refresh();
    };
    bar.querySelector('.signin').addEventListener('click', async () => {
      if (!UI) return;
      if (token) {
        if (!(await UI.confirm(bar, { text: 'Sign out? This browser forgets your GitHub token.', ok: 'Sign out', danger: true }))) return;
        const old = token;
        token = ''; ls.set('hub.gh.token', ''); client = createClient({ repo, branch, ...F }); docs = data; bar.querySelector('.signin').textContent = 'Sign in with GitHub'; signedOut();
        UI.toast('Signed out', { undo: () => signIn(old) });
        return;
      }
      const t = await UI.input(bar, { type: 'password', placeholder: 'github_pat_… (this repo only, Contents: read and write)', label: 'Token', ok: 'Sign in' });
      if (t) await signIn(t);
    });
    if (token) bar.querySelector('.signin').textContent = 'Sign out';
  }
  win.document.addEventListener('visibilitychange', () => { if (!win.document.hidden && token) client.poll(id).then((d) => { if (d) docs = d; }).catch(() => {}); });
  // signed in: say so while the live version loads (the page's own "Read-only." would be wrong for a second or two)
  if (token) { say('Loading the live version…'); refresh(); } else signedOut();
  win.setTimeout(tick, 20000);
  return { handle, refresh, get docs() { return docs; }, get live() { return live; } };
}
