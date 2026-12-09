// ---- People grid: ONE shared avatar button for "filter by person" grids.
// Used by the hub sidebar (contributors, loaded as ui/people-grid.js) and the report's comments column (authors,
// inlined). Styles: report/people-grid.css (.pg, .pav). Markup of one avatar:
//   <button class="pav [on] [pav-agent]" aria-pressed title><span class="in">AB</span><img><span class="pdot online"></span></button>
// The initials are always underneath; the photo sits on top and is dropped when it fails, is empty or never loads.
// Colours are never chosen here: o.stamp (anything Authors.stamp takes: a message, a thread, a kind name) marks the
// button with its author kind, and the stylesheet reads that kind's tokens (--k, --kbg, --kmark) from the registry
// (report/authors.js). An agent shows its registry mark instead of initials.
//   PeopleGrid.avatar(p, o)   p = {name, login, avatar, state, agent}   agent: true = draw the kind's mark
//                             o = {on, title, label, key, onclick, stamp}
//   PeopleGrid.grid(list, f)  f = {key(p), on(p), title(p), label(p), click(p), stamp(p)} -> <div class="pg"> of avatars
(function(root){
  function mk(t,c,x){var e=document.createElement(t);if(c)e.className=c;if(x!=null)e.textContent=x;return e}
  function inits(n){return String(n||'?').trim().split(/\s+/).slice(0,2).map(function(w){return w[0]}).join('').toUpperCase()}
  function avatar(p,o){o=o||{};var b=mk('button','pav'+(o.on?' on':'')+(p.agent?' pav-agent':''));b.type='button';if(o.key!=null)b.dataset.login=o.key;
    b.title=o.title||p.name||'';b.setAttribute('aria-label',o.label||b.title);b.setAttribute('aria-pressed',String(!!o.on));
    if(o.stamp&&root.Authors)root.Authors.stamp(b,o.stamp);
    b.appendChild(mk('span','in',p.agent?'':inits(p.name)));
    if(p.avatar&&!p.agent){var im=mk('img');im.alt='';im.onerror=function(){im.remove()};im.onload=function(){if(!im.naturalWidth)im.remove()};im.src=p.avatar;b.appendChild(im)}
    if(p.state==='online'||p.state==='idle')b.appendChild(mk('span','pdot '+p.state));
    if(o.onclick)b.onclick=o.onclick;return b}
  function grid(list,f){var g=mk('div','pg');list.forEach(function(p){g.appendChild(avatar(p,{key:f.key?f.key(p):null,on:f.on?f.on(p):false,title:f.title?f.title(p):'',label:f.label?f.label(p):'',stamp:f.stamp?f.stamp(p):null,onclick:f.click?function(){f.click(p)}:null}))});return g}
  root.PeopleGrid={inits:inits,avatar:avatar,grid:grid};
})(window);
