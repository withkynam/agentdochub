  // ---------- lane 3: Expand thread (a full panel that replaces the comments column) + See more (long comments clamp) ----------
  // Desktop: the panel takes the comments column's place in the page grid (not an overlay); its width is dragged from the
  // left edge (320 px .. 60% of the window), remembered per browser, double-click resets. Phone: a full-screen sheet.
  // Back / Esc slide back to the column at the same scroll position. The panel re-renders on live updates (drafts kept).
  var xpId=null,xpSave=null,seeMore={};
  var tpanel=el('section');tpanel.id='tpanel';tpanel.setAttribute('aria-label','Comment thread');tpanel.hidden=true;
  // lane column: the panel FILLS the comments column (no width of its own, so it can never overflow the track);
  // the column's width, its grip and the remembered panel width ('tpw') live in report/column.js (applyCol)
  function expandThread(id){if(xpId===id)return;var t=state.threads.filter(function(x){return x.id===id})[0];if(!t)return;
    if(!xpId)xpSave={y:scrollY,m:margin.scrollTop,fromSheet:sheet()&&margin.classList.contains('open')};xpId=id;active=id;
    var home=sheet()?document.body:margin;if(tpanel.parentNode!==home)home.appendChild(tpanel);
    document.documentElement.classList.add('tx');tpanel.hidden=false;tpanel.classList.remove('out');void tpanel.offsetWidth;tpanel.classList.add('in');
    applyCol();renderPanel();if(sheet())openSheet(false);
    var b=$('.tp-back',tpanel);if(b)b.focus({preventScroll:true})}
  function collapseThread(){if(!xpId)return;var id=xpId;xpId=null;tpanel.classList.remove('in');tpanel.classList.add('out');
    var done=function(){if(xpId)return;tpanel.hidden=true;tpanel.innerHTML='';tpanel.classList.remove('out');document.documentElement.classList.remove('tx');applyCol();
      render(true);if(sheet()&&xpSave&&xpSave.fromSheet)openSheet(true);requestAnimationFrame(function(){if(xpSave){scrollTo(0,xpSave.y);margin.scrollTop=xpSave.m}var c=$('.th[data-t="'+id+'"]',threadsEl);if(c){var x=$('.xpb',c);if(x)x.focus({preventScroll:true})}})};
    if(matchMedia('(prefers-reduced-motion:reduce)').matches)done();else setTimeout(done,220)}
  function renderPanel(){if(!xpId)return;var t=state.threads.filter(function(x){return x.id===xpId})[0];if(!t){collapseThread();return}
    var oldTa=$('textarea',tpanel),draft=oldTa?oldTa.value:'',hadFocus=oldTa&&document.activeElement===oldTa,car=oldTa?oldTa.selectionStart:0,sc=$('.tp-body',tpanel);var st=sc?sc.scrollTop:null;
    tpanel.innerHTML='';
    var hd=el('div','tp-head'),bk=el('button','btn tp-back','← Back');bk.type='button';bk.title='Back to all comments (Esc)';bk.onclick=collapseThread;hd.appendChild(bk);hd.appendChild(el('span','tp-title','Thread · '+t.messages.length+(t.messages.length===1?' message':' messages')));tpanel.appendChild(hd);
    var q=AU.stamp(el('button','tp-quote',t.anchor.general?'General comment':'“'+(t.origQuote||t.anchor.quote)+'”'),t);q.type='button';q.title='Show it in the report';q.onclick=function(){if(sheet()){collapseThread();setTimeout(function(){focus(t.id,true)},260)}else focus(t.id,true)};tpanel.appendChild(q);
    var body=el('div','tp-body');var c=card(t,true);c.classList.add('tp-card');body.appendChild(c);tpanel.appendChild(body);
    // chat layout: the live state line + composer stay pinned under the conversation (only the messages scroll)
    var foot=el('div','tp-foot');$$(':scope>.cwait,:scope>.fuline,:scope>.rin',c).forEach(function(x){foot.appendChild(x)});tpanel.appendChild(foot);
    var ta=$('textarea',foot);if(ta){ta.closest('.rin').classList.add('big');if(draft){ta.value=draft;ta.dispatchEvent(new Event('input'))}if(hadFocus){ta.focus({preventScroll:true});try{ta.setSelectionRange(car,car)}catch(e){}}}
    if(st!==null)body.scrollTop=st;else body.scrollTop=body.scrollHeight;
  }
  document.addEventListener('keydown',function(e){if(e.key!=='Escape'||!xpId)return;var tg=e.target.tagName;if((tg==='TEXTAREA'||tg==='INPUT')&&e.target.value)return;if(document.querySelector('.menu:not([hidden]),.delc,#rabar'))return;e.preventDefault();collapseThread()});
  window.__xp=function(){return xpId};
  // ---- See more: messages longer than ~6 lines clamp in the column; the toggle is a real button (keyboard reachable) ----
  function clampLong(){updCallx();$$('.msg .tx',threadsEl).forEach(function(tx){var m=tx.closest('.msg'),key=(tx.closest('.th')||{}).dataset;key=key?key.t+':'+[].indexOf.call(m.parentNode.querySelectorAll('.msg'),m):'';
    var old=m.querySelector(':scope>.seemore');if(old)old.remove();tx.classList.add('clamp');
    if(tx.scrollHeight<=tx.clientHeight+2){tx.classList.remove('clamp');return}
    if(seeMore[key])tx.classList.remove('clamp');var b=el('button','seemore',seeMore[key]?'See less':'See more');b.type='button';b.setAttribute('aria-expanded',seeMore[key]?'true':'false');
    b.onclick=function(e){e.stopPropagation();seeMore[key]=!seeMore[key];tx.classList.toggle('clamp',!seeMore[key]);b.textContent=seeMore[key]?'See less':'See more';b.setAttribute('aria-expanded',seeMore[key]?'true':'false');place()};
    tx.after(b)})}
  // ---- Collapse threads: a compact row (quote · replies · last replier + time · unread dot); remembered per thread per report ----
  var CKEY='ccol:'+location.pathname,colMap=null;
  function cmap(){if(colMap)return colMap;try{colMap=JSON.parse(localStorage.getItem(CKEY)||'{}')||{}}catch(e){colMap={}}return colMap}
  function isCollapsed(id){return !!cmap()[id]}
  function saveCol(){try{localStorage.setItem(CKEY,JSON.stringify(colMap||{}))}catch(e){}}
  function setCollapsed(id,on,quiet){var m=cmap();if(on)m[id]=1;else delete m[id];saveCol();if(quiet)return;render(true);
    var c=$('.th[data-t="'+id+'"]',threadsEl),f=c&&$(on?'.crow':'.clb',c);if(f)f.focus({preventScroll:true})}
  // authorfilter: Collapse all / Expand all work on the threads the filters show (visNow), not on hidden ones
  function setAll(on){visNow.forEach(function(t){setCollapsed(t.id,on,true)});render(true)}
  function collapsedCard(t){var c=AU.stamp(el('div','th collapsed'+(isUnread(t)&&t.id!==active?' unread':'')+(t.status==='resolved'?' res':'')+(t.id===active?' act':'')),t);c.dataset.t=t.id;/* authors: same kind as the open card */if(t.anchor.general)c.dataset.gen='1'; // newcomment: stays first, and in the stepper
    var row=el('button','crow');row.type='button';row.setAttribute('aria-expanded','false');var last=t.messages[t.messages.length-1]||{},n=t.messages.length-1;
    var who=last.author==='claude'?AU.label(last):(humanWho(last).name.textContent||'You');
    row.title='Show this thread';row.setAttribute('aria-label','Collapsed thread: '+(t.anchor.general?'General comment':(t.origQuote||t.anchor.quote).slice(0,80))+'. '+n+(n===1?' reply':' replies')+'. Last: '+who+'. Show it');
    if(isUnread(t))row.appendChild(el('i','cdot'));
    row.appendChild(el('span','cq',t.anchor.general?'General comment':'“'+(t.origQuote||t.anchor.quote).replace(/\s+/g,' ')+'”'));
    var meta=el('span','cmeta',(n?n+(n===1?' reply':' replies')+' · ':'')+who+' · '+lt(last.at));row.appendChild(meta);
    var chev=el('span','cchev');chev.innerHTML='<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 6l4 4 4-4"/></svg>';row.appendChild(chev);
    row.onclick=function(e){e.stopPropagation();setCollapsed(t.id,false)};c.appendChild(row);return c}
  // "Collapse all" / "Expand all" in the comments header (next to the ? key help): one text button at a time, the useful one
  // (Collapse all while any thread is open, else Expand all), so the header row stays on one line in the narrow column
  var callCa=null,callEa=null;
  (function(){var k=$('#callxAt');if(!k)return;var g=el('span','callx');callCa=el('button','btn link cab','Collapse all');callEa=el('button','btn link cab','Expand all');callCa.type=callEa.type='button';
    callCa.title='Collapse every thread to one line';callEa.title='Show every thread in full';callCa.onclick=function(){setAll(true);callEa.focus({preventScroll:true})};callEa.onclick=function(){setAll(false);callCa.focus({preventScroll:true})};g.appendChild(callCa);g.appendChild(callEa);k.parentNode.insertBefore(g,k);callEa.hidden=true})();
  function updCallx(){if(!callCa)return;var any=visNow.some(function(t){return !isCollapsed(t.id)});callCa.hidden=!any||!visNow.length;callEa.hidden=any||!visNow.length}
  // ---------- end lane 3 thread panel ----------
