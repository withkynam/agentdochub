// Shared inline UI for the hub and the report page: no browser alert/confirm/prompt anywhere.
//   InlineUI.confirm(host, {text, ok, danger, ms}) -> Promise<boolean>
//     The host (a row, card or button) turns into one short line: "<text> [ok] [Cancel]". The ok button is red when
//     danger. Esc, Cancel, a click elsewhere or ~6 s without an answer cancel. The host comes back as it was.
//   InlineUI.input(host, {value, placeholder, ok, label}) -> Promise<string|null>
//     The host turns into an input + [ok] [Cancel]. Enter saves, Esc cancels. Empty = cancel.
//   InlineUI.toast(text, {undo, ms, err}) -> shows one message at the bottom; with undo, an Undo button (~6 s).
// Plain script (no module) so it can be loaded by a <script src> or inlined.
(function (g) {
  if (g.InlineUI) return;
  var d = g.document;
  var CSS = '.iui-line{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:6px 8px;border-radius:8px;background:var(--hover,rgba(127,127,127,.12));font-size:13px;line-height:1.3;min-height:36px;box-sizing:border-box;width:100%}' +
    '.iui-line .iui-t{flex:1 1 140px;min-width:0;overflow-wrap:anywhere}' +
    '.iui-line button{font:inherit;font-size:13px;min-height:32px;padding:4px 12px;border-radius:7px;border:1px solid var(--line,rgba(127,127,127,.35));background:var(--bg,#fff);color:var(--fg,#111);cursor:pointer}' +
    '.iui-line button.iui-danger{background:#d92d20;border-color:#d92d20;color:#fff}' +
    '.iui-line input{flex:1 1 140px;min-width:0;font:inherit;font-size:14px;min-height:32px;padding:4px 8px;border-radius:7px;border:1px solid var(--line,rgba(127,127,127,.35));background:var(--bg,#fff);color:var(--fg,#111)}' +
    '#iui-toast{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);max-width:min(560px,calc(100vw - 32px));box-sizing:border-box;display:flex;align-items:center;gap:12px;background:var(--fg,#111);color:var(--bg,#fff);padding:8px 14px;border-radius:8px;font-size:13px;opacity:0;transition:opacity .2s;pointer-events:none;z-index:90}' +
    '#iui-toast.on{opacity:1;pointer-events:auto}#iui-toast.err{background:#b42318;color:#fff}' +
    '#iui-toast button{font:inherit;font-weight:600;background:none;border:0;color:inherit;text-decoration:underline;cursor:pointer;min-height:32px;padding:0 4px}';
  function style() { if (d.getElementById('iui-css')) return; var s = d.createElement('style'); s.id = 'iui-css'; s.textContent = CSS; d.head.appendChild(s); }
  function btn(t, cls) { var b = d.createElement('button'); b.type = 'button'; b.textContent = t; if (cls) b.className = cls; return b; }
  var open = null; // only one inline question at a time
  var idle = []; // callbacks run once the open question closes (pages hold repaints meanwhile)
  // swap the host's content for a line; returns restore()
  function swap(host, line) {
    style();
    if (open) open(false);
    var kids = [], cls = host.className;
    while (host.firstChild) kids.push(host.removeChild(host.firstChild));
    host.appendChild(line); host.classList.add('iui-host');
    return function () { if (line.parentNode === host) host.removeChild(line); kids.forEach(function (k) { host.appendChild(k); }); host.className = cls; };
  }
  function ask(host, line, focusEl, read, ms) {
    return new Promise(function (resolve) {
      var restore = swap(host, line), timer = ms ? setTimeout(function () { done(false); }, ms) : 0, over = false;
      function done(ok) {
        if (over) return; over = true; open = null; clearTimeout(timer);
        d.removeEventListener('keydown', key, true); d.removeEventListener('pointerdown', away, true);
        var v = ok ? read() : null; restore(); resolve(v);
        var q = idle; idle = []; q.forEach(function (f) { try { f(); } catch (e) { setTimeout(function () { throw e; }); } });
      }
      function key(e) { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(false); } }
      function away(e) { if (!line.contains(e.target)) done(false); }
      open = done;
      d.addEventListener('keydown', key, true);
      setTimeout(function () { if (!over) d.addEventListener('pointerdown', away, true); }, 0);
      line._done = done;
      if (focusEl) focusEl.focus();
    });
  }
  function confirmInline(host, o) {
    o = o || {};
    var line = d.createElement('div'); line.className = 'iui-line'; line.setAttribute('role', 'alertdialog');
    var t = d.createElement('span'); t.className = 'iui-t'; t.textContent = o.text || 'Are you sure?'; line.appendChild(t);
    var ok = btn(o.ok || 'OK', 'iui-ok' + (o.danger ? ' iui-danger' : '')), no = btn('Cancel', 'iui-cancel');
    line.appendChild(ok); line.appendChild(no);
    ['click', 'pointerdown', 'mousedown', 'contextmenu', 'dragstart'].forEach(function (ev) { line.addEventListener(ev, function (e) { e.stopPropagation(); }); });
    var p = ask(host, line, no, function () { return true; }, o.ms === 0 ? 0 : (o.ms || 6000));
    ok.onclick = function () { line._done(true); }; no.onclick = function () { line._done(false); };
    return p.then(function (v) { return v === true; });
  }
  function inputInline(host, o) {
    o = o || {};
    var line = d.createElement('div'); line.className = 'iui-line';
    if (o.label) { var t = d.createElement('span'); t.className = 'iui-t'; t.style.flex = '0 0 auto'; t.textContent = o.label; line.appendChild(t); }
    var inp = d.createElement('input'); inp.value = o.value || ''; inp.placeholder = o.placeholder || ''; inp.setAttribute('aria-label', o.label || o.placeholder || 'Value');
    if (o.type) inp.type = o.type;
    var ok = btn(o.ok || 'Save', 'iui-ok'), no = btn('Cancel', 'iui-cancel');
    line.appendChild(inp); line.appendChild(ok); line.appendChild(no);
    ['click', 'pointerdown', 'mousedown', 'contextmenu', 'dragstart', 'keydown'].forEach(function (ev) { line.addEventListener(ev, function (e) { e.stopPropagation(); }); });
    var p = ask(host, line, inp, function () { return inp.value.trim(); }, 0);
    inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); line._done(true); } else if (e.key === 'Escape') { e.preventDefault(); line._done(false); } });
    ok.onclick = function () { line._done(true); }; no.onclick = function () { line._done(false); };
    return p.then(function (v) { return v ? v : null; });
  }
  function toast(text, o) {
    o = o || {}; style();
    var x = d.getElementById('iui-toast');
    if (!x) { x = d.createElement('div'); x.id = 'iui-toast'; x.setAttribute('role', 'status'); x.setAttribute('aria-live', 'polite'); d.body.appendChild(x); }
    x.textContent = ''; var s = d.createElement('span'); s.textContent = text; x.appendChild(s);
    x.classList.toggle('err', !!o.err);
    if (o.undo) { var u = btn('Undo'); u.className = 'iui-undo'; u.onclick = function () { x.classList.remove('on'); clearTimeout(x._t); o.undo(); }; x.appendChild(u); }
    x.classList.add('on'); clearTimeout(x._t);
    x._t = setTimeout(function () { x.classList.remove('on'); }, o.ms || (o.undo ? 6000 : (o.err ? 5000 : 2200)));
  }
  // isOpen(root): a question is open (inside root, if given). whenIdle(fn): run fn after it closes (now if none).
  function isOpen(root) { var l = d.querySelector('.iui-line'); return !!(open && l && (!root || root.contains(l))); }
  function whenIdle(fn) { if (open) idle.push(fn); else fn(); }
  g.InlineUI = { confirm: confirmInline, input: inputInline, toast: toast, isOpen: isOpen, whenIdle: whenIdle };
})(typeof window !== 'undefined' ? window : globalThis);
