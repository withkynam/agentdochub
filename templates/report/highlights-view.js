  var utoast=null,utimer=0;function removeHl(id){hapi({op:'remove',id:id}).then(function(d){if(!d)return;undoToast('Highlight removed',function(){hapi({op:'restore',id:id})})})}
  // one Undo toast for every soft delete (highlights, comment threads, replies); 5 s
  function undoToast(text,onUndo){if(utoast)utoast.remove();clearTimeout(utimer);utoast=el('div');utoast.id='hltoast';utoast.setAttribute('role','status');utoast.appendChild(el('span',null,text));
    var ub=el('button','btn','Undo');ub.type='button';ub.onclick=function(){utoast.remove();utoast=null;clearTimeout(utimer);onUndo()};utoast.appendChild(ub);document.body.appendChild(utoast);
    utimer=setTimeout(function(){if(utoast){utoast.remove();utoast=null}},5000)}
  // a selection inside a listed snippet -> anchor on that exact text in the real report (text model or diagram element)
  window.__hlSel=function(r){var a=r.startContainer.parentNode,b=r.endContainer.parentNode;if(!hview||!a||a!==b||!a.classList)return null;
    // topbar: a selection inside a listed decision question -> the same words in the report's decision card
    if(a.classList.contains('dqq')){var dr=a.closest('.hrow'),m0=model(),dq=decQ(dr&&decById(dr.dataset.d),m0);if(dq.start<0||r.endOffset<=r.startOffset||!r.toString().trim())return null;
      return makeAnchor(m0.text,dq.start+r.startOffset,dq.start+r.endOffset,headingFor(m0,dq.start))}
    if(!a.classList.contains('hq'))return null;
    var row=a.closest('.hrow'),h=row&&hget(row.dataset.h);if(!h)return null;var sel=r.toString();if(!sel.trim())return null;
    if(h.anchor.block)return {headingId:h.anchor.headingId,quote:sel.trim(),prefix:'',suffix:'',block:h.anchor.block,item:h.anchor.item,inner:h.anchor.inner};
    var m=model(),hr=findAnchor(m.text,h.anchor,m.secs);if(!hr)return null;var raw=m.text.slice(hr.start,hr.end);
    // the list shows the quote with whitespace collapsed: map shown offsets back to raw offsets
    var map=[],i=0,shown='';while(i<raw.length){if(/\s/.test(raw[i])){var j=i;while(j<raw.length&&/\s/.test(raw[j]))j++;map.push(i);shown+=' ';i=j}else{map.push(i);shown+=raw[i];i++}}map.push(raw.length);
    var s0=r.startOffset,e0=Math.min(r.endOffset,map.length-1);if(e0<=s0)return null;var st=hr.start+map[s0],en=hr.start+(e0>=map.length-1?raw.length:map[e0]);
    return makeAnchor(m.text,st,en,headingFor(m,st))};
  // ---------- topbar: list views. Highlights or Decisions as a list in report order instead of the report ----------
  // vkind = 'highlights' | 'decisions' | null; hview = a list view is on. The two buttons sit in the top bar (#vseg);
  // inside the hub the hub bar draws the same pair and drives this page through __viewState / __viewToggle / __viewClose.
  var hb=$('#hlBtn'),nb=$('#needBtn'),vkind=null,vcur=-1;$('#vseg').hidden=false;
  var hv=el('div');hv.id='hlview';doc.appendChild(hv);
  $('#repBtn').onclick=function(){setView(null)};
  hb.onclick=function(){setView(vkind==='highlights'?null:'highlights')};nb.onclick=function(){setView(vkind==='decisions'?null:'decisions')};
  // open a view (or switch between the two), or leave it: back to the report at the place the reader left (keep = a Jump scrolls itself)
  function setView(kind,keep){kind=kind||null;if(kind===vkind)return;var was=hview;vkind=kind;hview=!!kind;vcur=-1;closePop();if(sheet())openSheet(false);
    if(hview){if(!was)hsy=scrollY;renderList();document.documentElement.classList.add('hlv');scrollTo(0,0)}
    else{document.documentElement.classList.remove('hlv');if(!keep)scrollTo(0,hsy)}
    render(true);paintBar()}
  function inView(t){return vkind==='decisions'?!!decOf(t):onHl(t)}
  function paintBar(){$('b',hb).textContent=hplaced().length;/* anchors: placed ones only */[[$('#repBtn'),null],[hb,'highlights'],[nb,'decisions']].forEach(function(x){var on=vkind===x[1];x[0].classList.toggle('on',on);x[0].setAttribute('aria-pressed',String(on))});
    try{if(window.parent!==window&&window.parent.__hubViews)window.parent.__hubViews()}catch(e){}}
  window.__viewState=function(){var n=hplaced().length;return {kind:vkind,highlights:n,decisions:decPending().length}};
  window.__viewToggle=function(k){setView(vkind===k?null:k)};
  window.__viewClose=function(force){if(!hview||(!force&&!composer.hidden))return false;setView(null);return true};
  // the view's own stepper: the shared .stepper component, over the listed rows
  function vstepper(){var s=el('span','stepper vstep');s.setAttribute('role','group');s.setAttribute('aria-label','Step through this list');
    [['Previous item (↑)','M4 10l4-4 4 4',-1],['Next item (↓)','M4 6l4 4 4-4',1]].forEach(function(x){var b=el('button','st-btn');b.type='button';b.title=x[0];b.setAttribute('aria-label',x[0].replace(/ \(.\)$/,''));b.innerHTML='<svg viewBox="0 0 16 16" aria-hidden="true"><path d="'+x[1]+'"/></svg>';b.onclick=function(){vstep(x[2])};s.appendChild(b)});
    var c=el('span','st-count');c.setAttribute('aria-live','polite');s.appendChild(c);return s}
  function vpaint(scroll){var r=$$('.hrow',hv),bs=$$('.vstep .st-btn',hv),c=$('.vstep .st-count',hv);if(vcur>=r.length)vcur=r.length-1;r.forEach(function(x,i){x.classList.toggle('cur',i===vcur)});
    if(c)c.textContent=(vcur<0?0:vcur+1)+' / '+r.length;/* stepper-wrap: never greyed at the ends */if(bs[0])bs[0].disabled=!r.length;if(bs[1])bs[1].disabled=!r.length;if(scroll&&r[vcur])r[vcur].scrollIntoView({block:'center',behavior:'smooth'})}
  function vstep(d){var n=$$('.hrow',hv).length;if(!n)return;vcur=vcur<0?(d>0?0:n-1):(vcur+d+n)%n;/* stepper-wrap: last -> first, first -> last */vpaint(true)}
  function hOrder(){var pos={};$$('mark.hlt,.hl-hit',doc).forEach(function(x,i){var id=x.getAttribute('data-h');if(id&&!(id in pos))pos[id]=i});return pos}
  function jump(id){setView(false,true);var t=$('[data-h="'+id+'"]',doc);if(!t)return;openTo(t);t.scrollIntoView({block:'center'});var all=$$('[data-h="'+id+'"]',doc);all.forEach(function(x){x.classList.add('flash')});setTimeout(function(){all.forEach(function(x){x.classList.remove('flash')})},1400)}
  // Re-attach a highlight that lost its place: back to the report, the same bar as for a comment (#rabar) asks for the new text
  function startHlReattach(h){endReattach();setView(false);raSel=null;rab=el('div');rab.id='rabar';rab.setAttribute('role','status');
    var q=(h.origQuote||h.anchor.quote).replace(/\s+/g,' ');rab.appendChild(el('span','ram','Select the new text for “'+(q.length>40?q.slice(0,39)+'…':q)+'” in the report, then press Attach here.'));
    var ok=el('button','btn pri','Attach here'),cn=el('button','btn','Cancel');ok.type=cn.type='button';rab.appendChild(ok);rab.appendChild(cn);
    rab.addEventListener('mousedown',function(e){e.preventDefault()});cn.onclick=function(){endReattach();setView('highlights')};
    ok.onclick=function(){var a=selAnchorNow()||raSel;if(!a){rab.classList.add('err');rab.querySelector('.ram').textContent='Select some text in the report first, then press Attach here.';return}
      endReattach();getSelection().removeAllRanges();cbtn.style.display='none';hapi({op:'reanchor',id:h.id,anchor:a}).then(function(d){if(d)setTimeout(function(){jump(h.id)},50)})};
    document.body.appendChild(rab)}
  function renderList(){hv.innerHTML='';var hh=el('div','hlhead');hh.appendChild(el('h2',null,vkind==='decisions'?'Decisions':'Highlights'));hh.appendChild(vstepper());var bk=el('button','btn hlback','← Back to report');bk.type='button';bk.title='Back to the report (Esc)';bk.onclick=function(){setView(false)};hh.appendChild(bk);hv.appendChild(hh);
    if(vkind==='decisions')decList(hv);else hlList();vpaint()}
  function hlList(){
    // anchors: highlights that lost their place come first, apart from the list; the counts below are placed ones only
    var gone=hstate.highlights.filter(hlost),placed=hplaced();
    if(gone.length){var lb=el('div','hlost');lb.setAttribute('role','group');lb.setAttribute('aria-label','Highlights that lost their place');var lh=el('div','hlosth');lh.appendChild(el('span','sn',gone.length+(gone.length===1?' highlight lost its place':' highlights lost their place')));lh.appendChild(el('span','sc','Re-attach or remove'));lb.appendChild(lh);
      gone.forEach(function(h){var row=el('div','hrow lost hc-'+h.color);row.dataset.h=h.id;row.appendChild(el('span','hdot hc-'+h.color));var bd=el('div','hbody'),q=(h.origQuote||h.anchor.quote).replace(/\s+/g,' ');
        bd.appendChild(el('span','hq',q.length>160?q.slice(0,159)+'…':q));bd.appendChild(el('div','hctx','Its text changed or was removed.'+(h.detachWhy?' Reason given: '+h.detachWhy:'')));row.appendChild(bd);
        var ac=el('div','hacts'),jb=el('button','btn hjp','Jump'),rb=el('button','btn hra','Re-attach'),xb=el('button','btn hrm','Remove');jb.type=rb.type=xb.type='button';jb.disabled=true;jb.title='Its text is not in the report. Re-attach it first.';
        rb.title='Select its new text in the report';rb.onclick=function(){startHlReattach(h)};xb.onclick=function(){removeHl(h.id)};ac.appendChild(jb);ac.appendChild(rb);ac.appendChild(xb);row.appendChild(ac);lb.appendChild(row)});
      hv.appendChild(lb)}
    var f=el('div','hlf'),cnt={all:placed.length};
    HCOL.forEach(function(c){cnt[c]=placed.filter(function(h){return h.color===c}).length});
    ['all'].concat(HCOL).forEach(function(c){var b=el('button','chip'+(hfil===c?' on':''));b.type='button';b.dataset.c=c;b.setAttribute('aria-pressed',String(hfil===c));if(c!=='all')b.appendChild(el('span','hdot hc-'+c));
      b.appendChild(document.createTextNode((c==='all'?'All':c[0].toUpperCase()+c.slice(1))+' '));b.appendChild(el('b',null,String(cnt[c])));b.onclick=function(){hfil=c;vcur=-1;renderList()};f.appendChild(b)});hv.appendChild(f);
    var list=placed.filter(function(h){return hfil==='all'||h.color===hfil});
    if(!list.length){hv.appendChild(el('div','empty',placed.length?'No '+hfil+' highlights.':gone.length?'No highlights in the report now.':'No highlights yet. Select text, then pick a colour next to Comment.'));return}
    var pos=hOrder(),groups={},ids=[''].concat(hs.map(function(h){return h.id}));
    list.forEach(function(h){var k=h.anchor.headingId||'';if(ids.indexOf(k)<0)ids.push(k);(groups[k]||(groups[k]=[])).push(h)});
    ids.forEach(function(k){var g=groups[k];if(!g)return;g.sort(function(a,b){return ((a.id in pos)?pos[a.id]:1e9)-((b.id in pos)?pos[b.id]:1e9)});
      hv.appendChild(el('div','hsec',secTitle(k)));
      g.forEach(function(h){var row=el('div','hrow hc-'+h.color);row.dataset.h=h.id;row.appendChild(el('span','hdot hc-'+h.color));var bd=el('div','hbody'),q=h.anchor.quote.replace(/\s+/g,' ');
        bd.appendChild(el('span','hq',q.length>160?q.slice(0,159)+'…':q));bd.appendChild(el('div','hctx',(h.context||secTitle(k))+(hasCm(h)?' · 💬 comment':'')));row.appendChild(bd);
        var jb=el('button','btn hjp','Jump');jb.type='button';jb.onclick=function(){jump(h.id)};row.appendChild(jb);var xb=el('button','btn hrm','Remove');xb.type='button';xb.onclick=function(){removeHl(h.id)};row.appendChild(xb);
        hv.appendChild(row)})})} /* a click on the row's text never jumps: only the Jump button does (the text is for selecting) */
  window.__hlRefresh=function(){return fetch('highlights').then(function(r){return r.json()}).then(function(d){var nh=hclean(d);if(JSON.stringify(nh)===JSON.stringify(hstate.highlights))return;
    var before={};hstate.highlights.forEach(function(h){before[h.id]=1});var fresh=nh.some(function(h){return !before[h.id]&&!hmine[h.id]});hstate.highlights=nh;hrender();if(fresh)hubToast('New highlight')}).catch(function(){})};
  hapi();setInterval(function(){if(!document.hidden&&!pop)window.__hlRefresh()},8000);
  blockButtons();
  api().then(restoreState).then(fetchClaude);setInterval(function(){if(!editingNow()&&!document.hidden)fetch('comments').then(function(r){return r.json()}).then(function(d){d=clean(d);if(JSON.stringify(d)!==JSON.stringify(state)){state=d;render()}}).catch(function(){})},8000);
})();
