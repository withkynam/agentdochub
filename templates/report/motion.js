// Shared motion helpers for the hub and the report page (tokens and CSS rules: report/motion.css).
// Plain script (no module): the report page inlines it, the hub loads it at ui/motion.js.
//   Motion.off()                       true when the reader asked for reduced motion: every helper then only does the change
//   Motion.anim(el, frames, opts)      one Web Animation, named 'm:<name>' (tests read the names)
//   Motion.flip(els, change, opts)     the elements slide from where they were to where the change put them
//   Motion.list(root, sel, key, change, opts)   the same for a list that is rebuilt: by key; new ones slide in, gone ones slide out
//   Motion.out(els, transform, then)   slide and fade elements out, then call back
//   Motion.collapse(opts)              height open / close with transforms only (a moving clip + a counter-move)
//   Motion.details(el)                 open / close a <details> with the content below sliding
//   Motion.xfade(inEl, outEl)          cross-fade two stacked views
//   Motion.enter(el, transform)        one element fades and slides in
//   Motion.zoomIn / Motion.zoomSnap    the image viewer opens from the clicked picture, and goes back to it
// Every animation moves transform and opacity only. Easings and durations are the CSS tokens.
(function (g) {
  if (g.Motion) return;
  var d = g.document, mq = g.matchMedia ? g.matchMedia('(prefers-reduced-motion:reduce)') : null;
  function off() { return !!(mq && mq.matches) || !d.documentElement.animate || d.documentElement.getAttribute('data-motion') === 'off'; }
  var cache = {};
  function tok(n, fb) { if (cache[n]) return cache[n]; var v = ''; try { v = g.getComputedStyle(d.documentElement).getPropertyValue(n).trim(); } catch (e) {} if (v) cache[n] = v; return v || fb; }
  function ms(n, fb) { var m = /^([\d.]+)(ms|s)$/.exec(tok(n, '')); return m ? (m[2] === 's' ? +m[1] * 1000 : +m[1]) : fb; }
  var SPRING = function () { return tok('--spring', 'cubic-bezier(.2,.8,.2,1)'); }, POP = function () { return tok('--spring-pop', 'cubic-bezier(.34,1.56,.64,1)'); };
  var OUT = function () { return tok('--ease-out-expo', 'cubic-bezier(.22,1,.36,1)'); }, EXIT = function () { return tok('--ease-exit', 'cubic-bezier(.4,0,1,1)'); };
  var FAST = function () { return ms('--duration-fast', 140); }, BASE = function () { return ms('--duration-base', 200); }, SLOW = function () { return ms('--duration-slow', 320); };
  function qa(r, s) { return Array.prototype.slice.call(r.querySelectorAll(s)); }
  function rc(e) { return e.getBoundingClientRect(); }
  function vis(r) { return !!(r && (r.width || r.height)); }
  function far(r) { return r.bottom < -300 || r.top > g.innerHeight + 300; }
  function T(x, y) { return 'translate(' + x + 'px,' + y + 'px)'; }
  function anim(el, frames, o) {
    if (off() || !el || !el.animate) return null; o = o || {};
    var opt = { duration: o.dur || BASE(), easing: o.ease || SPRING(), delay: o.delay || 0, fill: o.fill || (o.delay ? 'backwards' : 'none') }, a;
    if (o.composite) opt.composite = o.composite;
    // an easing or composite mode this browser does not know: an additive animation is skipped (it would replace the
    // transform under it), any other one runs with a plain ease-out
    try { a = el.animate(frames, opt); } catch (e) { if (o.composite) return null; opt.easing = 'ease-out'; try { a = el.animate(frames, opt); } catch (e2) { return null; } }
    a.id = 'm:' + (o.name || 'x'); return a;
  }
  // stop our own animations on an element (never someone else's)
  function cancel(el) { if (!el || !el.getAnimations) return; el.getAnimations().forEach(function (a) { if (a.id && a.id.indexOf('m:') === 0) a.cancel(); }); }
  function flip(els, change, o) {
    o = o || {}; if (off()) { change(); return []; }
    var first = els.map(rc); els.forEach(cancel); change(); var out = [];
    els.forEach(function (e, i) {
      if (!e.isConnected) return; var f = first[i], l = rc(e); if (!vis(f) || !vis(l) || (far(f) && far(l))) return;
      var dx = f.left - l.left, dy = f.top - l.top; if (Math.abs(dx) < .5 && Math.abs(dy) < .5) return;
      out.push(anim(e, [{ transform: T(dx, dy) }, { transform: 'none' }], { name: o.name || 'flip', dur: o.dur, ease: o.ease }));
    });
    return out;
  }
  // a gone element's last picture: put back (without its ids) inside `host`, slid and faded out, then removed
  function ghost(b, o) {
    var h = o.host, e = b.el, r = b.r; if (!h || !vis(r) || far(r) || g.getComputedStyle(h).position === 'static') return;
    var hr = rc(h);
    [e].concat(qa(e, '*')).forEach(function (x) { Array.prototype.slice.call(x.attributes).forEach(function (a) { if (/^(id|data-.*|for|name)$/.test(a.name)) x.removeAttribute(a.name); }); });
    e.classList.add('m-ghost'); e.setAttribute('aria-hidden', 'true'); e.inert = true;
    var s = e.style; s.setProperty('position', 'absolute', 'important'); s.setProperty('margin', '0', 'important'); s.boxSizing = 'border-box';
    s.setProperty('left', (r.left - hr.left - h.clientLeft + h.scrollLeft) + 'px', 'important'); s.setProperty('top', (r.top - hr.top - h.clientTop + h.scrollTop) + 'px', 'important');
    s.setProperty('right', 'auto', 'important'); s.width = r.width + 'px'; s.height = r.height + 'px';
    h.appendChild(e);
    var rm = function () { if (e.parentNode) e.parentNode.removeChild(e); };
    var a = anim(e, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: o.exit }], { name: 'exit', dur: FAST(), ease: EXIT(), fill: 'forwards' });
    if (a) { a.onfinish = rm; a.oncancel = rm; } g.setTimeout(rm, FAST() + 250);
  }
  function list(root, sel, key, change, o) {
    o = o || {}; if (off() || !root) { change(); return; }
    var before = {}, had = 0;
    qa(root, sel).forEach(function (e) { var k = key(e); if (k == null || k === '') return; before[k] = { el: e, r: rc(e) }; had++; cancel(e); });
    change();
    var after = {}, n = 0;
    qa(root, sel).forEach(function (e) {
      var k = key(e); if (k == null || k === '') return; after[k] = 1; var b = before[k], l = rc(e); if (!vis(l)) return;
      if (b && vis(b.r)) {
        if (far(b.r) && far(l)) return; var dx = b.r.left - l.left, dy = b.r.top - l.top; if (Math.abs(dx) < .5 && Math.abs(dy) < .5) return;
        anim(e, [{ transform: T(dx, dy) }, { transform: 'none' }], { name: 'flip' });
      } else if (o.enter && had && !far(l)) {
        anim(e, [{ opacity: 0, transform: o.enter }, { opacity: 1, transform: 'none' }], { name: 'enter', ease: OUT(), dur: BASE(), delay: Math.min(n++, 6) * 24 });
      }
    });
    if (o.exit && o.host) Object.keys(before).forEach(function (k) { if (!after[k] && !before[k].el.isConnected) ghost(before[k], o); });
  }
  function out(els, transform, then) {
    if (off() || !els.length) { then(); return; }
    var done = 0, end = function () { if (done) return; done = 1; then(); }, a = null;
    els.forEach(function (e) { a = anim(e, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: transform }], { name: 'exit', dur: FAST(), ease: EXIT(), fill: 'forwards' }) || a; });
    if (a) a.onfinish = end; g.setTimeout(end, FAST() + 120);
  }
  function enter(el, transform, o) { o = o || {}; cancel(el); return anim(el, [{ opacity: 0, transform: transform || 'none' }, { opacity: 1, transform: 'none' }], { name: o.name || 'enter', ease: OUT(), dur: o.dur || BASE() }); }
  // Height open / close with transforms only. `outer` has the real height and clips; it slides by -h while `inner`
  // slides by +h, so the content stays still and the clip edge moves over it. Everything else (items()) slides to its
  // new place. toggle() does the real change at once; when closing, hold(true) keeps the content laid out until the end.
  function collapse(o) {
    var outer = o.outer, inner = o.inner; if (outer && outer._mEnd) outer._mEnd();
    if (off() || !outer || !inner) { o.toggle(); return; }
    var els = o.items(), first = els.map(rc), wasOpen = rc(outer).height > 1; els.forEach(cancel);
    o.toggle();
    var last = els.map(rc);
    if (wasOpen && o.hold) o.hold(true);
    var h = rc(outer).height; if (h < 1) { if (wasOpen && o.hold) o.hold(false); return; }
    var cur = wasOpen ? els.map(rc) : last, anims = [], dur = Math.round(Math.min(SLOW(), BASE() + h / 5)), opt = { name: 'collapse', dur: dur, fill: 'forwards' };
    els.forEach(function (e, i) {
      if (!vis(first[i]) || !vis(last[i]) || (far(first[i]) && far(last[i]))) return;
      var fx = first[i].left - cur[i].left, fy = first[i].top - cur[i].top, tx = last[i].left - cur[i].left, ty = last[i].top - cur[i].top;
      if (Math.abs(fx - tx) < .5 && Math.abs(fy - ty) < .5) return;
      anims.push(anim(e, [{ transform: T(fx, fy) }, { transform: T(tx, ty) }], opt));
    });
    outer.classList.add('m-clip');
    var a = wasOpen ? [0, -h] : [-h, 0];
    anims.push(anim(inner, [{ transform: T(0, -a[0]) }, { transform: T(0, -a[1]) }], opt));
    anims.push(anim(outer, [{ transform: T(0, a[0]) }, { transform: T(0, a[1]) }], opt));
    var done = 0, end = function () {
      if (done) return; done = 1; outer._mEnd = null; if (wasOpen && o.hold) o.hold(false); outer.classList.remove('m-clip');
      anims.forEach(function (x) { if (x) x.cancel(); });
    };
    outer._mEnd = end; var m = anims[anims.length - 1]; if (m) m.onfinish = end; else end(); g.setTimeout(end, dur + 250);
  }
  // <details>: the change happens at once; what is below slides to its new place and the opened content fades in
  function details(det) {
    var root = det.closest('main') || d.body, els = [];
    for (var n = det; n && n !== root; n = n.parentNode) for (var s = n.nextElementSibling; s; s = s.nextElementSibling) els.push(s);
    var near = els.filter(function (e) { var r = rc(e); return vis(r) && !far(r); });
    flip(near, function () { det.open = !det.open; }, { name: 'collapse', dur: BASE() + 40 });
    if (det.open) qa(det, ':scope>:not(summary)').forEach(function (c) { anim(c, [{ opacity: 0, transform: T(0, -6) }, { opacity: 1, transform: 'none' }], { name: 'reveal', ease: OUT(), dur: BASE() + 40, delay: 40 }); });
  }
  d.addEventListener('click', function (e) {
    if (off() || e.defaultPrevented || e.button || !e.target.closest) return;
    var s = e.target.closest('summary'), det = s && s.parentNode;
    if (!det || det.tagName !== 'DETAILS' || det.firstElementChild !== s && det.querySelector(':scope>summary') !== s) return;
    if (e.target.closest('a,button,input,textarea,select,label')) return;
    e.preventDefault(); details(det);
  });
  // Two stacked views: the old one keeps its place (class m-out) and fades out over the new one, which fades in.
  function xfade(inEl, outEl) {
    if (off()) return;
    if (inEl) { if (inEl._mOut) inEl._mOut(); enter(inEl, 'none', { name: 'xfade' }); }
    if (!outEl || outEl === inEl || !inEl) return;
    if (outEl._mOut) outEl._mOut();
    var s = outEl.style; s.left = inEl.offsetLeft + 'px'; s.top = inEl.offsetTop + 'px'; s.width = inEl.offsetWidth + 'px'; s.height = inEl.offsetHeight + 'px';
    outEl.classList.add('m-out');
    var done = 0, end = function () { if (done) return; done = 1; outEl._mOut = null; outEl.classList.remove('m-out'); s.left = s.top = s.width = s.height = ''; if (a) a.cancel(); };
    var a = anim(outEl, [{ opacity: 1 }, { opacity: 0 }], { name: 'xfade', ease: OUT(), fill: 'forwards' });
    outEl._mOut = end; if (a) a.onfinish = end; g.setTimeout(end, BASE() + 150);
  }
  // Image viewer. zoomIn: the picture grows from the clicked thumbnail's place (rect `from`) to its place in the viewer.
  function zoomIn(lb, node, from) {
    if (off() || !lb || !node) return;
    anim(lb, [{ opacity: 0 }, { opacity: 1 }], { name: 'fade', ease: OUT(), dur: BASE() });
    if (!vis(from) || node.tagName !== 'IMG') { anim(node, [{ transform: 'scale(.96)' }, { transform: 'none' }], { name: 'zoom', ease: OUT() }); return; }
    var go = function () {
      var to = rc(node); if (!vis(to)) return; lb.classList.add('m-zooming');
      var s = Math.max(from.width / to.width, from.height / to.height), dx = from.left + from.width / 2 - (to.left + to.width / 2), dy = from.top + from.height / 2 - (to.top + to.height / 2);
      var a = anim(node, [{ transform: T(dx, dy) + ' scale(' + s + ')' }, { transform: 'none' }], { name: 'zoom', dur: SLOW() });
      var end = function () { lb.classList.remove('m-zooming'); }; if (a) { a.onfinish = end; a.oncancel = end; } else end();
    };
    if (node.complete && node.naturalWidth) { go(); return; }
    var ran = 0, run = function () { if (ran) return; ran = 1; node.style.opacity = ''; if (node.naturalWidth) go(); };
    node.style.opacity = '0'; node.addEventListener('load', run, { once: true }); node.addEventListener('error', run, { once: true }); g.setTimeout(run, 400);
  }
  // zoomSnap: call BEFORE the viewer is removed; it returns play(toRect). After the viewer is gone, play() shows a copy
  // of the picture going back to the thumbnail (or just fading when there is no place to go back to).
  function zoomSnap(lb) {
    if (off() || !lb) return null;
    var node = lb.querySelector('.mstage img'), r = node && rc(node), src = node && (node.currentSrc || node.src);
    return function (to) {
      var bg = d.createElement('div'); bg.className = 'm-lbout'; bg.setAttribute('aria-hidden', 'true'); d.body.appendChild(bg);
      var rm = function () { if (bg.parentNode) bg.remove(); if (im && im.parentNode) im.remove(); }, im = null;
      var a = anim(bg, [{ opacity: 1 }, { opacity: 0 }], { name: 'fade', ease: OUT(), dur: BASE(), fill: 'forwards' });
      if (vis(r) && src) {
        im = d.createElement('img'); im.className = 'm-lbimg'; im.alt = ''; im.setAttribute('aria-hidden', 'true'); im.src = src;
        im.style.left = r.left + 'px'; im.style.top = r.top + 'px'; im.style.width = r.width + 'px'; im.style.height = r.height + 'px'; d.body.appendChild(im);
        var end = { opacity: 0, transform: 'scale(.94)' };
        if (vis(to) && !far(to)) { var s = Math.max(to.width / r.width, to.height / r.height); end = { opacity: 0, transform: T(to.left + to.width / 2 - (r.left + r.width / 2), to.top + to.height / 2 - (r.top + r.height / 2)) + ' scale(' + s + ')' }; }
        anim(im, [{ opacity: 1, transform: 'none' }, { opacity: 1, transform: end.transform, offset: .7 }, end], { name: 'zoom', dur: BASE() + 40, ease: OUT(), fill: 'forwards' });
      }
      if (a) a.onfinish = rm; g.setTimeout(rm, BASE() + 200);
    };
  }
  g.Motion = { off: off, tok: tok, ms: ms, anim: anim, cancel: cancel, flip: flip, list: list, out: out, enter: enter, collapse: collapse, details: details, xfade: xfade, zoomIn: zoomIn, zoomSnap: zoomSnap,
    spring: SPRING, pop: POP, easeOut: OUT, easeExit: EXIT, fast: FAST, base: BASE, slow: SLOW, T: T };
})(typeof window !== 'undefined' ? window : globalThis);
