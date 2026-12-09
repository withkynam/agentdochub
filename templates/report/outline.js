var TZN={{TZ}},TZL={{TZL}};
{{ANCHOR_JS}}
(function(){
  var $=function(s,r){return (r||document).querySelector(s)},$$=function(s,r){return Array.prototype.slice.call((r||document).querySelectorAll(s))};
  var doc=$('#doc'),outline=$('#outline');
  if(window.top!==window)document.documentElement.classList.add('embedded');
  // ---------- outline: drawer, collapse, scroll-spy ----------
  $('#outlineBtn').onclick=function(){if(innerWidth<=1380)outline.style.top=(scrollY+(document.documentElement.classList.contains('in-hub')?8:52))+'px';outline.classList.toggle('open')};
  var lis=$$('li',outline);
  lis.forEach(function(li,i){
    if(!li.classList.contains('ol-l0'))return;
    var kids=[];for(var j=i+1;j<lis.length&&!lis[j].classList.contains('ol-l0');j++)kids.push(lis[j]);
    if(!kids.length)return;
    li._kids=kids;var b=document.createElement('button');b.className='car';b.textContent='▾';b.setAttribute('aria-label','Toggle');
    b.onclick=function(e){e.preventDefault();e.stopPropagation();var open=li.classList.contains('closed');if(e.altKey)lis.forEach(function(l){if(l._kids)setOpen(l,open)});else setOpen(li,open);saveFold()};li.insertBefore(b,li.firstChild);setOpen(li,true);
  });
  // fold state per report: default all expanded
  var FKEY='ofold:'+location.pathname;function saveFold(){try{localStorage.setItem(FKEY,JSON.stringify(lis.filter(function(l){return l._kids&&l.classList.contains('closed')}).map(function(l){return (l.querySelector('a')||{}).dataset.id})))}catch(e){}if(window.__fitOutline)window.__fitOutline()}
  try{(JSON.parse(localStorage.getItem(FKEY)||'[]')).forEach(function(id){var a=$('a[data-id="'+id+'"]',outline);if(a&&a.parentNode._kids)setOpen(a.parentNode,false)})}catch(e){}
  function setOpen(li,open){if(!li._kids)return;li.classList.toggle('closed',!open);li._kids.forEach(function(k){k.classList.toggle('hid',!open)})}
  $$('a',outline).forEach(function(a){a.addEventListener('click',function(){if(innerWidth<=1380&&!document.documentElement.classList.contains('ol-hover'))outline.classList.remove('open')})});
  var hs=$$('h2[id],h3[id],h4[id]',doc),current=null;
  var spyHold=0;
  $$('a[data-id]',outline).forEach(function(a){a.addEventListener('click',function(){spyHold=Date.now()+900;current=document.getElementById(a.dataset.id);$$('a.on',outline).forEach(function(x){x.classList.remove('on')});a.classList.add('on')})});
  function spy(){
    if(Date.now()<spyHold)return;var y=150,on=null;for(var i=0;i<hs.length;i++){if(hs[i].getBoundingClientRect().top<=y)on=hs[i];else break}
    if(scrollY+innerHeight>=document.documentElement.scrollHeight-2&&hs.length){var lastVis=hs.filter(function(h){return h.getBoundingClientRect().top<innerHeight})[0];if(lastVis)on=hs[hs.length-1]}
    on=on||hs[0];if(!on||on===current)return;current=on;
    $$('a.on',outline).forEach(function(a){a.classList.remove('on')});
    var a=$('a[data-id="'+on.id+'"]',outline);if(!a)return;a.classList.add('on');
    var li=a.parentNode,top=li;while(top&&!top.classList.contains('ol-l0')){top=top.previousElementSibling}
    // keep the active item visible INSIDE the outline (never scroll the page): pinned column or hover panel
    if(outline.scrollHeight>outline.clientHeight+2){var r=a.getBoundingClientRect(),o=outline.getBoundingClientRect();if(r.top<o.top+24||r.bottom>o.bottom-24)outline.scrollTo({top:outline.scrollTop+(r.top-o.top)-o.height/3,behavior:'smooth'})}
  }
  function fitOutline(){outline.classList.remove('tall');return;var hv=document.documentElement.classList.contains('ol-hover'),pinCol=!hv&&(innerWidth>1380||document.documentElement.classList.contains('ol-pin'));if(pinCol&&outline.offsetHeight>innerHeight-(document.documentElement.classList.contains('in-hub')?16:84))outline.classList.add('tall')}
  window.__fitOutline=fitOutline;
  fitOutline();addEventListener('resize',fitOutline);
  var raf=0;addEventListener('scroll',function(){if(!raf)raf=requestAnimationFrame(function(){raf=0;spy();if(placed)place()})},{passive:true});spy();
