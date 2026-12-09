  // ---------- highlights: 5 colours on text or a diagram element; a note turns one into a comment thread ----------
  var HCOL=['yellow','green','blue','pink','purple'],hstate={highlights:[]},hmine={},hview=false,hfil='all',hsy=0,pop=null;
  function hclean(d){return (d.highlights||[]).filter(function(h){return !h.deleted})}
  function hget(id){return hstate.highlights.filter(function(h){return h.id===id})[0]}
  function hapi(op){return fetch('highlights',{method:op?'POST':'GET',headers:{'content-type':'application/json'},body:op?JSON.stringify(op):undefined}).then(function(r){return r.json()}).then(function(d){if(d.error)throw new Error(d.error);if(op&&d.id)hmine[d.id]=1;hstate.highlights=hclean(d);hrender();return d}).catch(function(e){InlineUI.toast('Highlight not saved: '+(/fetch|network|load failed/i.test(e.message)?'the hub is not answering':e.message)+'. Select the text and try again.',{err:true,ms:6000});return null})} /* no-dialogs */
  function secTitle(id){var h=id&&document.getElementById(id);return h?h.textContent.replace(/^#/,'').trim():'Top of the report'}
  function hunmark(){$$('.hl-hit',doc).forEach(function(x){x.classList.remove('hl-hit');HCOL.forEach(function(c){x.classList.remove('hc-'+c)});x.removeAttribute('data-h')});
    $$('mark.hlt',doc).forEach(function(mk){var p=mk.parentNode;while(mk.firstChild)p.insertBefore(mk.firstChild,mk);p.removeChild(mk);p.normalize()});mdirty()}
  function hwrap(start,end,h){var m=model();
    for(var i=0;i<m.nodes.length;i++){var n=m.nodes[i],s=m.starts[i],e=s+n.nodeValue.length;if(e<=start||s>=end)continue;
      var a=Math.max(start,s)-s,b=Math.min(end,e)-s;if(a>0){n=n.splitText(a);b-=a;msplit(m,i,n,a);i++}if(b<n.nodeValue.length)msplit(m,i,n.splitText(b),b);
      var mk=document.createElement('mark');mk.className='hlt hc-'+h.color;mk.setAttribute('data-h',h.id);n.parentNode.insertBefore(mk,n);mk.appendChild(n)}}
  function hlViz(){$$('.hl-hit',doc).forEach(function(x){x.classList.remove('hl-hit');HCOL.forEach(function(c){x.classList.remove('hc-'+c)});x.removeAttribute('data-h')});
    hstate.highlights.forEach(function(h){if(!h.anchor.block||!h.anchor.inner)return;var b=blocks().filter(function(x){return x.id===h.anchor.block})[0],hit=b&&vizFind(b.el,h);if(!hit)return;
      hit.classList.add('hl-hit','hc-'+h.color);hit.setAttribute('data-h',h.id);
      if(!hit.__hl){hit.__hl=1;hit.addEventListener('click',function(e){var id=hit.getAttribute('data-h');if(id){e.stopPropagation();openPop(id,hit)}})}})}
  window.__hlViz=function(){hlViz();try{paintBar();if(hview&&vkind==='highlights')renderList()}catch(e){}}; // a diagram drew: its highlights are placed (or lost) now
  // anchors: a highlight whose text is not in this version "lost its place" (listed apart, not counted, no Jump)
  // The test is the page itself: no mark for it in the report = lost (never a normal row that cannot be found).
  // A diagram that has not drawn yet is not judged; a whole-figure highlight is placed while its figure exists.
  function hlost(h){if($('mark.hlt[data-h="'+h.id+'"],.hl-hit[data-h="'+h.id+'"]',doc))return false;if(!h.anchor.block)return true;
    var b=blocks().filter(function(x){return x.id===h.anchor.block})[0];if(!b)return true;if(!h.anchor.inner)return false;var out=b.el.querySelector(':scope>.viz-out');return !!(out&&out.querySelector('svg'))}
  function hplaced(){return hstate.highlights.filter(function(h){return !hlost(h)})}
  function hrender(){hunmark();
    hstate.highlights.forEach(function(h){if(h.anchor.block)return;var m=model(),r=findAnchor(m.text,h.anchor,m.secs);if(r)hwrap(r.start,r.end,h)});
    hlViz();paintBar();if(hview){renderList();render(true)}if(pop&&!hget(pop.dataset.h))closePop()}
  // ---------- selection: Comment + Highlight (5 dots) ----------
  var hbar=el('div');hbar.id='hlbar';var hlab=el('button','hlab','Highlight');hlab.type='button';hlab.title='Highlight in yellow (h)';hbar.appendChild(hlab);
  HCOL.forEach(function(c){var d=el('button','hdot hc-'+c);d.type='button';d.title='Highlight '+c;d.setAttribute('aria-label','Highlight '+c);d.dataset.c=c;hbar.appendChild(d)});
  document.body.appendChild(hbar);hbar.addEventListener('mousedown',function(e){e.preventDefault()});
  hbar.onclick=function(e){var b=e.target.closest('button');if(b)addFromSel(b.dataset.c||'yellow')};
  // lane 8: one selection toolbar (#selbar) owns Comment (cbtn) · Edit · Highlight (hbar); it is placed by __selbar
  function syncBar(){if(window.__selbar)window.__selbar.sync(cbtn.style.display==='block',!!hview&&!listAnchor(selInDoc()))} /* a row selection that maps to report text gets the full toolbar */
  new MutationObserver(syncBar).observe(cbtn,{attributes:true,attributeFilter:['style']});
  function ctxText(n,hid){var e=n.nodeType===3?n.parentNode:n,sec="'"+secTitle(hid)+"'";
    var cell=e.closest('td,th');if(cell){var row=cell.parentNode,tb=cell.closest('table'),hd=tb&&tb.rows[0]&&tb.rows[0].cells[cell.cellIndex],k=((row.cells[0]||cell).textContent||'').trim().slice(0,30),c=hd&&hd!==cell?hd.textContent.trim().slice(0,20):'';return 'Table cell '+(c&&row.cells[0]!==cell?c+' of ':'')+"'"+k+"' in "+sec}
    if(e.closest('li'))return 'List item in '+sec;if(e.closest('blockquote,.callout'))return 'Callout in '+sec;
    var fig=e.closest('figure'),cap=fig&&fig.querySelector('figcaption');if(cap)return "'"+cap.textContent.trim().slice(0,40)+"' in "+sec;
    if(e.closest('h2,h3,h4,h5,h6'))return 'Heading '+sec;return 'Text in '+sec}
  // a selection inside a row of the Highlights / Decisions list = those same words in the report (so Edit and Highlight work there too)
  function listAnchor(r){return (hview&&r&&window.__hlSel&&window.__hlSel(r))||null}
  function selAnchor(){var r=selInDoc();if(!r)return window.__nodeAnchor?window.__nodeAnchor():null;var la=listAnchor(r);if(la)return {anchor:la,context:(la.block?'Diagram':'Text')+" in '"+secTitle(la.headingId)+"'"};var vz=vizSel(r),m=model();
    if(vz){var off=offsetOf(m.nodes,m.starts,blockHost(vz.b.el),0),hid=headingFor(m,off<0?0:off),node=r.commonAncestorContainer;node=node.nodeType===3?node.parentNode:node;
      var g=node.closest('.node,.cluster,.edgeLabel,g.mark-text,text')||node,lab=(g.textContent||vz.quote).replace(/\s+/g,' ').trim().slice(0,40),kind=node.closest('.node')?'box':node.closest('.edgeLabel')?'arrow label':'label';
      return {anchor:{headingId:hid,quote:vz.quote,prefix:'',suffix:'',block:vz.b.id,item:vz.item,inner:1},context:lab+' '+kind+" in '"+(vz.b.cap||secTitle(hid))+"'"}}
    var o=selOffsets(r);if(!o.ok)return null;var hid2=headingFor(o.m,o.s);return {anchor:makeAnchor(o.m.text,o.s,o.e,hid2),context:ctxText(r.startContainer,hid2)}}
  function addFromSel(c){var a=selAnchor();cbtn.style.display='none';hbar.style.display='none';if(!a)return;getSelection().removeAllRanges();hapi({op:'add',anchor:a.anchor,color:c,context:a.context})}
  document.addEventListener('keydown',function(e){var tg=e.target.tagName;if(tg==='TEXTAREA'||tg==='INPUT'||e.metaKey||e.ctrlKey||e.altKey)return;if(e.key==='h'&&(selInDoc()||window.__nodeSel)){e.preventDefault();addFromSel('yellow')}if(e.key==='Escape'){if(pop)closePop();else if(hview&&composer.hidden)setView(false)}
    /* topbar: in a list view ↑/↓ step the rows and Enter jumps to the marked one */
    if(hview&&(e.key==='ArrowDown'||e.key==='ArrowUp')){e.preventDefault();vstep(e.key==='ArrowDown'?1:-1)}else if(hview&&e.key==='Enter'&&e.target.tagName!=='BUTTON'){var cr=$('.hrow.cur',hv);if(cr){e.preventDefault();cr.click()}}});
  // ---------- popover on a highlight: colour, note, remove ----------
  function closePop(){if(pop){pop.remove();pop=null}}
  function openPop(id,at){closePop();var h=hget(id);if(!h)return;pop=el('div');pop.id='hlpop';pop.dataset.h=id;pop.setAttribute('role','dialog');pop.addEventListener('click',function(e){e.stopPropagation()});pop.setAttribute('aria-label','Highlight');
    var dots=el('div','dots');HCOL.forEach(function(c){var d=el('button','hdot hc-'+c+(c===h.color?' on':''));d.type='button';d.title=c;d.setAttribute('aria-label','Colour '+c);d.onclick=function(e){e.stopPropagation();closePop();if(c!==h.color)hapi({op:'recolor',id:id,color:c})};dots.appendChild(d)});pop.appendChild(dots);
    // a highlight is only a coloured mark; Comment opens the normal composer on the same anchor
    var acts=el('div','acts'),cb=el('button','btn','Comment'),rb=el('button','btn','Remove');cb.type=rb.type='button';acts.appendChild(cb);acts.appendChild(rb);pop.appendChild(acts);
    rb.onclick=function(){closePop();removeHl(id)};
    cb.onclick=function(){var top=at.getBoundingClientRect().top;closePop();openComposer(h.anchor,top)};
    document.body.appendChild(pop);var r=at.getBoundingClientRect();pop.style.top=(r.bottom+scrollY+6)+'px';pop.style.left=Math.max(8,Math.min(innerWidth-pop.offsetWidth-8,r.left+scrollX))+'px'}
  document.addEventListener('click',function(e){if(e.target.closest('#hlpop'))return;var mk=e.target.closest('mark.hlt');
    if(mk&&getSelection().isCollapsed){openPop(mk.getAttribute('data-h'),mk);return}if(!e.target.closest('.hl-hit'))closePop()});
  // a comment thread sits on a highlight when their anchors overlap (same text range, or same diagram element)
  function hRange(m,a){return a.block?null:findAnchor(m.text,a,m.secs)}
  function overlaps(m,a,b){if(a.block||b.block)return !!a.block&&a.block===b.block&&(!a.inner||!b.inner||a.item===b.item);var x=hRange(m,a),y=hRange(m,b);return !!(x&&y&&x.start<y.end&&y.start<x.end)}
  function onHl(t){var m=model();return hstate.highlights.some(function(h){return h.threadId===t.id||overlaps(m,t.anchor,h.anchor)})}
  function hasCm(h){var m=model();return state.threads.some(function(t){return h.threadId===t.id||overlaps(m,t.anchor,h.anchor)})}
  // remove with a 5 s Undo toast (restore op)
