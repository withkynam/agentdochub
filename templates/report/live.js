  // ---------- live: keep the reader's place across an in-place reload (scroll, open details, drafts, selection) ----------
  var SKEY='rs:'+location.pathname;
  function saveState(){var st={y:scrollY,open:[],replies:{},active:active};
    $$('details',doc).forEach(function(d,i){if(d.open)st.open.push(i)});
    if(!composer.hidden&&pending){var ta=composer.querySelector('textarea');st.draft={anchor:pending,text:ta?ta.value:''}}
    $$('.th[data-t]',threadsEl).forEach(function(c){var ta=c.querySelector('.rin textarea');if(ta&&ta.value.trim())st.replies[c.dataset.t]=ta.value});
    var fe=document.activeElement;if(fe&&fe.tagName==='TEXTAREA'){var fc=fe.closest('.th[data-t]');st.focus=fe.closest('#composer')?'composer':fc?fc.dataset.t:null;st.caret=fe.selectionStart}
    var r=selInDoc();if(r){var o=selOffsets(r);if(o.ok)st.sel=makeAnchor(o.m.text,o.s,o.e,headingFor(o.m,o.s))}
    try{sessionStorage.setItem(SKEY,JSON.stringify(st))}catch(e){}return st}
  function restoreState(){var st;try{st=JSON.parse(sessionStorage.getItem(SKEY)||'null');sessionStorage.removeItem(SKEY)}catch(e){}if(!st)return;
    var ds=$$('details',doc);(st.open||[]).forEach(function(i){if(ds[i])ds[i].open=true});
    if(st.active){active=st.active;$$('.th',threadsEl).forEach(function(c){c.classList.toggle('act',c.dataset.t===st.active)})}
    Object.keys(st.replies||{}).forEach(function(id){var c=$('.th[data-t="'+id+'"]',threadsEl),ta=c&&c.querySelector('.rin textarea');if(ta){ta.value=st.replies[id];c.classList.add('drafting');ta.dispatchEvent(new Event('input'))}});
    if(st.draft){var top=0;openComposer(st.draft.anchor,top);var cta=composer.querySelector('textarea');if(cta){cta.value=st.draft.text;cta.dispatchEvent(new Event('input'))}
      var m=model(),r=findAnchor(m.text,st.draft.anchor,m.secs),mk=r&&wrap(r.start,r.end,{id:'draft',status:'open'});if(mk&&!sheet()){composer.style.top=Math.max(0,mk.getBoundingClientRect().top-margin.getBoundingClientRect().top)+'px'}}
    place();scrollTo(0,st.y||0);
    if(st.sel){var m2=model(),r2=findAnchor(m2.text,st.sel,m2.secs);if(r2){var a=locate(m2,r2.start),b=locate(m2,r2.end);if(a&&b){var rg=document.createRange();rg.setStart(a.n,a.o);rg.setEnd(b.n,b.o);getSelection().removeAllRanges();getSelection().addRange(rg);showBtn()}}}
    if(st.focus){var host=st.focus==='composer'?composer:$('.th[data-t="'+st.focus+'"]',threadsEl),t=host&&host.querySelector('textarea');
      if(t){t.focus({preventScroll:true});try{t.setSelectionRange(st.caret,st.caret)}catch(e){}}}}
  function locate(m,off){for(var i=0;i<m.nodes.length;i++){var s=m.starts[i],e=s+m.nodes[i].nodeValue.length;if(off>=s&&off<=e)return {n:m.nodes[i],o:off-s}}return null}
  function hubToast(t){try{if(window.parent!==window&&window.parent.__hubToast)window.parent.__hubToast(t)}catch(e){}}
  function refreshComments(){fetchClaude();fetch('comments').then(function(r){return r.json()}).then(function(d){d=clean(d);if(JSON.stringify(d)===JSON.stringify(state))return;
      var before={};state.threads.forEach(function(t){before[t.id]=t.messages.length});var msg='';
      d.threads.forEach(function(t){if(!(t.id in before))msg=msg||'New comment';else if(t.messages.length>before[t.id]){var o=ordered(),i=o.indexOf(t.id),lm=t.messages[t.messages.length-1];msg=msg||((lm&&lm.author==='claude'?'Claude replied on comment ':'New reply on comment ')+(i+1))}});
      state=d;var dr={},fe=document.activeElement,fid=null,car=0;$$('.th[data-t]',threadsEl).forEach(function(c){var ta=c.querySelector('.rin textarea');if(ta&&ta.value)dr[c.dataset.t]=ta.value;if(ta&&ta===fe){fid=c.dataset.t;car=ta.selectionStart}});
      render(true);Object.keys(dr).forEach(function(id){var c=$('.th[data-t="'+id+'"]',threadsEl),ta=c&&c.querySelector('.rin textarea');if(ta){ta.value=dr[id];c.classList.add('drafting');ta.dispatchEvent(new Event('input'))}});
      if(fid){var fc=$('.th[data-t="'+fid+'"]',threadsEl),ft=fc&&fc.querySelector('.rin textarea');if(ft){ft.focus({preventScroll:true});try{ft.setSelectionRange(car,car)}catch(e){}}}
      place();if(msg)hubToast(msg)}).catch(function(){})}
  window.__live={save:saveState,refresh:function(k){if(k==='comments')refreshComments();else if(k==='decisions'&&window.__decRefresh)window.__decRefresh();else if(k==='checklist'&&window.__clRefresh)window.__clRefresh();else if(k==='highlights'&&window.__hlRefresh)window.__hlRefresh()}};
  window.__placeCards=function(){place()};
  // Agent Session pill: "Your agent: <name>" after a personal pick, else the report's default (and whose it is).
  // Clicking it opens the picker (every session + "Use the report's default").
  var RUNAT=0,RUNL=''; // my last "Work runs in" pick: a status poll older than it must not paint it back
  window.__owner=function(o){if(o&&o.owner&&Date.now()-RUNAT<5000)o.run=RUNL;OWNER=o&&o.owner?o:null;var b=$('#ownerbar');if(!b)return;b.className='ownerbar has s-'+String((o&&o.status)||'none').split(' ')[0];
    if(!o||!o.owner){b.querySelector('.ol').textContent='Agent Session';b.querySelector('.on').textContent='none';b.querySelector('.os').textContent='· pick one';b.title='No agent session yet. Click to choose one.';forkPaint();return}
    b.querySelector('.ol').textContent=o.mine?'Your agent:':'Agent Session';b.querySelector('.on').textContent=o.owner;b.querySelector('.os').textContent=(!o.mine&&o.ownerPersonName?'('+o.ownerPersonName+'’s) ':'')+'· '+o.status;
    b.title=(o.mine?'Your agent session for this report: ':'This report\'s agent session: ')+o.owner+' ('+o.status+'). Click to choose another.';forkPaint()};
  // "Work runs in: [Main chat] [Subagent] [Fork]" (personal per report, op my-fork {on, mode}). One segmented choice;
  // the same one is built for the Edit popup (window.__runSeg) and, in hub.html, the Send panel.
  var RUN_TIP={direct:function(n){return 'Goes straight into '+n+'’s conversation.'},subagent:function(n){return n+' starts a helper; its chat gets one short line.'},fork:function(n){return 'A copy of '+n+' does the work in its own session.'},background:function(n){return 'A fresh session runs the work and reports back to '+n+' when done.'}};
  function curRun(){return OWNER&&['direct','subagent','fork','background'].indexOf(OWNER.run)>=0?OWNER.run:'direct'}
  // paint a .runmode group: the pick highlighted, tooltips with the agent's name; arrows move the pick (radio group)
  function paintSeg(g,m,name){$$('button',g).forEach(function(b){var on=b.dataset.m===m;b.setAttribute('aria-checked',on?'true':'false');b.tabIndex=on?0:-1;b.title=RUN_TIP[b.dataset.m](name||'the agent')})}
  function wireSeg(g,pick){g.addEventListener('keydown',function(e){var bs=$$('button',g),i=bs.indexOf(document.activeElement);if(i<0)return;var d=e.key==='ArrowRight'||e.key==='ArrowDown'?1:e.key==='ArrowLeft'||e.key==='ArrowUp'?-1:0;if(!d)return;e.preventDefault();var n=bs[(i+d+bs.length)%bs.length];n.focus({preventScroll:true});pick(n.dataset.m)});
    $$('button',g).forEach(function(b){b.onclick=function(){pick(b.dataset.m)}})}
  window.__runSeg=function(m,name,onPick){var g=document.createElement('span');g.className='runmode';g.setAttribute('role','radiogroup');g.setAttribute('aria-label','Work runs in');
    [['direct','Main chat'],['subagent','Subagent'],['fork','Fork'],['background','Background session']].forEach(function(x){var b=document.createElement('button');b.type='button';b.setAttribute('role','radio');b.dataset.m=x[0];b.textContent=x[1];g.appendChild(b)});
    paintSeg(g,m,name);wireSeg(g,function(k){paintSeg(g,k,name);if(onPick)onPick(k)});g._get=function(){var b=g.querySelector('[aria-checked="true"]');return b?b.dataset.m:'direct'};return g};
  function forkPaint(){var l=$('#runLine'),g=$('#runMode');if(!l)return;if(!OWNER||!OWNER.owner||!reportId()){l.hidden=true;return}l.hidden=false;paintSeg(g,curRun(),OWNER.owner)}
  window.__runMode=curRun;window.__ownerName=function(){return OWNER&&OWNER.owner||''};
  function setRun(mode){var id=reportId(),g=$('#runMode');if(!id||!OWNER||g.dataset.busy||mode===curRun())return;var was=OWNER.run;g.dataset.busy='1';OWNER.run=mode;RUNAT=Date.now();RUNL=mode;forkPaint();
    var back=function(msg){delete g.dataset.busy;RUNAT=0;OWNER.run=was;forkPaint();hubToast(msg)};
    fetch('../../hub',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({op:'my-fork',id:id,on:mode!=='direct',mode:mode})}).then(function(r){return r.json()}).then(function(d){if(d.error)return back('Not changed: '+d.error);delete g.dataset.busy;
      // re-read the status at once, so a poll that started before this change cannot paint the old setting back
      fetch('../../status').then(function(r){return r.json()}).then(function(s){var o=s&&s.reports&&s.reports[id];if(o)window.__owner(o)}).catch(function(){});
      hubToast(mode==='direct'?'Work goes straight into '+OWNER.owner+'’s chat':mode==='fork'?'Work for '+OWNER.owner+' now runs in a fork':mode==='background'?'Work for '+OWNER.owner+' now runs in a background session':'Work for '+OWNER.owner+' now runs in a subagent')}).catch(function(){back('Not changed: the hub did not answer')})}
  (function(){var g=$('#runMode');if(g)wireSeg(g,setRun)})();
  function reportId(){return (location.pathname.match(/\/r\/([^/]+)/)||[])[1]}
  var apick=null;function closePick(){if(apick){if(apick.__off)apick.__off();apick.remove();apick=null}}
  // fail = called when nothing was changed (the picker stays open and takes clicks again)
  function setMine(row,fail){var id=reportId();if(!id)return;fail=fail||function(){};
    fetch('../../hub',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({op:'my-agent',id:id,name:row?row.name:'',sessionId:row&&row.sessionId||undefined})}).then(function(r){return r.json()}).then(function(d){if(d.error){hubToast('Not changed: '+d.error);fail();return}
      closePick();AGENTS=null;if(row){window.__owner({owner:row.name,mine:true,status:row.status==='busy'?'working':row.status==='waiting'?'waiting for you':row.status==='interactive'?'idle':row.status,sessionId:row.sessionId});hubToast('@claude now goes to '+row.name+' (for you, on this report)')}
      else hubToast('Back to the report\'s default agent session');
      fetch('../../status').then(function(r){return r.json()}).then(function(s){var o=s&&s.reports&&s.reports[id];if(o)window.__owner(o)}).catch(function(){})})
      .catch(function(){hubToast('Not changed: the hub did not answer');fail()})}
  // ---------- Agent session picker: search box, groups Current / Running / Stopped, arrows + Enter, Esc ----------
  // Fuzzy match: every letter of q, in order. One unbroken run beats scattered letters; the start of a word beats
  // the middle. Returns null (no match) or {s: score, h: the matched positions, for the underline}.
  function fuzzy(q,name){var n=name.toLowerCase(),h=[],i=n.indexOf(q),k;if(!q)return {s:0,h:h};
    if(i>=0){for(k=0;k<q.length;k++)h.push(i+k);return {s:(i===0||/[^a-z0-9]/.test(n.charAt(i-1))?2000:1500)-i,h:h}}
    var p=0,gap=0;for(k=0;k<q.length;k++){var c=q.charAt(k);if(c===' ')continue;p=n.indexOf(c,p);if(p<0)return null;if(h.length)gap+=p-h[h.length-1]-1;h.push(p);p++}
    return {s:1000-gap*4-h[0],h:h}}
  function markName(em,name,h){var at=0,k=0;while(k<h.length){var s=h[k],e=s;while(k+1<h.length&&h[k+1]===e+1){e++;k++}k++;
      if(s>at)em.appendChild(document.createTextNode(name.slice(at,s)));em.appendChild(el('mark',null,name.slice(s,e+1)));at=e+1}
    if(at<name.length)em.appendChild(document.createTextNode(name.slice(at)))}
  // a row's state: short words (they fit a phone), plus what a tag does to a session that is not running
  var PSTATE={busy:['working'],waiting:['waiting for you'],idle:['idle'],interactive:['idle','terminal'],stopped:['stopped','a tag starts it'],'closed-restart':['closed','a tag reopens it'],closed:['closed','open it again']};
  function prank(s){return s in MRANK?MRANK[s]:5}
  function openPick(){var b=$('#ownerbar');if(!b)return;if(apick){closePick();return}
    var rows,items=[],sel=0,busy=false,fine=!window.matchMedia||matchMedia('(hover:hover) and (pointer:fine)').matches;
    var box=apick=el('div');box.id='agentpick';box.setAttribute('role','dialog');box.setAttribute('aria-label','Choose the agent session');
    var hd=el('div','aph','Who @claude, Send comments to agent and follow-ups go to (for you):'),x=el('button','apx','✕');x.type='button';x.title='Close';x.setAttribute('aria-label','Close');x.onclick=function(e){e.stopPropagation();closePick()};hd.appendChild(x);box.appendChild(hd);
    var q=el('input','apq');q.type='search';q.placeholder='Search sessions';q.autocomplete='off';q.spellcheck=false;q.setAttribute('enterkeyhint','go');
    q.setAttribute('role','combobox');q.setAttribute('aria-expanded','true');q.setAttribute('aria-controls','agentpick-list');q.setAttribute('aria-autocomplete','list');q.setAttribute('aria-label','Search sessions');box.appendChild(q);
    var lst=el('div','apl');lst.id='agentpick-list';lst.setAttribute('role','listbox');lst.setAttribute('aria-label','Agent sessions');box.appendChild(lst);
    var def=el('button','apo apd','Use the report’s default');def.type='button';def.id='agentpick-def';box.appendChild(def);
    document.body.appendChild(box);
    // under the pill, kept on screen; the list (not the page) scrolls inside what is left of the window.
    // Phone: a panel at the top of the screen, short enough to stay above the keyboard (it has its own ✕).
    function fit(){if(apick!==box)return;var r=b.getBoundingClientRect(),vv=window.visualViewport,vh=vv?vv.height:innerHeight,top=Math.max(8,Math.min(r.bottom+4,vh-328));
      if(innerWidth<=600){box.style.top='8px';box.style.left='8px';box.style.maxHeight=Math.max(200,Math.min(480,Math.round(vh*.58)))+'px';return}
      box.style.top=top+'px';box.style.left=Math.max(8,Math.min(r.left,innerWidth-box.offsetWidth-8))+'px';box.style.maxHeight=Math.max(160,Math.min(480,vh-top-8))+'px'}
    function setSel(i,scroll){if(!items.length){q.removeAttribute('aria-activedescendant');return}sel=(i+items.length)%items.length;
      items.forEach(function(o,k){o.classList.toggle('on',k===sel);o.setAttribute('aria-selected',k===sel?'true':'false')});var o=items[sel];q.setAttribute('aria-activedescendant',o.id);
      if(scroll&&o!==def){var lr=lst.getBoundingClientRect(),r=o.getBoundingClientRect(),hd=lst.querySelector('.apg'),pad=hd?hd.offsetHeight:0;
        if(r.top<lr.top+pad)lst.scrollTop-=lr.top+pad-r.top;else if(r.bottom>lr.bottom)lst.scrollTop+=r.bottom-lr.bottom;if(sel===0)lst.scrollTop=0}}
    function pick(row){if(busy)return;busy=true;box.classList.add('busy');setMine(row,function(){busy=false;box.classList.remove('busy')})}
    function note(t){lst.appendChild(el('div','apw',t))}
    function paint(){var s=q.value.trim().toLowerCase(),gs={cur:[],run:[],stop:[]},old=0;lst.innerHTML='';lst.scrollTop=0;items=[];
      if(rows===undefined)note('Loading sessions…');
      else if(!rows)note('Can’t load the sessions. Check that the hub is still running, then open this list again.');
      else{rows.forEach(function(a){var f=fuzzy(s,a.name);if(!f)return;
          if(!s&&a.status==='stopped'&&!a.isReportAgent&&Date.now()-(a.lastActive||0)>WEEK){old++;return}
          gs[a.isReportAgent?'cur':prank(a.status)<4?'run':'stop'].push({a:a,f:f})});
        [['cur','Current'],['run','Running'],['stop','Stopped']].forEach(function(g){var l=gs[g[0]];if(!l.length)return;
          l.sort(function(x,y){return y.f.s-x.f.s||prank(x.a.status)-prank(y.a.status)||(y.a.lastActive||0)-(x.a.lastActive||0)});
          var gh=el('div','apg',g[1]);gh.setAttribute('role','presentation');gh.dataset.g=g[0];if(g[0]!=='cur')gh.appendChild(el('span',null,String(l.length)));lst.appendChild(gh);
          l.forEach(function(x){var a=x.a,st=PSTATE[a.status]||[a.status],o=el('button','apo'+(a.isReportAgent?' cur':''));o.type='button';o.tabIndex=-1;o.id='agentpick-o'+items.length;o.setAttribute('role','option');o.dataset.g=g[0];
            o.appendChild(el('i','dot s-'+a.status));var em=el('em');markName(em,a.name,x.f.h);o.appendChild(em);
            var sp=el('span',null,st[0]);if(st[1])sp.appendChild(el('small',null,' · '+st[1]));o.appendChild(sp);o.title=a.name+' ('+stLabel(a.status)+')';o.onclick=function(){pick(a)};lst.appendChild(o);items.push(o)})});
        if(!items.length)note(s?'No session matches “'+q.value.trim()+'”.':'No agent sessions on this machine.');
        else if(old)note(old+' older stopped session'+(old>1?'s are':' is')+' hidden. Search to find '+(old>1?'them':'it')+'.')}
      // nothing to pick (loading, failed, no match): no row is lit, so Enter does nothing; ↓ still reaches the default
      items.push(def);if(items.length>1)setSel(0,false);else{sel=-1;def.classList.remove('on');def.setAttribute('aria-selected','false');q.removeAttribute('aria-activedescendant')}fit()}
    def.onclick=function(){pick(null)};
    q.addEventListener('input',paint);
    lst.addEventListener('mousemove',function(e){var o=e.target.closest&&e.target.closest('.apo'),i=items.indexOf(o);if(i>=0&&i!==sel)setSel(i,false)});
    def.addEventListener('mousemove',function(){if(items[sel]!==def)setSel(items.length-1,false)});
    // arrows move, Enter picks, Esc closes (and hands the focus back to the pill). Nothing leaks to the page's own keys.
    box.addEventListener('keydown',function(e){var k=e.key;
      if(k==='Escape'){e.preventDefault();e.stopPropagation();closePick();b.focus({preventScroll:true});return}
      if(k==='ArrowDown'||k==='ArrowUp'){e.preventDefault();e.stopPropagation();setSel(sel<0?(k==='ArrowDown'?0:items.length-1):sel+(k==='ArrowDown'?1:-1),true);return}
      if(k==='Enter'){e.stopPropagation();if(e.target===def)return;e.preventDefault();if(!e.isComposing&&items[sel])items[sel].click();return}
      e.stopPropagation()});
    var vv=window.visualViewport;addEventListener('resize',fit);if(vv)vv.addEventListener('resize',fit);
    box.__off=function(){removeEventListener('resize',fit);if(vv)vv.removeEventListener('resize',fit)};
    paint();if(fine)q.focus({preventScroll:true}); // a phone keeps its keyboard down until the search box is tapped
    loadAgents(true).then(function(r){if(apick!==box)return;rows=Array.isArray(r)?r:null;paint()})}
  (function(){var b=$('#ownerbar');if(!b)return;b.addEventListener('click',function(e){e.stopPropagation();openPick()});b.addEventListener('keydown',function(e){if(e.key==='Enter'||e.key===' '){e.preventDefault();openPick()}});
    document.addEventListener('click',function(e){if(apick&&!apick.contains(e.target))closePick()});document.addEventListener('keydown',function(e){if(e.key==='Escape')closePick()})})();
