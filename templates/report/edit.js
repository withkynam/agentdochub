  // ---------- lane 8: Edit with the agent (selection -> Edit -> prompt box -> your agent session edits report.md) ----------
  (function(){
    var ED={jobs:[],versions:[],agent:null,running:null},comp=null,cards={},flashed={},etoast=null,ttimer=0,vers=null;
    var SKEY='edseen:'+location.pathname,seen={};try{seen=JSON.parse(localStorage.getItem(SKEY)||'{}')||{}}catch(e){}
    function saveSeen(){try{localStorage.setItem(SKEY,JSON.stringify(seen))}catch(e){}}
    // ---- the one selection toolbar: Comment · Edit · Highlight + dots (one surface, arrow at the selection) ----
    var sbar=el('div');sbar.id='selbar';sbar.setAttribute('role','toolbar');sbar.setAttribute('aria-label','Selection');var sarr=el('span','sbarrow');
    cbtn.className='sb';cbtn.title='Comment (C)';cbtn.type='button';
    var eb=el('button','sb edb','Edit');eb.type='button';eb.title='Ask the agent to change or add (E)';
    hlab.title='Highlight in yellow (H)';
    sbar.appendChild(cbtn);sbar.appendChild(el('span','sbdiv'));sbar.appendChild(eb);sbar.appendChild(el('span','sbdiv sbdh'));sbar.appendChild(hbar);sbar.appendChild(sarr);document.body.appendChild(sbar);
    sbar.addEventListener('mousedown',function(e){e.preventDefault()});
    // place a floating surface (toolbar or composer) above a rect in page coords; below when there is no room on top
    // the sticky report header covers the top of the page: "no room on top" starts below it
    function topEdge(){var t=8;$$('body>*').forEach(function(x){var s=getComputedStyle(x);if((s.position==='sticky'||s.position==='fixed')&&x.offsetHeight<200){var r=x.getBoundingClientRect();if(r.top<=1&&r.bottom>0&&r.width>innerWidth/2)t=Math.max(t,r.bottom+4)}});return t}
    function placeAt(box,arr,rc){if(!rc)return;var w=box.offsetWidth,h=box.offsetHeight,cx=(rc.left+rc.right)/2,vt=rc.top-scrollY;
      var l=Math.max(scrollX+8,Math.min(scrollX+innerWidth-w-8,cx-w/2)),below=!!rc.below||vt-h-12<topEdge();
      box.style.left=l+'px';box.style.top=(below?rc.bottom+10:rc.top-h-10)+'px';box.classList.toggle('below',below);if(arr)arr.style.left=Math.max(12,Math.min(w-12,cx-l))+'px'}
    // a click on a diagram node opens the same toolbar, anchored to the node (Comment / Edit / Highlight act on it)
    window.__nodePick=function(host,nd,key){var b=blocks().filter(function(x){return x.el===host||host.contains(x.el)||x.el.contains(host)})[0];if(!b)return;
      var lab=String(nd.textContent||'').replace(/\s+/g,' ').trim().slice(0,80),r=nd.getBoundingClientRect();getSelection().removeAllRanges();
      window.__nodeSel={host:host,b:b,label:lab,key:key||lab};window.__selRect={left:r.left+scrollX,right:r.right+scrollX,top:r.top+scrollY,bottom:r.bottom+scrollY,below:true}; // below the node: above it sits the diagram's heading
      cbtn.style.display='none';cbtn.style.display='block';syncBar()};
    window.__nodeAnchor=function(){var s=window.__nodeSel;if(!s)return null;var m=model(),off=offsetOf(m.nodes,m.starts,blockHost(s.b.el),0),hid=headingFor(m,off<0?0:off);
      return {anchor:{headingId:hid,quote:s.label,prefix:'',suffix:'',block:s.b.id,item:s.key,inner:1},context:s.label+" box in '"+(s.b.cap||secTitle(hid))+"'"}};
    document.addEventListener('mousedown',function(e){if(window.__nodeSel&&!e.target.closest('#selbar')&&!e.target.closest('.viz-out .node')){window.__nodeSel=null;cbtn.style.display='none'}},true);
    window.__selbar={sync:function(open,hv){if(!open)window.__nodeSel=null;if(!open||comp){sbar.style.display='none';return}sbar.classList.toggle('nohl',!!hv);sbar.style.display='flex';placeAt(sbar,sarr,window.__selRect)}};
    syncBar();
    function barOpen(){return sbar.style.display==='flex'}
    document.addEventListener('keydown',function(e){var tg=e.target.tagName;if(tg==='TEXTAREA'||tg==='INPUT'||e.metaKey||e.ctrlKey||e.altKey)return;
      if(e.key==='Escape'&&barOpen()){cbtn.style.display='none';getSelection().removeAllRanges();return}
      if(!barOpen()||!(selInDoc()||window.__nodeSel))return;var k=e.key.toLowerCase();if(k==='c'){e.preventDefault();cbtn.click()}else if(k==='e'&&!sbar.classList.contains('nohl')){e.preventDefault();eb.click()}});
    eb.addEventListener('click',function(e){e.stopPropagation();var a=selAnchor(),rc=window.__selRect;if(!a)return;cbtn.style.display='none';getSelection().removeAllRanges();openComp(a,rc)});
    // ---- calls: every failure comes back as {error, fix} in plain words ----
    function api(op){return fetch('edits',{method:op?'POST':'GET',headers:{'content-type':'application/json'},body:op?JSON.stringify(op):undefined})
      .then(function(r){return r.json().catch(function(){return {error:'The report hub sent an unreadable answer.',fix:'Reload the page and try again.'}})},function(){throw {error:"Can't reach the report hub.",fix:'Check that the hub is still running, then try again.',code:'network'}})
      .then(function(d){if(d&&d.error)throw d;return d})}
    // ---- the in-place Edit composer; after Send it becomes that job's live status card ----
    function surface(cls){var c=el('div','edcard'+(cls?' '+cls:''));c.setAttribute('role','dialog');c.appendChild(el('span','sbarrow'));c.addEventListener('mousedown',function(e){e.stopPropagation()});document.body.appendChild(c);return c}
    function body(c){$$(':scope>:not(.sbarrow)',c).forEach(function(x){x.remove()});return c}
    function btn(t,cls,fn){var b=el('button','sb'+(cls?' '+cls:''),t);b.type='button';b.onclick=fn;return b}
    function closeComp(){if(comp&&!comp.dataset.job)comp.remove();comp=null}
    function openComp(a,rc,text){closeComp();comp=surface('ask');comp.setAttribute('aria-label','Ask the agent');comp._a=a;comp._rc=rc;askMode(comp,text||'');}
    function askMode(c,text){body(c);c.className='edcard ask';var row=el('div','edrow'),ta=el('textarea');ta.rows=1;ta.placeholder='Ask the agent to change or add…';ta.setAttribute('aria-label','Ask the agent to change or add');ta.value=text;attachSuggest(ta);
      row.appendChild(ta);var cn=btn('Cancel','',function(){closeComp()}),go=btn('Send','pri',function(){send(c,ta.value)});row.appendChild(cn);row.appendChild(go);c.appendChild(row);
      // "Work runs in:" for this edit only; starts from my per-report pick (live.js __runMode / __runSeg)
      if(window.__runSeg){var rl=el('div','runline edrun');rl.appendChild(el('span','rll','Work runs in:'));var rg=window.__runSeg(window.__runMode?window.__runMode():'direct',window.__ownerName?window.__ownerName():'',null);rl.appendChild(rg);c.appendChild(rl);c._run=function(){return rg._get()}}
      if(window.__media)window.__media.attach(row,ta,null,{inline:true}); // attachments
      ta.addEventListener('keydown',function(e){if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();send(c,ta.value)}if(e.key==='Escape'){e.preventDefault();closeComp()}});
      ta.addEventListener('input',function(){ta.style.height='auto';ta.style.height=Math.min(120,ta.scrollHeight)+'px'});
      placeAt(c,c.querySelector('.sbarrow'),c._rc);ta.focus({preventScroll:true})}
    function statusMode(c,dot,title,sub,acts){body(c);c.className='edcard st'+(dot?' '+dot:'');var row=el('div','edrow');row.appendChild(el('span','edot'));var tx=el('div','edtx');tx.appendChild(el('b',null,title));if(sub)tx.appendChild(el('span','edsub',sub));row.appendChild(tx);
      (acts||[]).forEach(function(x){row.appendChild(btn(x[0],x[2]||'',x[1]))});c.appendChild(row);c.setAttribute('role','status');c.setAttribute('aria-live','polite')}
    function fixMode(c,err,text){statusMode(c,'bad',err.error||'Something went wrong.',err.fix||'Try again.',[['Try again',function(){askMode(c,text)}],['Close',function(){if(c===comp)closeComp();else c.remove()}]]);placeAt(c,c.querySelector('.sbarrow'),c._rc)}
    function send(c,v){v=String(v||'').trim();var ta=c.querySelector('textarea'),M=window.__media;if(M&&M.busy(ta))return;var files=v&&M?M.take(ta):[]; // attachments
      if(!v){if(ta)ta.focus({preventScroll:true});return}if(c._sending)return;c._sending=1;
      var a=c._a,run=c._run?c._run():undefined;statusMode(c,'busy','Sending…','');placeAt(c,c.querySelector('.sbarrow'),c._rc);
      api({op:'create',instruction:v,anchor:a.anchor,quote:a.anchor.quote,context:a.context,heading:secTitle(a.anchor.headingId),files:files,run:run}).then(function(d){c._sending=0;
        if(cards[d.job.id]&&cards[d.job.id]!==c)cards[d.job.id].remove();c.dataset.job=d.job.id;cards[d.job.id]=c;if(comp===c)comp=null;upsert(d.job);render()}).catch(function(e){c._sending=0;fixMode(c,e,v)})}
    document.addEventListener('mousedown',function(e){if(comp&&!comp.contains(e.target)&&!comp.dataset.job&&comp.classList.contains('ask')){var ta=comp.querySelector('textarea');if(!ta||!ta.value.trim())closeComp()}});
    function upsert(j){var i=-1;ED.jobs.forEach(function(x,k){if(x.id===j.id)i=k});if(i>=0)ED.jobs[i]=j;else ED.jobs.push(j)}
    // the page element a job is about: a diagram/chart block, else the paragraph / list item / cell holding the anchor
    function region(j){var a=j.anchor;if(!a)return null;if(a.block){var b=blocks().filter(function(x){return x.id===a.block})[0];return b?blockHost(b.el):null}
      var m=model(),r=findAnchor(m.text,a,m.secs);if(!r)return null;var p=locate(m,r.start+0.5);if(!p)return null;var n=p.n.parentNode;return n&&n.closest?n.closest('td,th,li,p,h2,h3,h4,h5,h6,blockquote,pre,figure,dd,dt')||n:null}
    // what a job's card says now, or null when it should not show
    var ACTIVE=['queued','received','editing','offline'],fresh=function(j,ms){return Date.now()-Date.parse(j.updatedAt)<ms};
    function view(j){var key=j.state+(j.undone?':undone':''),hide=function(){seen[j.id]=key;saveSeen();var c=cards[j.id];if(c){c.remove();delete cards[j.id]}};
      if(seen[j.id]===key)return null;
      var last=j.steps&&j.steps.length?j.steps[j.steps.length-1].text:'';
      if(j.state==='queued')return j.reason?{dot:'idle',t:j.subagent?'Sent as a subagent task. It starts on '+j.agent+'’s next action.':'Sent. Claude sees it on its next action.',s:'',a:[['Close',hide]]}:{dot:'busy',t:'Sending…',s:''};
      var who=j.fork?(j.background?'Working in a background session: ':'Working in a fork: ')+j.fork:j.subagent?'A subagent of '+j.agent+' is editing…':'Claude is editing…';
      if(j.state==='received')return {dot:'busy',t:who,s:j.fork||j.subagent?'':last};
      if(j.state==='editing')return {dot:'busy',t:who,s:last};
      if(j.state==='offline')return fresh(j,36e5)?{dot:'bad',t:"Agent session isn't running.",s:'Start it, then try again.',a:[['Close',hide]]}:null;
      if(j.state==='failed')return fresh(j,36e5)?{dot:'bad',t:'Claude could not make this edit.',s:(j.reason?j.reason+'. ':'')+'Reword the request and try again.',a:[['Close',hide]]}:null;
      if(j.state==='done'&&j.undone)return fresh(j,6e5)?{dot:'ok',t:'Edit undone.',s:'',a:[['Versions',openVersions],['Close',hide]],auto:hide}:null;
      if(j.state==='done'&&j.after===j.before)return fresh(j,6e5)?{dot:'ok',t:'Claude finished without changing the report.',s:last,a:[['Close',hide]],auto:hide}:null;
      if(j.state==='done')return fresh(j,6e5)?{dot:'ok',t:'Done',s:'',a:[['Undo',function(){undo(j)}],['Versions',openVersions],['Close',hide]],auto:hide,flash:1}:null;
      return null}
    function render(){$$('.ed-busy',doc).forEach(function(x){x.classList.remove('ed-busy')});var keep={};
      ED.jobs.forEach(function(j){if(ACTIVE.indexOf(j.state)>=0&&j.state!=='offline'){var g=region(j);if(g)g.classList.add('ed-busy')}
        var v=view(j);if(!v)return;keep[j.id]=1;var c=cards[j.id];if(!c){c=cards[j.id]=surface();c.dataset.job=j.id}
        $$('.edcard[data-job="'+j.id+'"]').forEach(function(x){if(x!==c)x.remove()}); // one card per job, always
        var g2=region(j)||changedEl(j),r=g2&&g2.getBoundingClientRect();c._rc=r?{left:r.left+scrollX,right:r.right+scrollX,top:r.top+scrollY,bottom:r.bottom+scrollY}:c._rc||{left:scrollX+innerWidth/2,right:scrollX+innerWidth/2,top:scrollY+innerHeight-40,bottom:scrollY+innerHeight-40};
        c.setAttribute('aria-label','Edit status');statusMode(c,v.dot,v.t,v.s,v.a);placeAt(c,c.querySelector('.sbarrow'),c._rc);
        if(v.flash&&!flashed[j.id]){flashed[j.id]=1;setTimeout(function(){flash(j)},250)}
        if(v.auto&&!c._timer)c._timer=setTimeout(v.auto,15000)});
      Object.keys(cards).forEach(function(id){if(!keep[id]&&!cards[id]._sending){cards[id].remove();delete cards[id]}})}
    addEventListener('resize',function(){if(Object.keys(cards).length)render()});
    // after an edit the old anchor text may be gone: the card then sits on the first changed block
    function changedEl(j){var hit=null;(j.changed||[]).some(function(t){var key=t.slice(0,60);return $$('p,li,td,th,h2,h3,h4,h5,h6,blockquote,figcaption,dd,dt,pre',doc).some(function(e){if(e.querySelector('p,li,td'))return false;if((e.textContent||'').replace(/\s+/g,' ').indexOf(key)>=0){hit=e;return true}return false})});return hit}
    function flash(j){var hit=0;(j.changed||[]).forEach(function(t){var key=t.slice(0,60);$$('p,li,td,th,h2,h3,h4,h5,h6,blockquote,figcaption,dd,dt,pre',doc).forEach(function(e){if(hit>12||e.querySelector('p,li,td'))return;if((e.textContent||'').replace(/\s+/g,' ').indexOf(key)>=0){e.classList.remove('ed-flash');void e.offsetWidth;e.classList.add('ed-flash');if(!hit)e.scrollIntoView({block:'nearest',behavior:'smooth'});hit++}})});return hit}
    function toast(msg,acts){if(etoast)etoast.remove();clearTimeout(ttimer);etoast=el('div');etoast.id='edtoast';etoast.setAttribute('role','status');etoast.appendChild(el('span',null,msg));
      (acts||[]).forEach(function(a){var b=el('button','btn',a[0]);b.type='button';b.onclick=function(){if(etoast){etoast.remove();etoast=null}a[1]()};etoast.appendChild(b)});document.body.appendChild(etoast);ttimer=setTimeout(function(){if(etoast){etoast.remove();etoast=null}},12000)}
    // a done card is marked seen only when it is closed or times out, so it shows again after the report reloads
    function undo(j){var c=cards[j.id];if(c)statusMode(c,'busy','Undoing…','');api({op:'undo',job:j.id}).then(function(){refresh()}).catch(function(e){if(c){statusMode(c,'bad',e.error||'Could not undo.',e.fix||'Try again.',[['Close',function(){c.remove();delete cards[j.id]}]]);placeAt(c,c.querySelector('.sbarrow'),c._rc)}})}
    function openVersions(){if(vers)vers.remove();vers=el('div');vers.id='edvers';vers.setAttribute('role','dialog');vers.setAttribute('aria-label','Versions');var hd=el('div');hd.style.cssText='display:flex;align-items:center;justify-content:space-between';hd.appendChild(el('h3',null,'Versions of this report'));var cx=el('button','btn link','Close');cx.type='button';cx.onclick=function(){vers.remove();vers=null};hd.appendChild(cx);vers.appendChild(hd);
      api().then(function(d){ED.versions=d.versions||[];var list=ED.versions.slice().reverse();if(!list.length)vers.appendChild(el('div','m','No versions yet. One is saved before every edit.'));
        list.forEach(function(v,i){var r=el('div','vr'),tx=el('div','tx');tx.appendChild(el('div',null,(v.note||'Saved')+(i===0?' (current)':'')));tx.appendChild(el('div','m','#'+v.n+' · '+lt(v.at)+' · by '+(v.by==='you'?'you':v.by)));r.appendChild(tx);
          if(i>0){var b=el('button','btn','Restore');b.type='button';b.onclick=function(){b.disabled=true;api({op:'restore',n:v.n}).then(function(){vers.remove();vers=null;toast('Restored version #'+v.n)}).catch(function(e){b.disabled=false;toast((e.error||'Restore failed.')+' '+(e.fix||''))})};r.appendChild(b)}vers.appendChild(r)})}).catch(function(e){vers.appendChild(el('div','m',(e.error||'Could not load the versions.')+' '+(e.fix||'')))});
      document.body.appendChild(vers)}
    document.addEventListener('keydown',function(e){if(e.key==='Escape'&&vers){vers.remove();vers=null}});
    function refresh(){return api().then(function(d){ED.jobs=d.jobs||[];ED.versions=d.versions||[];ED.agent=d.agent;ED.running=d.running;render()}).catch(function(){})}
    var lr=window.__live.refresh;window.__live.refresh=function(k){if(k==='edits')refresh();else lr(k)};
    window.__edits={refresh:refresh,versions:openVersions};
    // first load marks old finished jobs as seen (no toast for edits made before this page was ever opened)
    api().then(function(d){if(!localStorage.getItem(SKEY))(d.jobs||[]).forEach(function(j){if(j.state==='done'&&Date.now()-Date.parse(j.updatedAt)>10*60*1000)seen[j.id]='done'});ED.jobs=d.jobs||[];ED.versions=d.versions||[];ED.agent=d.agent;ED.running=d.running;render()}).catch(function(){});
    // no live stream (plain file view)? poll while a job is running
    setInterval(function(){if(!document.hidden&&ED.jobs.some(function(j){return ['queued','received','editing','offline'].indexOf(j.state)>=0}))refresh()},4000);
  })();
  // ---------- end lane 8 ----------
