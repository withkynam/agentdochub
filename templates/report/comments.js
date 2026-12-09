  // ---------- copy buttons on code blocks ----------
  $$('pre',doc).forEach(function(p){var b=document.createElement('button');b.type='button';b.className='copy';b.textContent='Copy';
    b.onclick=function(){var t=(p.querySelector('code')||p).innerText,done=function(){b.textContent='Copied';setTimeout(function(){b.textContent='Copy'},1200)};
      if(navigator.clipboard&&navigator.clipboard.writeText)navigator.clipboard.writeText(t).then(done,function(){fb(t);done()});else{fb(t);done()}};p.appendChild(b)});
  function fb(t){var ta=document.createElement('textarea');ta.value=t;ta.style.position='fixed';ta.style.opacity='0';document.body.appendChild(ta);ta.select();try{document.execCommand('copy')}catch(e){}ta.remove()}
  // ---------- comments ----------
  var served=/^https?:$/.test(location.protocol)||!!window.__hubServed; // __hubServed: the private shell's sandboxed frame (about:srcdoc)
  if(!served){$('#cnote').hidden=false;return}
  var margin=$('#margin'),threadsEl=$('#threads'),composer=$('#composer'),cbtn=$('#cbtn'),scrim=$('#scrim');
  margin.hidden=false;$('#cmtBtn').hidden=false;
  var marks={},state={threads:[]},editing=false,editingNow=function(){return !!threadsEl.querySelector('.editing')||$$('textarea',threadsEl).some(function(x){return x.value.trim()})},placed=false,pending=null,active=null;
  var sheet=function(){return innerWidth<=1100};
  // authors: every "who wrote it" colour and agent mark comes from the registry (report/authors.js). AU.stamp(el, thing) = colour this as its author.
  var AU=window.__authors;AU.mine=function(m){return isMine(m)};
  function openSheet(o,peek){margin.classList.toggle('open',o);scrim.classList.toggle('open',o);margin.classList.toggle('peek',!!(o&&peek));scrim.classList.toggle('peek',!!(o&&peek))}
  $('#cmtBtn').onclick=function(){if(sheet())openSheet(!margin.classList.contains('open'));else margin.scrollIntoView({block:'start'})};
  $('#closeSheet').onclick=function(){openSheet(false)};scrim.onclick=function(){openSheet(false)};
  var cf='open';try{cf=localStorage.getItem('cfilter:'+location.pathname)||'open'}catch(e){}
  if(['open','unread','resolved','all'].indexOf(cf)<0)cf='open'; // authorfilter: a saved "Updates" (that chip is gone) opens Open
  $$('#cfilter .chip').forEach(function(b){b.onclick=function(){cf=b.dataset.f;try{localStorage.setItem('cfilter:'+location.pathname,cf)}catch(e){}active=null;render(true);goFirst()}});
  // a chip, the comments count or a step from 0/N: centre the FIRST item's exact text and open its card (counter 1/N)
  function goFirst(){var o=ordered();if(!o.length)return;navKeep=sheet();focus(o[0],true);navKeep=false;var c=$('.th[data-t="'+o[0]+'"]',threadsEl);if(c&&sheet())c.scrollIntoView({block:'nearest'})}
  // update notes (kind 'update', the hub's "this section changed" notes): real comments (every filter); only the
  // Claude tone and the "Update" tag differ. They are Claude's, so the Claude avatar in the author filter shows them.
  function isNote(t){return t.kind==='update'}
  function inFilter(t){return byAuthor(t)&&(cf==='all'?true:cf==='resolved'?t.status==='resolved':cf==='unread'?isUnread(t):t.status==='open')}
  // ---------- authorfilter: the avatar grid above the chips (one per author with comments in this report) ----------
  // Click = show only that author's threads; several can be on (any of them); none on = everyone ("All").
  // A thread counts for an author who started it OR replied in it (Authors, report/authors.js). The chip counts, the
  // stepper, Resolve all and Collapse all then work on those threads only. Remembered per report in this browser.
  var AKEY='cauth:'+location.pathname,asel=[],alist=[],aeff=[],visNow=[],allP=[];try{asel=JSON.parse(localStorage.getItem(AKEY)||'[]')}catch(e){}if(!Array.isArray(asel))asel=[];
  function byAuthor(t){return AuthorFilter.match(t,aeff,isMine)}
  function setAuthors(keys){asel=keys;try{localStorage.setItem(AKEY,JSON.stringify(asel))}catch(e){}active=null;render(true);goFirst()}
  // what the grid shows for one author: {name, login, avatar, kind, label (short, for the "Showing" line), title (hover)}
  function authorFace(a){var n=a.n+(a.n===1?' thread':' threads');
    if(a.kind==='agent'){var nm=AU.label(a.agent)||a.agent,ses=[];a.agents.forEach(function(g){var s=nowName(g);if(s&&s!=='claude'&&ses.indexOf(s)<0)ses.push(s)});
      return {name:nm,agent:true,label:nm,title:nm+(ses.length?' · '+ses.slice(0,3).join(', ')+(ses.length>3?' +'+(ses.length-3)+' more':''):'')+' · '+n}}
    var w=a.who||{},b=a.by||{},lg=a.kind==='me'?(myP&&myP.login)||w.login:w.login,p=lg&&allP.filter(function(x){return x.login===lg})[0]||{};
    if(a.kind==='me'){var mn=(myP&&(myP.name||myP.login))||'You';return {name:mn,login:lg,avatar:(myP&&myP.avatar)||p.avatar,label:'You',title:(myP?mn+(lg&&mn!==lg?' (@'+lg+')':'')+' (you)':'You')+' · '+n}}
    var full=w.name||p.name||b.name||lg||'Teammate';return {name:full,login:lg,avatar:w.avatar||p.avatar,label:lg||full,title:full+(lg&&full!==lg?' (@'+lg+')':'')+' · '+n}}
  function drawAuthors(){var g=$('#cauthors');if(!g)return;g.hidden=!alist.length;if(!alist.length){g.innerHTML='';g.dataset.sig='';return}
    var faces={},ps=alist.map(function(a){var f=authorFace(a);f.key=a.key;f.sample=a.sample;faces[a.key]=f;return f}); /* sample: what AU.stamp colours the avatar by */
    // drawn again only when something it shows changed (the column re-renders often: a face must not blink, a hover must not drop)
    var sig=JSON.stringify([aeff,ps.map(function(p){return [p.key,p.title,p.avatar||'']})]);if(g.dataset.sig===sig)return;g.dataset.sig=sig;
    var had=document.activeElement&&g.contains(document.activeElement)?document.activeElement.dataset.login:null;g.innerHTML='';
    var all=el('button','pall'+(aeff.length?'':' on'),'All');all.type='button';all.dataset.login='';all.title='Show comments by everyone';all.setAttribute('aria-label',all.title);all.setAttribute('aria-pressed',String(!aeff.length));all.onclick=function(){if(aeff.length)setAuthors([])};
    var grid=PeopleGrid.grid(ps,{key:function(p){return p.key},on:function(p){return aeff.indexOf(p.key)>=0},title:function(p){return p.title},label:function(p){return (aeff.indexOf(p.key)>=0?'Showing comments by ':'Show only comments by ')+p.label},stamp:function(p){return p.sample},click:function(p){setAuthors(AuthorFilter.toggle(aeff,p.key))}});
    grid.insertBefore(all,grid.firstChild);g.appendChild(grid);
    if(aeff.length)g.appendChild(el('span','pwho',aeff.map(function(k){return faces[k].label}).join(' + ')));
    if(had!=null){var f=$$('button',g).filter(function(b){return b.dataset.login===had})[0];if(f)f.focus({preventScroll:true})}}
  // ---------- end authorfilter ----------
  function clean(d){return {threads:(d.threads||[]).filter(function(t){return t.status!=='deleted'}).map(function(t){var c={};for(var k in t)c[k]=t[k];c.messages=t.messages.filter(function(m){return !m.deleted});return c})}}
  function lt(iso){try{var p={};new Intl.DateTimeFormat('en-GB',{timeZone:TZN,day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}).formatToParts(new Date(iso)).forEach(function(x){p[x.type]=x.value});return p.day+'-'+p.month+' '+p.hour+':'+p.minute+TZL}catch(e){return ''}}
  function api(op){if(op&&NEXTFILES.length&&(op.op==='add'||op.op==='reply'))op.files=NEXTFILES; // attachments
    return fetch('comments',{method:op?'POST':'GET',headers:{'content-type':'application/json'},body:op?JSON.stringify(op):undefined}).then(function(r){return r.json()}).then(function(d){if(d.error)throw new Error(d.error);state=clean(d);render(true);return d}).catch(function(e){InlineUI.toast('Comment not saved: '+(/fetch|network|load failed/i.test(e.message)?'the hub is not answering':e.message)+'. Showing the saved comments again; copy your text and try again.',{err:true,ms:7000}); /* no-dialogs */fetch('comments').then(function(r){return r.json()}).then(function(d){state=clean(d);render(true)})})}
  // text model of the document (svg and heading "#" links excluded)
  // speed: the walk drops a whole left-out part (svg, list view, pop-up…) at its top element (one matches() per
  // element), instead of asking every text node for its ancestors (closest())
  var TN_SKIP='svg,.hl,.hero,.filter,script,style,.copy,.dstate,.blk-c,.cm-blk,.viz-out,#hlview,#hlpop,#srbar,#srres';
  function textNodes(){var out=[],w=document.createTreeWalker(doc,NodeFilter.SHOW_TEXT|NodeFilter.SHOW_ELEMENT,{acceptNode:function(n){return n.nodeType===3?NodeFilter.FILTER_ACCEPT:n.matches(TN_SKIP)?NodeFilter.FILTER_REJECT:NodeFilter.FILTER_SKIP}});while(w.nextNode())out.push(w.currentNode);return out}
  // speed: the text model is built once and kept until the document changes. Before, every question about a thread
  // or a highlight (is it on a highlight? in a decision? where is its text?) walked the whole report again: about
  // 80 walks for one switch to the Highlights list on a long report.
  //   mdirty()         our own code calls it right when it merges text nodes back (unmark, hunmark)
  //   wrap() / hwrap() split text nodes and write the new pieces into the kept model (the text itself never changes)
  //   the observer     drops the kept model after ANY other change inside the report (an edit, a live update, a chart)
  var mkeep=null;function mdirty(){mkeep=null}
  new MutationObserver(mdirty).observe(doc,{childList:true,subtree:true,characterData:true});
  // speed: while the page is idle, look up every thread's text once (also the resolved ones, which no list shows
  // yet). A quote that was reworded needs the slow fuzzy search; its answer is kept, so the first switch to the
  // Highlights or Decisions list does not pay for it.
  var warmT=0;function warmAnchors(){if(warmT)return;warmT=(window.requestIdleCallback||function(f){return setTimeout(f,300)})(function(){warmT=0;var m=model();state.threads.forEach(function(t){if(t.anchor&&!t.anchor.block)findAnchor(m.text,t.anchor,m.secs)})},{timeout:3000})}
  // a text node was split in two inside wrap()/hwrap(): keep the model's node list in step (i = index of the front part)
  function msplit(m,i,tail,at){m.nodes.splice(i+1,0,tail);m.starts.splice(i+1,0,m.starts[i]+at)}
  // where a heading starts in the text: the first kept text node that is not before it (binary search, not a full scan)
  function secStart(nodes,starts,len,h){var lo=0,hi=nodes.length;while(lo<hi){var mid=(lo+hi)>>1;if(h.compareDocumentPosition(nodes[mid])&Node.DOCUMENT_POSITION_PRECEDING)lo=mid+1;else hi=mid}return lo<nodes.length?starts[lo]:len}
  function model(){if(mkeep)return mkeep;var nodes=textNodes(),parts=[],starts=[],len=0;nodes.forEach(function(n){starts.push(len);parts.push(n.nodeValue);len+=n.nodeValue.length});var text=parts.join('');
    var secs=[];hs.forEach(function(h,i){var s=secStart(nodes,starts,len,h);secs.push({id:h.id,start:s,end:Infinity});if(i)secs[i-1].end=s});return (mkeep={nodes:nodes,starts:starts,text:text,secs:secs})}
  function offsetOf(nodes,starts,node,off){
    if(node.nodeType===3){var i=nodes.indexOf(node);return i<0?-1:starts[i]+off}
    var r=document.createRange();r.setStart(doc,0);r.setEnd(node,off);var pre=r.toString();
    // count only accepted text: walk nodes before the boundary
    var total=0;for(var k=0;k<nodes.length;k++){var c=r.comparePoint(nodes[k],0);if(c>0)break;total=starts[k]+(r.comparePoint(nodes[k],nodes[k].length)<=0?nodes[k].length:0)}return total}
  function headingFor(m,start){var id='';m.secs.forEach(function(s){if(s.start<=start)id=s.id});return id}
  function unmark(){$$('.cm-hit',doc).forEach(function(x){x.classList.remove('cm-hit')});$$('mark.cm',doc).forEach(function(mk){if(mk.classList.contains('cm-blk')){mk.remove();return}var p=mk.parentNode;while(mk.firstChild)p.insertBefore(mk.firstChild,mk);p.removeChild(mk);p.normalize()});mdirty()}
  function wrap(start,end,t,bg){var m=model(),first=null,tn=tone(t);
    for(var i=0;i<m.nodes.length;i++){var n=m.nodes[i],s=m.starts[i],e=s+n.nodeValue.length;if(e<=start||s>=end)continue;
      var a=Math.max(start,s)-s,b=Math.min(end,e)-s;if(a>0){n=n.splitText(a);b-=a;msplit(m,i,n,a);i++}if(b<n.nodeValue.length)msplit(m,i,n.splitText(b),b);
      var mk=document.createElement('mark');mk.className='cm'+(t.status==='resolved'?' res':'')+(bg?' bgn':'');AU.stamp(mk,t).removeAttribute('data-ak');mk.title=tn.title;mk.dataset.t=t.id;n.parentNode.insertBefore(mk,n);mk.appendChild(n);first=first||mk}
    if(first&&tn.ak){first.classList.add('cc');first.setAttribute('data-ak',tn.ak)} // the small agent mark: an agent wrote this note, or replied in this thread
    return first}
  // motion: the comment cards are rebuilt on every render; cards that moved slide, a new card slides in, a gone one slides out
  function render(force){if(!window.Motion||Motion.off()||(!force&&editingNow())){render0(force);return}
    Motion.list(threadsEl,'.th[data-t]',function(e){return e.dataset.t},function(){render0(force)},{enter:'translateX(18px)',exit:'translateX(18px)',host:margin})}
  function render0(force){
    if(!force&&editingNow())return;editing=false;unmark();var open=state.threads.filter(function(t){return t.status==='open'}).length;
    // the filter counts follow the ACTIVE view (a list view: only threads on its items); the top-bar Comments count stays report-wide
    // authorfilter: the authors of this report, and the saved choice among them; the chip counts are theirs only
    alist=AuthorFilter.list(state.threads,isMine);aeff=AuthorFilter.effective(asel,alist);
    $('#ccount').textContent=open;if(window.__fab)window.__fab(open);var cnt=AuthorFilter.counts(scoped(),aeff,isMine,isUnread);
    /* topbar: the Comments / Decisions / Highlights switch left this column */$$('#cfilter .chip').forEach(function(b){b.querySelector('b').textContent=cnt[b.dataset.f];b.classList.toggle('on',b.dataset.f===cf);b.setAttribute('aria-selected',b.dataset.f===cf)});
    threadsEl.innerHTML='';var vis=state.threads.filter(function(t){return inFilter(t)&&(!hview||inView(t))}); /* topbar: inView = on a highlight, or in a decision */
    visNow=vis;drawAuthors();
    // speed: the text model is read ONCE for all threads. Marking a thread only splits text nodes and wraps them
    // (block marks are outside the model), so the text and the section offsets stay the same during this loop;
    // wrap() still reads fresh nodes itself. Before: one full walk of the document per thread, just to search.
    var m=null,mdl=function(){return m||(m=model())};
    marks={};vis.forEach(function(t){if(t.anchor.general){marks[t.id]=true;return} /* newcomment: no anchor, never detached */var r=t.anchor.block?null:findAnchor(mdl().text,t.anchor,mdl().secs);marks[t.id]=t.anchor.block?(t.anchor.inner?vizMark(t):blockMark(t)):(r?wrap(r.start,r.end,t):null)});
    // open update notes keep their Claude-coloured anchor in the report under every filter but Resolved; a click shows the note
    if(!hview&&cf!=='resolved')state.threads.forEach(function(t){if(!isNote(t)||t.status!=='open'||vis.indexOf(t)>=0)return;var r=findAnchor(mdl().text,t.anchor,mdl().secs);if(r)wrap(r.start,r.end,t,true)});
    resolveBar(cf!=='resolved'?vis.filter(function(t){return t.status==='open'}):[]); // the open threads the current filter shows (authorfilter: of the selected authors)
    if(!vis.length)threadsEl.innerHTML='<div class="empty">'+(hview?(vkind==='decisions'?'No comments on decisions.':'No comments on highlights.'):aeff.length?'No '+(cf==='all'?'':cf+' ')+'comments by '+(aeff.length===1?'this author':'these authors')+'. Press All to see everyone’s.':cf==='open'||!state.threads.length?'Select any text in the report, then press Comment.':'Nothing here.')+'</div>';
    // comments whose text is gone after an edit: their own group at the top, so nothing is invisible
    var det=vis.filter(function(t){return !marks[t.id]&&!isNote(t)});
    if(det.length){var dh=el('div','sech dethead');dh.dataset.sec='__detached';dh.appendChild(el('span','sn',det.length+(det.length===1?' comment lost its place':' comments lost their place')));dh.appendChild(el('span','sc','Re-attach or resolve'));threadsEl.appendChild(dh);
      det.forEach(function(t){var c=card(t);c.dataset.sec='__detached';threadsEl.appendChild(c)})}
    var secOf=function(t){var k=t.anchor.headingId||'';return order.indexOf(k)>=0?k:''},order=hs.map(function(h){return h.id}),groups={};
    vis.forEach(function(t){if(marks[t.id]||isNote(t))(groups[secOf(t)]||(groups[secOf(t)]=[])).push(t)});
    if(groups[''])groups['']=groups[''].filter(function(t){return t.anchor.general}).concat(groups[''].filter(function(t){return !t.anchor.general})); // newcomment: general comments first
    [''].concat(order).forEach(function(sid){var g=groups[sid];if(!g)return;var h=sid&&document.getElementById(sid);
      var sh=el('div','sech');sh.dataset.sec=sid;sh.appendChild(el('span','sn',h?h.textContent.replace(/^#/,'').trim():'Top of the report'));sh.appendChild(el('span','sc','💬 '+g.length));
      sh.onclick=function(){if(h)h.scrollIntoView({block:'start',behavior:'smooth'})};threadsEl.appendChild(sh);
      g.forEach(function(t){var c=card(t);c.dataset.sec=sid;threadsEl.appendChild(c)})});
    $$('mark.cm',doc).forEach(function(mk){mk.onclick=function(){if(mk.classList.contains('bgn'))window.__focusThread(mk.dataset.t);else focus(mk.dataset.t,false)}});
    clampLong();if(xpId)renderPanel(); // lane 3: See more + keep an open thread panel current
    warmAnchors();
    updPos();updUnread();place();paintOutlineCounts(vis);
  }
  function paintOutlineCounts(vis){var by={};vis.forEach(function(t){var k=t.anchor.headingId||'';by[k]=(by[k]||0)+1});
    $$('a[data-id]',outline).forEach(function(a){var m=$('.ometa',a);if(!m)return;var c=$('.occ',m),n=by[a.dataset.id]||0;
      if(!n){if(c)c.remove();return}
      if(!c){c=document.createElement('span');c.className='occ';c.title='Show these comments';m.appendChild(c);c.addEventListener('click',function(e){e.preventDefault();e.stopPropagation();jumpToSection(a.dataset.id)})}
      c.textContent=' · 💬 '+n})}
  function jumpToSection(id){var h=$('.sech[data-sec="'+id+'"]',threadsEl),first=$('.th[data-sec="'+id+'"]',threadsEl);if(!first)return;
    if(sheet()){openSheet(true);(h||first).scrollIntoView({block:'start'})}else{var hd=document.getElementById(id);if(hd)hd.scrollIntoView({block:'start',behavior:'smooth'})}
    first.classList.add('flash');setTimeout(function(){first.classList.remove('flash')},1200)}
  // ---------- whole-block comments: charts, diagrams, images ----------
  function blocks(){var seen={},out=[];$$('figure.chart:not(.checklist):not(.decision),main.doc img',doc).forEach(function(b,i){
    var cap=b.tagName==='IMG'?(b.getAttribute('alt')||''):((b.querySelector('figcaption')||{}).textContent||'');cap=cap.trim();
    var kind=b.tagName==='IMG'?'image':(b.className.match(/chart-(\w+)/)||[0,'chart'])[1];
    var id=(kind+'-'+(cap||'n'+i)).toLowerCase().replace(/[^a-z0-9]+/g,'-').slice(0,60);if(seen[id])id+='-'+(++seen[id]);else seen[id]=1;
    out.push({el:b,id:id,cap:cap,kind:kind})});return out}
  function blockHost(b){if(b.tagName!=='IMG')return b;var p=b.parentNode;if(!p.classList.contains('blk-host')){var w=document.createElement('span');w.className='blk-host';w.style.display='inline-block';p.insertBefore(w,b);w.appendChild(b);p=w}return p}
  function blockMark(t){var bs=blocks(),b=bs.filter(function(x){return x.id===t.anchor.block})[0]||bs.filter(function(x){return x.cap&&x.cap===t.anchor.quote.replace(/^\[[^\]]*\]\s*/,'')})[0];if(!b)return null;
    var mk=document.createElement('mark');mk.className='cm cm-blk'+(t.status==='resolved'?' res':'');AU.stamp(mk,t);mk.title=tone(t).title;mk.dataset.t=t.id;mk.textContent='💬 '+t.messages.length;if(t.anchor.item)mk.textContent='💬 '+t.anchor.item;var h=blockHost(b.el),row=h.querySelector(':scope>.blk-badges');if(!row){row=document.createElement('span');row.className='blk-badges';h.insertBefore(row,h.firstChild)}row.appendChild(mk);return mk}
  function blockButtons(){blocks().forEach(function(b){var h=blockHost(b.el);if(h.querySelector(':scope>.blk-c'))return;var btn=el('button','blk-c','Comment');btn.type='button';btn.title='Comment on this '+b.kind;
    btn.onclick=function(e){e.stopPropagation();var m=model();var off=offsetOf(m.nodes,m.starts,h,0);
      openComposer({headingId:headingFor(m,off<0?0:off),quote:'['+b.kind+'] '+(b.cap||'untitled'),prefix:'',suffix:'',block:b.id},h.getBoundingClientRect().top)};h.appendChild(btn)})}
  function el(tag,cls,txt){var e=document.createElement(tag);if(cls)e.className=cls;if(txt!=null)e.textContent=txt;return e}
  function grow(ta){ta.style.height='auto';ta.style.height=Math.min(240,ta.scrollHeight+2)+'px'}
  function input(ph,onSend,sendLabel,onCancel,val){
    var w=el('div','rin'),ta=el('textarea');ta.rows=1;ta.placeholder=ph;ta.value=val||'';var row=el('div','row'),cn=el('button','btn','Cancel'),ok=el('button','btn pri',sendLabel);
    row.appendChild(cn);row.appendChild(ok);w.appendChild(ta);w.appendChild(row);
    var M=window.__media; // attachments (media.js): files ride on the op via M.take
    var sync=function(){grow(ta);row.style.display=(ta.value.trim()||onCancel||M&&(M.has(ta)||M.busy(ta)))?'flex':'none'};ta.oninput=function(){sync();place()};
    cn.onclick=function(){if(onCancel)onCancel();else{ta.value='';sync();ta.blur();place()}};
    ok.onclick=function(){var v=ta.value.trim();if(M&&M.busy(ta))return;if(v||M&&M.has(ta)){NEXTFILES=M?M.take(ta):[];onSend(v,ta._agent&&v.indexOf('@'+ta._agent)>=0?ta._agent:null);NEXTFILES=[]}};
    ta.onkeydown=function(e){if(e.key==='Enter'&&(e.metaKey||e.ctrlKey))ok.click();if(e.key==='Escape')cn.click()};
    if(M)M.attach(w,ta,place);mention(w,ta);w._ta=ta;setTimeout(sync,0);return w}
  var NEXTFILES=[]; // attachments: the files of the box being sent, added to its add/reply op in api()
  // ---------- @claude: mention autocomplete, chip overlay, waiting indicator ----------
  var OWNER=null,claudeMap={},cpoll=0,mbox=null,mta=null,mskip=0,AGENTS=null,mrows=[],msel=0;
  function tagged(v){return /(^|[^\w@])@claude\b/i.test(v||'')}
  // "@claude" is an alias of the report's agent session: shown as its (shortened) name, full name on hover
  function shortName(n){n=String(n||'');return n.length>28?n.slice(0,27)+'…':n}
  // to = the session this @claude went to when it was sent (message.target, set by the server); else the current one
  // chips: @claude (as the session's name), @<session>, @<person>, @/file (opens in VS Code), /skill -> suggest.js
  function mtext(v,to){return sgChips(v,to)}
  function ownerName(){if(OWNER)return Promise.resolve(OWNER);return fetch('../../status').then(function(r){return r.json()}).then(function(d){var id=(location.pathname.match(/\/r\/([^/]+)/)||[])[1],o=d&&d.reports&&d.reports[id];if(o&&o.owner)OWNER=o;return OWNER}).catch(function(){return null})}
  // the @ list: every local agent session (GET agents); the report's agent session first as "@claude — <name>"
  function loadAgents(fresh){return fetch('agents'+(fresh?'?fresh=1':'')).then(function(r){return r.ok?r.json():null}).then(function(d){if(Array.isArray(d))AGENTS=d;return AGENTS}).catch(function(){return AGENTS})}
  var MRANK={busy:0,waiting:1,idle:2,interactive:3,stopped:4},WEEK=7*864e5;
  function agentRows(q){q=(q||'').toLowerCase();var os=OWNER&&String(OWNER.status||''),all=AGENTS||(OWNER&&OWNER.owner?[{name:OWNER.owner,status:os==='working'?'busy':os==='waiting for you'?'waiting':os==='idle'?'idle':os==='stopped'?'stopped':'…',isReportAgent:true}]:[]),cl='claude'.indexOf(q)===0;
    return all.filter(function(a){var hit=q&&a.name.toLowerCase().indexOf(q)>=0;if(a.status==='stopped'&&!a.isReportAgent&&Date.now()-(a.lastActive||0)>WEEK&&!hit)return false;return cl||hit||(a.isReportAgent&&cl)})
      .sort(function(a,b){return (b.isReportAgent?1:0)-(a.isReportAgent?1:0)||(MRANK[a.status]||5)-(MRANK[b.status]||5)||(b.lastActive||0)-(a.lastActive||0)}).slice(0,30)}
  function stLabel(s){return s==='closed-restart'?'terminal session, closed — a tag reopens it in the background':s==='closed'?'interactive, closed — open it again':s==='stopped'?'stopped — a tag starts it':s==='waiting'?'waiting for you':s}
  function mention(w,ta){var mx=el('div','mx');w.insertBefore(mx,ta);w.classList.add('has-mx');
    // overlay marks every chip token (same ranges as the saved chips)
    function paint(){var cs=getComputedStyle(ta);['paddingTop','paddingRight','paddingBottom','paddingLeft','fontSize','fontFamily','lineHeight','letterSpacing','borderTopWidth','borderRightWidth','borderBottomWidth','borderLeftWidth','borderRadius'].forEach(function(k){mx.style[k]=cs[k]});mx.style.height=ta.offsetHeight+'px';mx.style.top=ta.offsetTop+'px';
      var v=ta.value,i=0;mx.textContent='';sgRanges(v).forEach(function(r){mx.appendChild(document.createTextNode(v.slice(i,r.s)));mx.appendChild(el('mark',null,r.val));i=r.e});mx.appendChild(document.createTextNode(v.slice(i)+' '));mx.scrollTop=ta.scrollTop}
    ta.addEventListener('input',function(){paint();sgInput(ta)});sgLoadNames();
    ta.addEventListener('scroll',function(){mx.scrollTop=ta.scrollTop});ta.addEventListener('blur',function(){setTimeout(function(){if(SG.ta===ta)sgClose()},150)});
    ta.addEventListener('keydown',function(e){
      if(sgKey(e,ta)){e.preventDefault();e.stopImmediatePropagation();return}
      if(e.key==='Backspace'&&ta.selectionStart===ta.selectionEnd){var p=ta.selectionStart,b=ta.value.slice(0,p),m=b.match(/(^|[^\w@])(@claude ?)$/i);if(m){e.preventDefault();var nb=b.slice(0,b.length-m[2].length);ta.value=nb+ta.value.slice(p);ta.setSelectionRange(nb.length,nb.length);ta.dispatchEvent(new Event('input'))}}},true);
    new ResizeObserver(paint).observe(ta);setTimeout(paint,0)}
  function waitText(p){if(p.via==='fork')return (p.background?'Working in a background session: ':'Working in a fork: ')+p.fork;if(p.subagent&&p.via==='socket')return 'A subagent of '+(p.owner||'the agent session')+' is working on this';if(p.subagent&&p.via==='queued'&&p.status!=='stopped')return 'Sent as a subagent task; it starts on '+(p.owner||'the agent session')+'’s next action';if(p.via==='queued'&&p.reason==='interactive session is closed')return (p.owner||'The agent session')+' was an interactive session and is closed. Open it again, and it will see this.';if(p.via==='queued')return p.status==='stopped'||p.status==='checking'||p.status==='no owner'?'Agent session is not running — it will see this when it starts':'Couldn\'t reach '+(p.owner||'the agent session')+'; it will see this when it next runs';return p.via==='starting'?'Starting agent session':p.via==='sending'?'Sending to Claude':'Claude is replying'}
  function waitEl(c,id){var old=c.querySelector(':scope>.cwait');if(old)old.remove();var p=claudeMap[id];if(!p)return;var q=p.via==='queued',w=el('div','cwait'+(q?' off':''));w.setAttribute('role','status');
    if(!q){var dt=el('span','dots');dt.appendChild(el('i'));dt.appendChild(el('i'));dt.appendChild(el('i'));w.appendChild(dt)}w.appendChild(el('span',null,waitText(p)+(q||p.via==='fork'?'':'…')));w.title=(p.via==='fork'?'A copy of '+p.owner+' with its history and tools. '+p.owner+'’s own chat is not touched.':p.owner?'Agent session: '+p.owner:'')+(p.reason?' ('+p.reason+')':'');
    if(p.forkFallback){w.classList.add('fbk');w.appendChild(el('span','fnote','Couldn’t run it in '+(p.background?'a background session':'a fork')+' ('+p.forkFallback+'), so it went to '+(p.owner||'the agent session')+' directly.'))}
    var rin=c.querySelector(':scope>.rin');if(rin)c.insertBefore(w,rin);else c.appendChild(w)}
  function fetchClaude(){return fetch('claude').then(function(r){return r.ok?r.json():{}}).then(function(d){if(!d||d.error)d={};var was=JSON.stringify(claudeMap);claudeMap=d;if(JSON.stringify(d)!==was){$$('.th[data-t]',threadsEl).forEach(function(c){waitEl(c,c.dataset.t)});place()}
      clearTimeout(cpoll);if(Object.keys(d).length)cpoll=setTimeout(fetchClaude,3000)}).catch(function(){})}
  window.__focusThread=function(id){if(!state.threads.some(function(t){return t.id===id}))return false;var ft=state.threads.filter(function(t){return t.id===id})[0];
    /* authorfilter: a thread the filters hide: drop the author choice first (for now, not saved), then the status chip */if(!inFilter(ft)){if(aeff.length&&!byAuthor(ft))asel=aeff=[];if(!inFilter(ft))cf='all';render(true)}
    focus(id,true);if(sheet())openSheet(true,true);var c=$('.th[data-t="'+id+'"]',threadsEl);if(c){if(sheet())setTimeout(function(){c.scrollIntoView({block:'nearest'})},60);c.classList.add('flash');setTimeout(function(){c.classList.remove('flash')},1400)}return true};
  var RKEY='cread:'+location.pathname,readMap=null;
  function rd(){if(readMap)return readMap;try{readMap=JSON.parse(localStorage.getItem(RKEY)||'null')}catch(e){}
    if(!readMap){readMap={};state.threads.forEach(function(t){readMap[t.id]=agentN(t)});saveRead()}return readMap}
  function saveRead(){try{localStorage.setItem(RKEY,JSON.stringify(readMap))}catch(e){}}
  function agentN(t){return t.messages.filter(function(m){return m.author==='claude'&&!m.deleted}).length}
  function isUnread(t){var m=rd();return t.status==='open'&&agentN(t)>(m[t.id]||0)}
  function markRead(id){var t=state.threads.filter(function(x){return x.id===id})[0];if(!t||!isUnread(t))return;rd()[id]=agentN(t);saveRead();
    var c=$('.th[data-t="'+id+'"]',threadsEl);if(c)c.classList.remove('unread');updUnread()}
  function unreadIds(){var o=ordered();return o.filter(function(id){var t=state.threads.filter(function(x){return x.id===id})[0];return t&&isUnread(t)})}
  function updUnread(){var b=$('#cfilter .chip[data-f="unread"] b');if(b)b.textContent=scoped().filter(byAuthor).filter(isUnread).length}
  function scoped(){return hview?state.threads.filter(inView):state.threads}
  // ---- reply session: "Claude · <session>" (team: "Claude · Alice's <session>"), truncated, full name in the tooltip,
  // with a status dot from /status (hub only; the single-report server has none, then no dot) ----
  // sesIds: sessionId -> CURRENT name (from /status). A reply / tag stores {name, sessionId}; it shows the id's
  // current name, so a /rename follows; an unknown id keeps the stored name.
  var sesState={},sesIds={},sesStates={},sesLoaded=false,forks={},kids={};/* forks: child session name -> the agent session it was made for; kids: name -> 'fork'|'background' */function nowName(g){return (g&&g.sessionId&&sesIds[g.sessionId])||(g&&g.name)||''}
  // a reply author's dot: the live state by session id (/status states), else by current name; before /status
  // answers it is neutral ('checking'), never red. Colours (mentions.css) match the Agent Session line.
  function dotState(sid,nm){var s=(sid&&sesStates[sid])||sesState[nm];return String(s||(sesLoaded?'stopped':'checking')).split(' ')[0]}
  function refreshDots(){$$('.who .adot[data-s]',threadsEl).forEach(function(x){x.className='adot s-'+dotState(x.dataset.sid,x.dataset.s)})}
  function loadSes(){fetch('/status').then(function(r){return r.ok?r.json():null}).then(function(d){if(!d||!d.sessions)return;sesState=d.sessions;sesStates=d.states||{};sesLoaded=true;
    var ids=d.ids||{},idch=JSON.stringify(ids)!==JSON.stringify(sesIds)||JSON.stringify(d.forks||{})!==JSON.stringify(forks);sesIds=ids;forks=d.forks||{};kids=d.children||{};
    if(idch)render();
    refreshDots()}).catch(function(){})} // always: render() is skipped while you type, the dots must still update
  loadSes();setInterval(function(){if(!document.hidden)loadSes()},20000);
  // the agent session a plain reply in thread t goes to (null = no agent reply yet -> human-only unless tagged)
  var noAgentFor={};
  function followAgent(t){var ms=t.messages.filter(function(m){return m.author==='claude'&&!m.deleted});if(!ms.length)return null;var g=ms[ms.length-1].agent,gn=nowName(g);return (gn&&gn!=='claude'?gn:null)||(OWNER&&OWNER.owner)||'the report\'s agent session'}
  // ---- human authors: "You" only for my own messages (team: message.by = the git user = /team/me); a teammate shows
  // their name + avatar (message.who from the server). No /team/me (single report, solo) -> every human message is "You". ----
  var meId=null;fetch('/team/me').then(function(r){return r.ok?r.json():null}).then(function(d){if(d&&(d.email||d.name)){meId=d;if(state.threads.some(function(t){return t.messages.some(function(m){return m.by})}))render(true)}}).catch(function(){});
  function isMine(m){if(!m.by||!meId)return true;var a=String(m.by.email||'').toLowerCase(),b=String(meId.email||'').toLowerCase();return a&&b?a===b:String(m.by.name||'')===String(meId.name||'')}
  // how a Claude reply was made, on the time line (never squeezed out by a long session name)
  function viaNote(m){if(m.author!=='claude'||!m.agent)return '';var nm=nowName(m.agent),fo=forks[nm];return m.agent.via==='background'||kids[nm]==='background'?' · background':fo?' · fork of '+fo:m.agent.via==='subagent'?' · subagent':''}
  // my GitHub face: /team/people lists me first with isMe (gh api user: login, name, avatar; cached by people.mjs).
  // Without it (no gh, offline) my messages keep "You" + "Y". A failed image falls back to the initials under it.
  var myP=null;fetch('/team/people').then(function(r){return r.ok?r.json():null}).then(function(d){var l=Array.isArray(d)?d:(d&&d.people)||[],p=l.filter(function(x){return x.isMe&&x.login})[0];allP=l; /* authorfilter: everyone's face for the author grid */if(p)myP=p;if(p||l.length)render(true)}).catch(function(){});
  function faceAv(cls,login,name,src){var av=el('span','av '+cls,String(name||login||'?').split(/\s+/).map(function(x){return x[0]||''}).join('').slice(0,2).toUpperCase());
    if(src){var im=document.createElement('img');im.src=src;im.alt='';im.width=im.height=28;im.onerror=function(){im.remove()};av.appendChild(im)}return av}
  function humanWho(m){if(isMine(m)){if(!myP)return {av:AU.stamp(el('span','av you','Y'),m),name:el('span','who you','You')};
      var n0=el('span','who you');n0.appendChild(document.createTextNode(myP.login));n0.appendChild(el('span','youm',' (you)'));n0.title=(myP.name&&myP.name!==myP.login?myP.name+' · ':'')+'@'+myP.login;
      return {av:AU.stamp(faceAv('mate you',myP.login,myP.name||myP.login,myP.avatar),m),name:n0}}
    var w=m.who||{},full=w.name||m.by.name||w.login||'Teammate',nm=w.login||full,av=AU.stamp(faceAv('mate',w.login,full,w.avatar),m);
    var n=el('span','who mate',nm);n.title=full+(w.login?' (@'+w.login+')':'');return {av:av,name:n}}
  function agentWho(m){var g=m.agent||{},cur=nowName(g),was=cur&&g.name&&cur!==g.name?g.name:'',nm=cur?(g.personName?g.personName+'’s '+cur:cur):'',w=AU.stamp(el('span','who claude'),m),AL=AU.label(m);
    if(cur){var dt=el('i','adot s-'+dotState(g.sessionId,cur));dt.dataset.s=cur;if(g.sessionId)dt.dataset.sid=g.sessionId;w.appendChild(dt)}
    // no session known: plain "Claude"; an inferred name says so in the tooltip; a renamed session says "was <old>"
    if(!cur){w.appendChild(el('span','cl',AL));w.title=AL+' (this reply did not record its agent session)';return w}
    w.appendChild(el('span','cl',AL+' ·'));var a=el('span','agn',nm);w.appendChild(a);var fo=forks[cur],sa=g.via==='subagent';w.title=AL+' · '+nm+(fo?' (fork of '+fo+')':sa?' (a background subagent of this session)':'')+(was?' (was '+was+')':'')+(g.inferred?' (inferred from '+(g.from||'the delivery record')+')':' (the agent session that wrote this reply)');return w}
  function card(t,full){if(!full&&isCollapsed(t.id))return collapsedCard(t); // lane 3: a collapsed thread is one compact row
    var c=AU.stamp(el('div','th'+(isNote(t)?' upd':'')+(isUnread(t)&&t.id!==active?' unread':'')+(t.status==='resolved'?' res':'')+(marks[t.id]?'':' orph')+(t.id===active?' act':'')),t);c.dataset.t=t.id;
    var hd=el('div','thh'),q=t.anchor.general?el('div','q gen','General comment'):el('div','q','“'+(marks[t.id]?t.anchor.quote:(t.origQuote||t.anchor.quote))+'”');q.onclick=function(){focus(t.id,true)};if(t.anchor.general)c.dataset.gen='1';
    if(isNote(t))q.insertBefore(el('span','utag','Update'),q.firstChild); // the only differences: this tag + the agent's colour
    if(!marks[t.id]){c.classList.add('detached');setTimeout(function(){var da=el('div','detacts');da.appendChild(el('span','dnote2','Its text changed or was removed.'));
      var ra=el('button','btn','Re-attach'),rv=el('button','btn','Resolve');ra.type=rv.type='button';ra.onclick=function(e){e.stopPropagation();startReattach(t)};rv.onclick=function(e){e.stopPropagation();api({op:'resolve',threadId:t.id})};
      da.appendChild(ra);da.appendChild(rv);c.insertBefore(da,hd.nextSibling);place();setTimeout(place,80)},0)}
    var rs=el('button','ib',t.status==='open'?'✓':'↺');rs.title=t.status==='open'?'Resolve':'Reopen';rs.setAttribute('aria-label',rs.title);
    rs.onclick=function(){api({op:t.status==='open'?'resolve':'reopen',threadId:t.id})};hd.appendChild(q);
    // lane 3: Expand = open this thread as a full panel in place of the column (icon only, tooltip + aria-label)
    var xb=el('button','ib xpb');xb.type='button';xb.title='Expand';xb.setAttribute('aria-label','Expand');xb.innerHTML='<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M9.5 2.5h4v4M13.5 2.5L9 7M6.5 13.5h-4v-4M2.5 13.5L7 9"/></svg>';xb.onclick=function(e){e.stopPropagation();expandThread(t.id)};hd.appendChild(xb);
    var cb=el('button','ib clb');cb.type='button';cb.title='Collapse';cb.setAttribute('aria-label','Collapse');cb.setAttribute('aria-expanded','true');cb.innerHTML='<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 10l4-4 4 4"/></svg>';cb.onclick=function(e){e.stopPropagation();setCollapsed(t.id,true)};hd.appendChild(cb);
    hd.appendChild(rs);c.appendChild(hd);
    t.messages.forEach(function(m){var d=el('div','msg'),h=el('div','mh');
      var hw=m.author==='claude'?null:humanWho(m),av=m.author==='claude'?AU.avatar(m):hw.av;h.appendChild(av);var nm=el('div','nm');nm.appendChild(m.author==='claude'?agentWho(m):hw.name);nm.appendChild(el('span','at',lt(m.at)+(m.edited?' · edited':'')+viaNote(m)));h.appendChild(nm);
      var mb=el('button','ib','⋯');mb.title='More';mb.setAttribute('aria-label','More');var menu=el('div','menu');menu.hidden=true;
      var eb=el('button','mi','Edit'),db=el('button','mi','Delete');menu.appendChild(eb);menu.appendChild(db);
      mb.onclick=function(e){e.stopPropagation();$$('.menu',threadsEl).forEach(function(x){if(x!==menu)x.hidden=true});menu.hidden=!menu.hidden};
      h.appendChild(mb);h.appendChild(menu);d.appendChild(h);var tx=mtext(m.text,m.target&&nowName(m.target));d.appendChild(tx);if(m.files&&m.files.length&&window.__media)d.appendChild(window.__media.thumbs(m.files)); // attachments
      if(m.note&&m.note.removed){var rb=el('button','btn link rmt','Show removed text'),bx=el('div','rmtext',m.note.removed);rb.type='button';bx.hidden=true;rb.setAttribute('aria-expanded','false'); // an update note's removed section
        rb.onclick=function(e){e.stopPropagation();bx.hidden=!bx.hidden;rb.textContent=bx.hidden?'Show removed text':'Hide removed text';rb.setAttribute('aria-expanded',bx.hidden?'false':'true');place()};d.appendChild(rb);d.appendChild(bx)}
      eb.onclick=function(){menu.hidden=true;var box=input('Edit…',function(v){api({op:'edit',threadId:t.id,messageId:m.id,text:v})},'Save',function(){box.replaceWith(tx);place()},m.text);box.classList.add('editing');tx.replaceWith(box);grow(box._ta);box._ta.focus({preventScroll:true});place()};
      // delete: the FIRST comment = the whole thread (inline confirm, then Undo); a reply = only that reply (Undo). All soft.
      db.onclick=function(){menu.hidden=true;var hlr=function(){if(window.__hlRefresh)window.__hlRefresh()};
        if(m!==t.messages[0]){api({op:'delete',threadId:t.id,messageId:m.id}).then(function(d){if(d)undoToast('Reply deleted',function(){api({op:'restore',threadId:t.id,messageId:m.id})})});return}
        var n=t.messages.length-1,old=c.querySelector('.delc');if(old)old.remove();
        // inlineui: the shared question card (templates/inline-ui.js); the thread card it is about gets the red outline
        var ck=InlineUI.card({title:n?'Delete this thread?':'Delete this comment?',detail:n?'Its '+n+' repl'+(n===1?'y goes':'ies go')+' with it. Undo brings everything back.':'',ok:'Delete',danger:true}),cf=ck.el,yb=ck.ok,nb2=ck.cancel;cf.classList.add('delc','editing');
        var shut=function(back){cf.remove();place();if(back&&db.isConnected){var mb=db.closest('.msg');mb=mb&&mb.querySelector('button[title="More"]');if(mb)mb.focus({preventScroll:true})}};
        c.insertBefore(cf,hd.nextSibling);c.classList.add('iui-target','iui-target-danger');place();nb2.focus({preventScroll:true});
        nb2.onclick=function(){shut(true)};cf.onkeydown=function(e){if(e.key==='Escape'){e.stopPropagation();shut(true)}};var cfRm=cf.remove.bind(cf);cf.remove=function(){cfRm();c.classList.remove('iui-target','iui-target-danger')};
        yb.onclick=function(){cf.remove();api({op:'delete',threadId:t.id}).then(function(d){if(!d)return;hlr();undoToast(n?'Thread deleted':'Comment deleted',function(){api({op:'restore',threadId:t.id}).then(hlr)})})}};
      c.appendChild(d)});
    waitEl(c,t.id);
    // chat-style follow-up: once an agent replied here, a plain reply goes to the agent of the LAST agent reply
    var fu=followAgent(t),noAg=!!noAgentFor[t.id];
    var rbox=input(fu&&!noAg?'Reply to Claude…':'Reply…',function(v,ag){var off=!!noAgentFor[t.id];api({op:'reply',threadId:t.id,text:v,author:'you',agent:ag||undefined,noAgent:off||undefined}).then(function(){if(tagged(v)||ag||(fu&&!off))fetchClaude()})},'Reply');
    if(fu){var fl=el('div','fuline'+(noAg?' off':''));fl.appendChild(el('span','fut',noAg?'Note only · not sent to Claude · '+shortName(fu):'Replying to Claude · '+shortName(fu)));fl.title=noAg?'This reply stays in the thread only':'Your reply goes to the agent session '+fu+' (the last one that answered here)';
      var tg=el('button','fubtn',noAg?'Send to agent':'Don\'t send to agent');tg.type='button';tg.setAttribute('aria-pressed',noAg?'true':'false');
      tg.onclick=function(e){e.stopPropagation();noAgentFor[t.id]=!noAgentFor[t.id];var on=noAgentFor[t.id];fl.classList.toggle('off',on);fl.firstChild.textContent=on?'Note only · not sent to Claude · '+shortName(fu):'Replying to Claude · '+shortName(fu);tg.textContent=on?'Send to agent':'Don\'t send to agent';tg.setAttribute('aria-pressed',on?'true':'false');rbox._ta.placeholder=on?'Reply…':'Reply to Claude…'};
      fl.appendChild(tg);c.appendChild(fl)}
    c.appendChild(rbox);
    rbox._ta.addEventListener('input',function(){c.classList.toggle('drafting',!!rbox._ta.value.trim())});
    var rl=el('button','rlink','Reply…');rl.type='button';rl.onclick=function(e){e.stopPropagation();focus(t.id,false);rbox._ta.focus({preventScroll:true})};c.appendChild(rl);
    c.addEventListener('click',function(e){if(/BUTTON|TEXTAREA/.test(e.target.tagName)||e.target.closest('.q'))return;if(sheet()){focus(t.id,false);var ta=c.querySelector('.rin textarea');if(ta)setTimeout(function(){ta.focus({preventScroll:true});c.scrollIntoView({block:'nearest'})},50)}else focus(t.id,true)});
    return c}
  // detached comments first (they sit at the top of the column), then marks in page order
  function ordered(){var seen={},out=$$('.th.detached',threadsEl).concat($$('.th[data-gen]',threadsEl)).map(function(c){seen[c.dataset.t]=1;return c.dataset.t});$$('mark.cm:not(.bgn)',doc).forEach(function(m){if(!seen[m.dataset.t]){seen[m.dataset.t]=1;out.push(m.dataset.t)}});return out}
  // ---------- update notes + who wrote an anchor ----------
  // tone(t): the anchor's hover text "<who> · <session name>" and ak = the last agent that wrote in the thread (its
  //   small mark follows the anchor). The colours are not chosen here: AU.stamp(el, t) reads the registry (report/authors.js).
  //   Session names follow renames (nowName).
  function tone(t){var f=t.messages[0]||{},cl=t.messages.filter(function(m){return m.author==='claude'}),ak=AU.lastAgent(t),ses=cl.length?nowName(cl[cl.length-1].agent):'',rep=cl.length?' · '+AU.label(ak)+' replied'+(ses?' · '+ses:''):'';
    if(f.author==='claude')return {ak:ak,title:AU.label(f)+(ses?' · '+ses:'')+(isNote(t)?' · update note':'')};
    if(!isMine(f)){var w=f.who||{},nm=w.name||(f.by&&f.by.name)||w.login||'Teammate';return {ak:ak,title:nm+rep}}
    return {ak:ak,title:'You'+rep}}
  // "Resolve all" for the current filter (Open, Unread or All, of the selected authors): ask inline first ("Resolve 9 comments?"), then one
  // op for exactly those threads, then "17 resolved · Undo" (reopens exactly those). The trigger is a text button in the
  // stepper row, left of "Collapse all" (inside its .callx group), hidden when nothing in the filter is open. The ask is
  // the shared InlineUI.confirm (same as Delete thread: Resolve / Cancel, Esc cancels) in place of that row.
  var rbBtn=null,rbList=[];
  function resolveBar(list){rbList=list;
    if(!rbBtn){rbBtn=el('button','btn link cab rball','Resolve all');rbBtn.type='button';rbBtn.title='Resolve every open thread in this filter';
      rbBtn.onclick=function(e){e.stopPropagation();var l=rbList.slice(),n=l.length,ids=l.map(function(t){return t.id}),noun='comments';if(!n)return;
        var row=$('#callxAt').parentNode;
        InlineUI.confirm(row,{text:'Resolve '+n+' '+noun+'?',ok:'Resolve'}).then(function(yes){if(!yes)return;
          api({op:'resolve-many',ids:ids}).then(function(d){if(d)InlineUI.toast(n+' resolved',{undo:function(){api({op:'reopen-many',ids:ids})}})})})}}
    var grp=$('.callx');if(grp&&rbBtn.parentNode!==grp)grp.insertBefore(rbBtn,grp.firstChild);
    var n=list.length;rbBtn.hidden=!n;rbBtn.setAttribute('aria-label','Resolve all '+n+' comments')}
  // ---------- end update notes ----------
  // stepper-wrap: count after the two buttons; the buttons never grey out at the ends, they wrap around (last -> first, first -> last); off only when there is nothing to step through
  function updPos(){var o=ordered(),i=o.indexOf(active);$('#cpos').textContent=(i<0?0:i+1)+' / '+o.length;var p=$('#cprev'),n=$('#cnext');if(p)p.disabled=!o.length;if(n)n.disabled=!o.length}
  var navKeep=false;function step(d){var o=ordered();if(!o.length)return;var i=o.indexOf(active),j=i<0?(d>0?0:o.length-1):(i+d+o.length)%o.length;if(j===i)return;navKeep=true;setTimeout(function(){navKeep=false},0);i=j;focus(o[i],true);if(sheet())openSheet(true,true);var c=$('.th[data-t="'+o[i]+'"]',threadsEl);if(c&&sheet())c.scrollIntoView({block:'nearest'})}
  var fab=document.createElement('button');fab.id='cfab';fab.type='button';fab.title='Comments';fab.innerHTML='💬 <b>0</b>';fab.onclick=function(){openSheet(true)};document.body.appendChild(fab);
  window.__fab=function(n){fab.querySelector('b').textContent=n};
  /* no keyboard-shortcut help for now (user, 09-12-26): the "?" button and its panel are gone; the keys themselves still work */
  document.addEventListener('keydown',function(e){if(e.key==='Escape'&&outline.classList.contains('show')&&document.documentElement.classList.contains('ol-hover'))outline.classList.remove('show')});
  $('#cprev').onclick=function(){step(-1)};$('#cnext').onclick=function(){step(1)};
  document.addEventListener('keydown',function(e){var tg=e.target.tagName;if(tg==='TEXTAREA'||tg==='INPUT'||e.metaKey||e.ctrlKey)return;
    if((e.altKey&&e.key==='ArrowDown')||(!e.altKey&&e.key==='j')){e.preventDefault();step(1)}else if((e.altKey&&e.key==='ArrowUp')||(!e.altKey&&e.key==='k')){e.preventDefault();step(-1)}});
  function focus(id,scroll){active=id;markRead(id);updPos();$$('.th',threadsEl).forEach(function(c){c.classList.toggle('act',c.dataset.t===id)});
    var mk=$$('mark.cm',doc).filter(function(m){return m.dataset.t===id});
    if(scroll&&mk[0]){openTo(mk[0]);place();if(sheet()&&!navKeep)openSheet(false);if(sheet()&&navKeep){var at=visibleAnchor(mk[0]).closest('figure,p,li,td,h2,h3,h4,img')||mk[0];scrollTo({top:Math.max(0,at.getBoundingClientRect().top+scrollY-innerHeight*0.18),behavior:'smooth'})}else mk[0].scrollIntoView({block:'center',behavior:'smooth'});mk.forEach(function(m){m.classList.add('flash')});setTimeout(function(){mk.forEach(function(m){m.classList.remove('flash')})},1400)}
    if(!scroll||!mk[0]){if(sheet())openSheet(true);var c=$('.th[data-t="'+id+'"]',threadsEl);if(c&&sheet())c.scrollIntoView({block:'nearest'})} // detached: no mark, show its card
    if(scroll&&!sheet())setTimeout(function(){place();var c=$('.th[data-t="'+id+'"]',threadsEl);if(c){var r=c.getBoundingClientRect();if(r.top<60||r.bottom>innerHeight)scrollBy({top:r.top-innerHeight/3,behavior:'smooth'})}},450);
    place()}
  // align cards to their anchors (desktop margin only)
  function place(){placed=true;if(sheet()||hview){$$('.th,.sech',threadsEl).forEach(function(c){c.style.top=''});threadsEl.style.height='';return}
    var base=threadsEl.getBoundingClientRect().top+scrollY,y=0,cards=$$('.th',threadsEl),min={};
    var items=cards.map(function(c){var mk=$('mark.cm[data-t="'+c.dataset.t+'"]',doc),at=mk&&visibleAnchor(mk),w=at?at.getBoundingClientRect().top+scrollY-base:(c.dataset.sec==='__detached'?-1:c.dataset.gen?-1e5:1e9);var k=c.dataset.sec||'';if(!(k in min)||w<min[k])min[k]=w;return {c:c,want:w,sec:k}});
    // a section header sits right above the first card of its section; its cards keep their own order
    $$('.sech',threadsEl).forEach(function(h){var k=h.dataset.sec||'';items.push({c:h,want:(k in min?min[k]:1e9)-0.5,sec:k,head:1})});
    items.sort(function(a,b){return a.want-b.want}).forEach(function(o){var top=Math.max(o.want>=1e9?y:o.head?o.want-28:o.want,y),was=parseFloat(o.c.style.top);o.c.style.top=top+'px';
      /* motion: a card that moved slides from its old top with a transform (was: transition:top) */if(window.Motion&&!Motion.off()&&was===was&&Math.abs(was-top)>1)Motion.anim(o.c,[{transform:'translateY('+(was-top)+'px)'},{transform:'none'}],{name:'place',composite:'add'});y=top+o.c.offsetHeight+(o.head?4:10)});
    threadsEl.style.height=y+'px'}
  // the element that is really on screen for a mark: itself, or the summary of the outermost closed <details>
  function visibleAnchor(mk){var a=mk,d=mk.parentNode;while(d&&d!==doc){if(d.tagName==='DETAILS'&&!d.open)a=d.querySelector('summary')||d;d=d.parentNode}return a}
  function openTo(mk){var d=mk.parentNode;while(d&&d!==doc){if(d.tagName==='DETAILS'&&!d.open)d.open=true;d=d.parentNode}}
  var pq=0;function placeSoon(){if(!pq)pq=requestAnimationFrame(function(){pq=0;place()})}
  addEventListener('resize',placeSoon);
  doc.addEventListener('toggle',placeSoon,true);
  doc.addEventListener('scroll',placeSoon,true);
  if(window.ResizeObserver)new ResizeObserver(placeSoon).observe(doc);
  // selection -> floating button -> composer
  function selInDoc(){var s=getSelection();if(!s.rangeCount||s.isCollapsed)return null;var r=s.getRangeAt(0);if(!doc.contains(r.commonAncestorContainer))return null;if(!r.toString().trim())return null;return r}
  function showBtn(){var r=selInDoc();if(!r&&window.__nodeSel)return;if(r)window.__nodeSel=null;if(!r||!(selOffsets(r).ok||vizSel(r))){cbtn.style.display='none';if(!(r&&window.__hlSel&&window.__hlSel(r)))return}var b=r.getBoundingClientRect();window.__selRect={left:b.left+scrollX,right:b.right+scrollX,top:b.top+scrollY,bottom:b.bottom+scrollY,vtop:b.top};cbtn.style.display='block';
    cbtn.style.top=(b.bottom+scrollY+8)+'px';cbtn.style.left=Math.min(innerWidth-110,Math.max(8,b.left+scrollX+b.width/2-45))+'px'}
  document.addEventListener('click',function(e){if(!e.target.closest('.menu,.ib'))$$('.menu',threadsEl).forEach(function(x){x.hidden=true})});document.addEventListener('mouseup',function(){setTimeout(showBtn,0)});document.addEventListener('selectionchange',function(){if(!selInDoc()){if(!window.__nodeSel)cbtn.style.display='none'}else if(matchMedia('(pointer:coarse)').matches)showBtn()});
  cbtn.addEventListener('mousedown',function(e){e.preventDefault()});
  // a selection inside a Mermaid/Vega drawing: anchor = block id + element key (node id or label) + the quoted text
  function vizSel(r){var c=r.commonAncestorContainer;c=c.nodeType===3?c.parentNode:c;var out=c.closest&&c.closest('.viz-out');if(!out)return null;
    var txt=r.toString().replace(/\s+/g,' ').trim();if(!txt)return null;var host=out.parentNode,b=blocks().filter(function(x){return x.el===host})[0];if(!b)return null;
    var node=c.closest('.node,.cluster,.edgeLabel,g.mark-text,g.role-axis-label,g.role-legend-label,text'),key=elemKey(node)||txt.slice(0,60);
    return {b:b,host:host,quote:txt,item:key}}
  function elemKey(n){if(!n)return '';var g=n.closest('.node');if(g&&g.id){var m=g.id.match(/-([ngt]\d+)-\d+$/);if(m)return m[1]}var t=(n.textContent||'').replace(/\s+/g,' ').trim();return t.slice(0,60)}
  function vizFind(host,t){var out=host.querySelector(':scope>.viz-out');if(!out)return null;var a=t.anchor,hit=null;
    if(/^[ngt]\d+$/.test(a.item||''))hit=$$('.node',out).filter(function(g){return new RegExp('-'+a.item+'-\\d+$').test(g.id)})[0]||null;
    if(!hit){var q=(a.quote||'').replace(/\s+/g,' ').trim();$$('text,span,p,div',out).some(function(e){if(e.children.length&&e.tagName!=='text')return false;var tx=(e.textContent||'').replace(/\s+/g,' ');if(q&&tx.indexOf(q)>=0){hit=e.closest('.node,.cluster')||e;return true}return false})}
    return hit}
  function vizMark(t){var bs=blocks(),b=bs.filter(function(x){return x.id===t.anchor.block})[0];if(!b)return null;
    var mk=document.createElement('mark');mk.className='cm cm-blk'+(t.status==='resolved'?' res':'');AU.stamp(mk,t);mk.title=tone(t).title;mk.dataset.t=t.id;mk.textContent='💬 “'+(t.anchor.quote.length>28?t.anchor.quote.slice(0,27)+'…':t.anchor.quote)+'”';
    var h=blockHost(b.el),row=h.querySelector(':scope>.blk-badges');if(!row){row=document.createElement('span');row.className='blk-badges';h.insertBefore(row,h.firstChild)}row.appendChild(mk);
    var hit=vizFind(b.el,t);if(hit){hit.classList.add('cm-hit');hit.setAttribute('data-t',t.id);hit.addEventListener('click',function(e){e.stopPropagation();focus(t.id,false)})}
    return mk}
  function vizRehilite(){$$('.cm-hit',doc).forEach(function(x){x.classList.remove('cm-hit')});state.threads.forEach(function(t){if(t.anchor.block&&t.anchor.inner&&(marks[t.id]||null)){var b=blocks().filter(function(x){return x.id===t.anchor.block})[0];var hit=b&&vizFind(b.el,t);if(hit){hit.classList.add('cm-hit');hit.setAttribute('data-t',t.id)}}})}
  window.__vizRendered=function(){if(typeof state!=='undefined')vizRehilite();if(window.__hlViz)window.__hlViz();place()};
  function selOffsets(r){var m=model(),s=offsetOf(m.nodes,m.starts,r.startContainer,r.startOffset),e=offsetOf(m.nodes,m.starts,r.endContainer,r.endOffset);return {m:m,s:s,e:e,ok:s>=0&&e>s&&m.text.slice(s,e).trim().length>0}}
  cbtn.onclick=function(){var r=selInDoc();if(!r&&window.__nodeSel){var ns=window.__nodeSel;cbtn.style.display='none';window.__commentItem(ns.host,ns.label,ns.key);return}if(!r)return;var ls=window.__hlSel&&window.__hlSel(r);if(ls){var lt0=r.getBoundingClientRect().top;cbtn.style.display='none';getSelection().removeAllRanges();openComposer(ls,lt0);return}var vz=vizSel(r);
    if(vz){var m=model(),off=offsetOf(m.nodes,m.starts,blockHost(vz.b.el),0),top=r.getBoundingClientRect().top;cbtn.style.display='none';getSelection().removeAllRanges();
      openComposer({headingId:headingFor(m,off<0?0:off),quote:vz.quote,prefix:'',suffix:'',block:vz.b.id,item:vz.item,inner:1},top);return}
    var o=selOffsets(r);
    if(!o.ok){cbtn.style.display='none';return}var selTop=r.getBoundingClientRect().top;cbtn.style.display='none';getSelection().removeAllRanges();
    openComposer(makeAnchor(o.m.text,o.s,o.e,headingFor(o.m,o.s)),selTop)};
  // ---- Re-attach a detached comment: a bar asks for the new text; the last selection in the report is used ----
  var rab=null,raSel=null;
  function selAnchorNow(){var r=selInDoc();if(!r)return null;var vz=vizSel(r);if(vz){var m=model(),off=offsetOf(m.nodes,m.starts,blockHost(vz.b.el),0);return {headingId:headingFor(m,off<0?0:off),quote:vz.quote,prefix:'',suffix:'',block:vz.b.id,item:vz.item,inner:1}}
    var o=selOffsets(r);return o.ok?makeAnchor(o.m.text,o.s,o.e,headingFor(o.m,o.s)):null}
  document.addEventListener('selectionchange',function(){if(rab){var a=selAnchorNow();if(a){raSel=a;rab.querySelector('.ram').textContent='Attach to “'+(a.quote.length>40?a.quote.slice(0,39)+'…':a.quote)+'”?';rab.classList.remove('err')}}});
  function endReattach(){if(rab){rab.remove();rab=null;raSel=null}}
  function startReattach(t){endReattach();if(sheet())openSheet(false);raSel=null;rab=el('div');rab.id='rabar';rab.setAttribute('role','status');
    var q=t.origQuote||t.anchor.quote;rab.appendChild(el('span','ram','Select the new text for “'+(q.length>40?q.slice(0,39)+'…':q)+'” in the report, then press Attach here.'));
    var ok=el('button','btn pri','Attach here'),cn=el('button','btn','Cancel');ok.type=cn.type='button';rab.appendChild(ok);rab.appendChild(cn);
    rab.addEventListener('mousedown',function(e){e.preventDefault()});cn.onclick=endReattach;
    ok.onclick=function(){var a=selAnchorNow()||raSel;if(!a){rab.classList.add('err');rab.querySelector('.ram').textContent='Select some text in the report first, then press Attach here.';return}
      endReattach();getSelection().removeAllRanges();api({op:'reanchor',threadId:t.id,anchor:a}).then(function(d){if(d)setTimeout(function(){focus(t.id,true)},50)})};
    document.body.appendChild(rab)}
  document.addEventListener('keydown',function(e){if(e.key==='Escape'&&rab)endReattach()});
  // While the new-comment box is open, the text it is about stays marked in the report (dashed, like an anchor-to-be):
  // the browser drops the selection as soon as the box takes focus. Text: a CSS highlight (no DOM change, so other
  // anchors never move). A block / diagram anchor: an outline on the block. Cleared on Comment, Cancel or Esc.
  function pendingMark(a){
    $$('.cm-pend-blk',doc).forEach(function(x){x.classList.remove('cm-pend-blk')});
    var hl=window.CSS&&CSS.highlights&&typeof Highlight==='function';if(hl)CSS.highlights.delete('cm-pending');
    if(!a||a.general)return;
    try{if(a.block){var b=blocks().filter(function(x){return x.id===a.block})[0];if(b)blockHost(b.el).classList.add('cm-pend-blk');return}
      if(!hl)return;var m=model(),r=findAnchor(m.text,a,m.secs);if(!r)return;var s=locate(m,r.start),e=locate(m,r.end);if(!s||!e)return;
      var rg=document.createRange();rg.setStart(s.n,s.o);rg.setEnd(e.n,e.o);CSS.highlights.set('cm-pending',new Highlight(rg))}catch(err){}}
  window.__pendingMark=pendingMark;
  // newcomment: "+ New Comment" = the same composer (attachments, image paste, @ tag) with NO anchor: no quote, no mark
  var ncb=$('#newCmt');if(ncb)ncb.onclick=function(e){e.stopPropagation();getSelection().removeAllRanges();cbtn.style.display='none';if(hview&&window.__viewClose)window.__viewClose(true);
    if(cf!=='open'&&cf!=='all'){var ch=$('#cfilter .chip[data-f="all"]');if(ch)ch.click()}
    openComposer({general:1,headingId:'',quote:'',prefix:'',suffix:''},threadsEl.getBoundingClientRect().top)};
  function openComposer(anchor,selTop){pending=anchor;pendingMark(anchor);
    composer.hidden=false;composer.innerHTML='';var c=el('div','th act newc');c.style.position='static';c.appendChild(pending.general?el('div','q gen','General comment'):el('div','q','“'+pending.quote+'”'));
    var who=el('div','mh');who.appendChild(el('span','av you','Y'));var nm=el('div','nm');nm.appendChild(el('span','who you','You'));who.appendChild(nm);c.appendChild(who);composer.appendChild(c);
    if(sheet()){composer.style.cssText='';openSheet(true)}else{var mt=margin.getBoundingClientRect().top;composer.style.cssText='position:absolute;left:0;right:0;z-index:6;top:'+Math.max(0,selTop-mt)+'px'}
    var sess=OWNER&&OWNER.owner?'@'+shortName(OWNER.owner):'@claude';
    var box=input('Add a comment… Tag '+sess+' to get a reply',function(v,ag){composer.hidden=true;api({op:'add',anchor:pending,text:v,author:'you',agent:ag||undefined}).then(function(){pendingMark(null);if(tagged(v)||ag)fetchClaude()})},'Comment',function(){composer.hidden=true;pendingMark(null);place()});c.appendChild(box);var hint=el('div','hint','Tag '+sess+' to get a reply (type @).');c.appendChild(hint);box._ta.focus({preventScroll:true})}
