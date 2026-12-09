  var olEdge=document.createElement('div');olEdge.id='olEdge';document.body.appendChild(olEdge);
  // hover outline: open while the pointer is over the edge or the panel; close 300 ms after it leaves both
  var olT=0,olIn=0,olI=0;function olOpen(){clearTimeout(olT);clearTimeout(olI);if(outline.classList.contains('show'))return;olI=setTimeout(function(){outline.classList.add('show')},120)}var optr={x:-1,y:-1};document.addEventListener('pointermove',function(e){optr.x=e.clientX;optr.y=e.clientY},{passive:true,capture:true});
  function inOutline(){var r=outline.getBoundingClientRect();return optr.x>=r.left&&optr.x<=r.right+2&&optr.y>=r.top&&optr.y<=r.bottom}
  function olLeave(){clearTimeout(olI);clearTimeout(olT);olT=setTimeout(function(){if(olIn||inOutline()){olLeave();return}outline.classList.remove('show')},300)}
  outline.addEventListener('pointerleave',function(e){var to=e.relatedTarget;if(!to||!(outline.contains(to)||olEdge===to)){optr.x=-9999;optr.y=-9999}});
  [olEdge,outline].forEach(function(x){x.addEventListener('pointerenter',function(){olIn++;if(document.documentElement.classList.contains('ol-hover'))olOpen()});x.addEventListener('pointerleave',function(){olIn=Math.max(0,olIn-1);olLeave()})});
  window.__olMode=function(m){var was=document.documentElement.classList.contains('ol-pin')?'pin':document.documentElement.classList.contains('ol-hover')?'hover':'';if(was===m)return;document.documentElement.classList.toggle('ol-pin',m==='pin');document.documentElement.classList.toggle('ol-hover',m==='hover');outline.classList.remove('show');setTimeout(function(){fitOutline()},60);setTimeout(place,50)};
  window.__commentItem=function(host,label){var b=blocks().filter(function(x){return x.el===host||host.contains(x.el)||x.el.contains(host)})[0];if(!b)return;
    var m=model(),off=offsetOf(m.nodes,m.starts,blockHost(b.el),0);label=String(label).replace(/\s+/g,' ').trim().slice(0,80);
    var key=arguments[2]||label;openComposer({headingId:headingFor(m,off<0?0:off),quote:label,prefix:'',suffix:'',block:b.id,item:key,inner:1},blockHost(b.el).getBoundingClientRect().top)};
