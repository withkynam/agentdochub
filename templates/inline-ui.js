// Shared inline UI for the hub and the report page: no browser alert/confirm/prompt anywhere.
//   InlineUI.confirm(host, {text | title+detail, ok, danger, ms, mode, mark, focus}) -> Promise<boolean>
//     One card, the same everywhere: the question on top, full width (a short bold first line, the detail in a
//     smaller muted line), then ONE button row under it, right-aligned: [Cancel] [ok]. Both buttons are the same
//     height; ok is red when danger. The card sizes itself to its host with container queries (compact in a narrow
//     place like the hub sidebar, stacked buttons in a very narrow one) and never overflows.
//       text   - one string; it is split at the first "?" into the bold line and the detail. Or pass title + detail.
//       mode   - 'replace' (default): the host (a bar, a panel row, a button's box) shows the card instead of its content.
//                'under': the host stays as it is and gets an outline (red when danger); the card sits right under
//                it. Use this for a row in a list, so the reader sees WHICH row the question is about.
//       mark   - with mode 'under': the element that gets the outline (default: the host).
//       focus  - the element that gets focus back after Esc / Cancel (default: the host).
//     Esc, Cancel, a click elsewhere or ~6 s without an answer cancel. Everything comes back as it was.
//   InlineUI.choose(host, {text | title+detail, options:[{label, value, primary?}], ms, mode, mark}) -> Promise<value|null>
//   InlineUI.card({text | title+detail, ok, danger, options}) -> {el, ok, cancel, opts}: the same card with no
//     behaviour, for a page that keeps its own state (e.g. a bar that is redrawn while the question is open).
//   InlineUI.input(host, {value, placeholder, ok, label}) -> Promise<string|null>
//     The host turns into an input + [ok] [Cancel]. Enter saves, Esc cancels. Empty = cancel.
//   InlineUI.toast(text, {undo, ms, err}) -> shows one message at the bottom; with undo, an Undo button (~6 s).
// Plain script (no module) so it can be loaded by a <script src> or inlined.
(function (g) {
  if (g.InlineUI) return;
  var d = g.document;
  var RED = '#d92d20';
  var CSS = '.iui-line{display:block;box-sizing:border-box;width:100%;min-width:0;max-width:100%;margin:0;padding:10px 12px;border-radius:10px;border:1px solid transparent;background:var(--hover,rgba(127,127,127,.12));color:var(--fg,inherit);font-size:13px;font-weight:400;line-height:1.35;text-align:left;white-space:normal;cursor:default;container-type:inline-size;container-name:iui;-webkit-user-select:text;user-select:text}' +
    // a host that sizes itself to its content (an inline bar) would squeeze a size-contained card to nothing
    '.iui-line.iui-free{container-type:normal;width:max-content;max-width:min(360px,calc(100vw - 24px))}' +
    '.iui-line.iui-ask-danger{border-color:color-mix(in srgb,' + RED + ' 55%,transparent);background:color-mix(in srgb,' + RED + ' 9%,transparent)}' +
    '.iui-line.iui-under{margin:4px 0 6px}' +
    // a host that dims its own text (a muted note line) shows the question at full strength
    '.iui-host{opacity:1}' +
    '.iui-line .iui-t{display:block;min-width:0;overflow-wrap:anywhere}' +
    '.iui-line .iui-q{display:block;font-size:13px;font-weight:650;line-height:1.3}' +
    '.iui-line .iui-d{display:block;margin-top:2px;font-size:12px;font-weight:400;line-height:1.35;opacity:.72}' +
    '.iui-line .iui-acts{display:flex;justify-content:flex-end;align-items:center;flex-wrap:wrap;gap:8px;margin-top:10px;min-width:0}' +
    '.iui-line button{box-sizing:border-box;flex:0 1 auto;min-width:0;max-width:100%;height:32px;min-height:32px;margin:0;padding:0 14px;border-radius:8px;border:1px solid color-mix(in srgb,currentColor 30%,transparent);background:transparent;color:inherit;font:inherit;font-size:13px;font-weight:550;line-height:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;cursor:pointer}' +
    '.iui-line button:hover{background:color-mix(in srgb,currentColor 8%,transparent)}' +
    '.iui-line button:focus-visible{outline:2px solid var(--acc,#1f5fbf);outline-offset:2px}' +
    '.iui-line button.iui-ok{background:var(--fg,#111);border-color:var(--fg,#111);color:var(--bg,#fff)}' +
    // a destructive answer is red wherever the question appears (page bars style their own buttons by id)
    '.iui-line button.iui-danger{background:' + RED + '!important;border-color:' + RED + '!important;color:#fff!important}' +
    '.iui-line button.iui-danger:hover{filter:brightness(1.08)}' +
    '@media (pointer:coarse){.iui-line button{height:40px;min-height:40px}}' +
    // narrow host (the hub sidebar, a comment card): compact buttons
    '@container iui (max-width:300px){.iui-acts{gap:6px;margin-top:8px}.iui-acts button{height:28px;min-height:28px;padding:0 10px;font-size:12.5px}.iui-d{font-size:11.5px}}' +
    '@media (pointer:coarse){@container iui (max-width:300px){.iui-acts button{height:36px;min-height:36px}}}' +
    // very narrow host: the buttons share the row evenly, then stack
    '@container iui (max-width:200px){.iui-acts button{flex:1 1 40%}}' +
    '@container iui (max-width:140px){.iui-acts button{flex:1 1 100%}}' +
    // the row a question is about (mode "under")
    '.iui-target{outline:2px solid color-mix(in srgb,currentColor 45%,transparent);outline-offset:-2px}' +
    '.iui-target.iui-target-danger{outline-color:' + RED + ';background:color-mix(in srgb,' + RED + ' 10%,transparent)}' +
    // the input line: field + buttons in one row
    '.iui-line.iui-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:6px 8px;min-height:36px}' +
    '.iui-line.iui-row .iui-t{flex:0 0 auto}' +
    '.iui-line input{flex:1 1 140px;min-width:0;box-sizing:border-box;font:inherit;font-size:14px;height:32px;min-height:32px;padding:4px 8px;border-radius:8px;border:1px solid var(--line,rgba(127,127,127,.35));background:var(--bg,#fff);color:var(--fg,#111)}' +
    '@media (pointer:coarse){.iui-line input{height:40px;min-height:40px;font-size:16px}}' +
    '#iui-toast{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);max-width:min(560px,calc(100vw - 32px));box-sizing:border-box;display:flex;align-items:center;gap:12px;background:var(--fg,#111);color:var(--bg,#fff);padding:8px 14px;border-radius:8px;font-size:13px;opacity:0;transition:opacity .2s;pointer-events:none;z-index:90}' +
    '#iui-toast.on{opacity:1;pointer-events:auto}#iui-toast.err{background:#b42318;color:#fff}' +
    '#iui-toast button{font:inherit;font-weight:600;background:none;border:0;color:inherit;text-decoration:underline;cursor:pointer;min-height:32px;padding:0 4px}';
  function style() { if (d.getElementById('iui-css')) return; var s = d.createElement('style'); s.id = 'iui-css'; s.textContent = CSS; d.head.appendChild(s); }
  function btn(t, cls) { var b = d.createElement('button'); b.type = 'button'; b.textContent = t; if (cls) b.className = cls; return b; }
  function span(cls, t) { var s = d.createElement('span'); s.className = cls; s.textContent = t; return s; }
  // "Delete "X"? Its reports move up." -> ["Delete "X"?", "Its reports move up."]; "<why>. Use it anyway?" -> the
  // question first, the reason as the detail.
  function parts(o) {
    if (o.title) return [String(o.title), String(o.detail || '')];
    var s = String(o.text || 'Are you sure?').trim(), m = /^([\s\S]*?\?)\s+(\S[\s\S]*)$/.exec(s);
    if (m) return [m[1], m[2]];
    m = /^([\s\S]*[.!])\s+([^.!?]*\?)$/.exec(s);
    return m ? [m[2], m[1]] : [s, o.detail ? String(o.detail) : ''];
  }
  var seq = 0;
  // the card: question on top, one right-aligned button row under it ([Cancel] first, the answer(s) after)
  function card(o) {
    o = o || {}; style();
    var p = parts(o), n = ++seq, line = d.createElement('div');
    line.className = 'iui-line' + (o.danger ? ' iui-ask-danger' : ''); line.setAttribute('role', 'alertdialog');
    var t = d.createElement('div'); t.className = 'iui-t';
    var q = span('iui-q', p[0]); q.id = 'iui-q' + n; t.appendChild(q); line.setAttribute('aria-labelledby', q.id);
    // the space keeps textContent readable as one sentence ("Delete "X"? Its reports…")
    if (p[1]) { var dt = span('iui-d', p[1]); dt.id = 'iui-d' + n; t.appendChild(d.createTextNode(' ')); t.appendChild(dt); line.setAttribute('aria-describedby', dt.id); }
    var acts = d.createElement('div'); acts.className = 'iui-acts';
    var no = btn('Cancel', 'iui-cancel'), ok = null, opts = [];
    acts.appendChild(no);
    if (o.options) o.options.forEach(function (op) { var b = btn(op.label, 'iui-opt' + (op.primary ? ' iui-ok' : '')); b.dataset.value = String(op.value); acts.appendChild(b); opts.push(b); });
    else { ok = btn(o.ok || 'OK', 'iui-ok' + (o.danger ? ' iui-danger' : '')); acts.appendChild(ok); }
    line.appendChild(t); line.appendChild(acts);
    return { el: line, ok: ok, cancel: no, opts: opts };
  }
  var open = null; // only one inline question at a time
  var idle = []; // callbacks run once the open question closes (pages hold repaints meanwhile)
  // show the line in place of the host's content; returns restore(). The content stays IN the page (moved into a
  // hidden holder), so code that looks things up by id while the question is open (e.g. a counter in the same bar)
  // still finds them.
  function swap(host, line) {
    var cls = host.className, keep = d.createElement('div');
    keep.className = 'iui-keep'; keep.hidden = true; keep.style.display = 'none';
    while (host.firstChild) keep.appendChild(host.firstChild);
    host.appendChild(keep); host.appendChild(line); host.classList.add('iui-host');
    return function () {
      if (line.parentNode === host) host.removeChild(line);
      while (keep.firstChild) host.insertBefore(keep.firstChild, keep);
      if (keep.parentNode === host) host.removeChild(keep);
      host.className = cls;
    };
  }
  // show the line right under the host, which stays as it is and gets the outline; returns restore()
  function under(host, line, mark, danger) {
    var cl = ['iui-target'].concat(danger ? ['iui-target-danger'] : []).filter(function (c) { return !mark.classList.contains(c); });
    cl.forEach(function (c) { mark.classList.add(c); });
    line.classList.add('iui-under'); host.insertAdjacentElement('afterend', line);
    return function () { if (line.parentNode) line.parentNode.removeChild(line); cl.forEach(function (c) { mark.classList.remove(c); }); };
  }
  function ask(host, line, focusEl, read, ms, o) {
    o = o || {};
    return new Promise(function (resolve) {
      style();
      if (open) open(false);
      var from = d.activeElement; // the control that asked (a button in the host), when it had focus
      var restore = o.mode === 'under' && host.parentNode ? under(host, line, o.mark || host, !!o.danger) : swap(host, line);
      // a host that shrinks to its content leaves a size-contained card with no width: let the card size itself
      if (line.getBoundingClientRect && line.isConnected && line.getBoundingClientRect().width < 120) line.classList.add('iui-free');
      var timer = ms ? setTimeout(function () { done(false, 'time'); }, ms) : 0, over = false;
      function done(ok, why) {
        if (over) return; over = true; open = null; clearTimeout(timer);
        d.removeEventListener('keydown', key, true); d.removeEventListener('pointerdown', away, true);
        // focus goes back to the row the question was about: after Esc / Cancel, and when the question closes by
        // itself while focus is still in it. Never after a click elsewhere (the reader moved on).
        var back = !ok && why !== 'away' && (why !== 'time' || line.contains(d.activeElement));
        var v = ok ? read() : null; restore(); resolve(v);
        // 'under' (a list row): the row itself. 'replace': the button that asked, when it is back on the page.
        if (back) refocus(o.focus || (o.mode !== 'under' && from && from !== d.body && host.contains(from) && from.getClientRects().length ? from : host));
        var q = idle; idle = []; q.forEach(function (f) { try { f(); } catch (e) { setTimeout(function () { throw e; }); } });
      }
      function key(e) { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(false, 'esc'); } }
      function away(e) { if (!line.contains(e.target)) done(false, 'away'); }
      open = done; done.line = line;
      d.addEventListener('keydown', key, true);
      setTimeout(function () { if (!over) d.addEventListener('pointerdown', away, true); }, 0);
      line._done = done;
      if (focusEl) focusEl.focus({ preventScroll: true }); // never scroll the page under the reader
      if (o.mode === 'under' && line.scrollIntoView) line.scrollIntoView({ block: 'nearest', inline: 'nearest' }); // a row at the bottom edge: show its question
    });
  }
  function refocus(el) {
    if (!el || !el.isConnected || !el.focus) return;
    if (el.tabIndex < 0 && !el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1'); // a plain row: focusable by script only
    try { el.focus({ preventScroll: true }); } catch (e) {}
  }
  function quiet(line, more) { ['click', 'pointerdown', 'mousedown', 'contextmenu', 'dragstart'].concat(more || []).forEach(function (ev) { line.addEventListener(ev, function (e) { e.stopPropagation(); }); }); }
  function confirmInline(host, o) {
    o = o || {};
    var c = card({ text: o.text, title: o.title, detail: o.detail, ok: o.ok, danger: o.danger }), line = c.el;
    quiet(line);
    var p = ask(host, line, c.cancel, function () { return true; }, o.ms === 0 ? 0 : (o.ms || 6000), o);
    c.ok.onclick = function () { line._done(true); }; c.cancel.onclick = function () { line._done(false, 'cancel'); };
    return p.then(function (v) { return v === true; });
  }
  // choose(host, {text, options:[{label, value, primary?}], ms}) -> Promise<value|null>: a few answers + Cancel.
  // Esc, Cancel, a click elsewhere or the timeout give null (do nothing).
  function chooseInline(host, o) {
    o = o || {};
    var ops = o.options || [], c = card({ text: o.text || ' ', title: o.title, detail: o.detail, options: ops }), line = c.el, picked = null;
    c.opts.forEach(function (b, i) { b.onclick = function () { picked = ops[i].value; line._done(true); }; });
    c.cancel.onclick = function () { line._done(false, 'cancel'); };
    quiet(line);
    return ask(host, line, c.opts[0] || c.cancel, function () { return picked; }, o.ms === 0 ? 0 : (o.ms || 8000), o).then(function (v) { return v == null ? null : v; });
  }
  function inputInline(host, o) {
    o = o || {}; style();
    var line = d.createElement('div'); line.className = 'iui-line iui-row';
    if (o.label) line.appendChild(span('iui-t', o.label));
    var inp = d.createElement('input'); inp.value = o.value || ''; inp.placeholder = o.placeholder || ''; inp.setAttribute('aria-label', o.label || o.placeholder || 'Value');
    if (o.type) inp.type = o.type;
    var ok = btn(o.ok || 'Save', 'iui-ok'), no = btn('Cancel', 'iui-cancel');
    line.appendChild(inp); line.appendChild(ok); line.appendChild(no);
    quiet(line, ['keydown']);
    var p = ask(host, line, inp, function () { return inp.value.trim(); }, 0, { focus: o.focus });
    inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); line._done(true); } else if (e.key === 'Escape') { e.preventDefault(); line._done(false, 'esc'); } });
    ok.onclick = function () { line._done(true); }; no.onclick = function () { line._done(false, 'cancel'); };
    return p.then(function (v) { return v ? v : null; });
  }
  function toast(text, o) {
    o = o || {}; style();
    var x = d.getElementById('iui-toast');
    if (!x) { x = d.createElement('div'); x.id = 'iui-toast'; x.setAttribute('role', 'status'); x.setAttribute('aria-live', 'polite'); d.body.appendChild(x); void x.offsetWidth; /* motion: style the hidden state first, so the first toast slides in too */ }
    x.textContent = ''; var s = d.createElement('span'); s.textContent = text; x.appendChild(s);
    x.classList.toggle('err', !!o.err);
    if (o.undo) { var u = btn('Undo'); u.className = 'iui-undo'; u.onclick = function () { x.classList.remove('on'); clearTimeout(x._t); o.undo(); }; x.appendChild(u); }
    x.classList.add('on'); clearTimeout(x._t);
    x._t = setTimeout(function () { x.classList.remove('on'); }, o.ms || (o.undo ? 6000 : (o.err ? 5000 : 2200)));
  }
  // isOpen(root): a question is open (inside root, if given). whenIdle(fn): run fn after it closes (now if none).
  function isOpen(root) { var l = open && open.line; return !!(l && l.isConnected && (!root || root.contains(l))); }
  function whenIdle(fn) { if (open) idle.push(fn); else fn(); }
  g.InlineUI = { confirm: confirmInline, choose: chooseInline, input: inputInline, card: card, toast: toast, isOpen: isOpen, whenIdle: whenIdle };
})(typeof window !== 'undefined' ? window : globalThis);
