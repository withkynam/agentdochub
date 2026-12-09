  /* no-dialogs: one fix-it message when the hub cannot be reached */
  var NOT_SAVED='Not saved: the hub is not answering. Your change was put back. Check the report hub is running, then try again.';
  // ---------- tables: sort + filter ----------
  $$('.tbl table',doc).forEach(function(t){
    var body=t.tBodies[0];if(!body)return;
    $$('th',t).forEach(function(th,ci){th.title='Click to sort';th.onclick=function(){
      var dir=th.dataset.dir==='asc'?'desc':'asc';$$('th',t).forEach(function(x){delete x.dataset.dir});th.dataset.dir=dir;
      var rows=$$('tr',body),val=function(r){var s=(r.cells[ci]||{}).textContent||'';s=s.trim();var n=parseFloat(s.replace(/[, %]/g,''));return /^[-+]?[\d,.]+%?$/.test(s)&&!isNaN(n)?n:s.toLowerCase()};
      rows.sort(function(a,b){var x=val(a),y=val(b),c=(typeof x==='number'&&typeof y==='number')?x-y:String(x).localeCompare(String(y),undefined,{numeric:true});return dir==='asc'?c:-c});
      rows.forEach(function(r){body.appendChild(r)});if(placed)place()}});
    var n=body.rows.length;if(n<=10)return;
    var f=document.createElement('div');f.className='filter';f.innerHTML='<input type="search" placeholder="Filter '+n+' rows…" aria-label="Filter rows"><span></span>';
    var w=t.parentNode;w.parentNode.insertBefore(f,w);var inp=f.firstChild,cnt=f.lastChild;
    inp.oninput=function(){var q=inp.value.toLowerCase(),shown=0;$$('tr',body).forEach(function(r){var ok=!q||r.textContent.toLowerCase().indexOf(q)>=0;r.style.display=ok?'':'none';if(ok)shown++});cnt.textContent=q?shown+' of '+n:'';if(placed)place()};
  });
  // ---------- checklists (saved per report when served) ----------
  var cls=$$('input[data-cl]',doc);
  function clCount(){$$('figure.checklist',doc).forEach(function(f){var b=$$('input',f),n=f.querySelector('.cl-n');if(n)n.textContent=b.filter(function(x){return x.checked}).length+' / '+b.length})}
  if((/^https?:$/.test(location.protocol)||window.__hubServed)&&cls.length){
    // ticks are keyed by the item text's hash; a list saved before that (only position keys i1, i2..) is moved over
    // once: each old tick is re-saved under its row's text key, after which position keys are ignored
    var clMigrated={};
    var clApply=function(d){cls.forEach(function(c){var L=(d.lists||{})[c.dataset.cl]||{},s=L[c.dataset.item];
      if(!s&&c.dataset.old&&L[c.dataset.old]&&!Object.keys(L).some(function(k){return /^t[0-9a-z]+(-\d+)?$/.test(k)})){s=L[c.dataset.old];var mk=c.dataset.cl+'/'+c.dataset.item;if(!clMigrated[mk]){clMigrated[mk]=1;fetch('checklist',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({op:'check',list:c.dataset.cl,item:c.dataset.item,done:!!s.done})}).catch(function(){})}}
      if(s)c.checked=!!s.done});clCount()};
    fetch('checklist').then(function(r){return r.json()}).then(clApply).catch(function(){});
    window.__clRefresh=function(){fetch('checklist').then(function(r){return r.json()}).then(clApply).catch(function(){})};
    cls.forEach(function(c){c.addEventListener('change',function(){fetch('checklist',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({op:'check',list:c.dataset.cl,item:c.dataset.item,done:c.checked})}).then(function(r){return r.json()}).then(function(d){if(d.error){c.checked=!c.checked;InlineUI.toast('Not saved: '+d.error+' Your tick was put back; try again.',{err:true,ms:6000})}else clApply(d)}).catch(function(){c.checked=!c.checked;InlineUI.toast(NOT_SAVED,{err:true,ms:6000})})})}); /* no-dialogs */
    setInterval(function(){if(!document.hidden)fetch('checklist').then(function(r){return r.json()}).then(clApply).catch(function(){})},8000);
  } else cls.forEach(function(c){c.addEventListener('change',clCount)});
  // report images open in the shared viewer (media.js), never a new tab
  // ---------- decision cards (saved per report when served) ----------
  var decs=$$('figure.decision',doc);decs.forEach(function(d){window.__authors.stamp(d,d)}); // authors: a decision's colour comes from the registry
  // four actions: approve the recommendation, pick another option, write an own answer, ignore; click again / Undo to clear
  var decSeen=null;
  function decApply(d){var all=(d||{}).decisions||{},changed=[],dirty=false;
    decs.forEach(function(f){var s=all[f.dataset.dec]||null,ch=s&&s.choice,act=s&&s.action,key=JSON.stringify(s||null);
      if(!decSeen||decSeen[f.dataset.dec]!==key)dirty=true;
      if(decSeen&&decSeen[f.dataset.dec]!==key&&s&&(ch||act))changed.push((f.querySelector('.dq')||{}).lastChild?f.querySelector('.dq').lastChild.textContent:'');
      (decSeen||(decSeen={}))[f.dataset.dec]=key;
      $$('.dopt',f).forEach(function(b){var on=b.dataset.opt===ch&&act!=='ignore'&&act!=='edit';b.classList.toggle('chosen',on);b.setAttribute('aria-pressed',on)});
      var b=ch&&f.querySelector('.dopt[data-opt="'+ch+'"] b'),when=s&&s.at?' ('+ltT(s.at)+')':'',msg='Not decided yet.';
      if(act==='ignore')msg='Ignored'+when+'.';else if(act==='edit')msg='Your answer'+when+': '+(s.text||'');else if(b)msg=(act==='approve'?'You approved: ':'You chose: ')+b.textContent+when+'.';
      var done=!!(b||act==='ignore'||act==='edit');f.classList.toggle('decided',done);f.classList.toggle('ignored',act==='ignore');f.dataset.answered=done?'1':'';
      f.querySelector('.dstate').textContent=msg;var u=f.querySelector('.dundo');if(u)u.hidden=!done});
    if(window.__needYou)window.__needYou();if(dirty&&vkind==='decisions'){renderList();render()}if(dirty)paintBar();return changed}
  // ---------- topbar: Decisions list view (rows only; the shell, stepper and Back live in highlights-view.js) ----------
  var dfil='all';
  function decPending(){return decs.filter(function(f){return f.dataset.answered!=='1'})}
  function decById(id){return decs.filter(function(f){return f.dataset.dec===id})[0]}
  // the question's text nodes in the report's text model (a comment or highlight mark may have split it)
  function decQ(f,m){var q=f&&f.querySelector('.dq'),ns=q?m.nodes.filter(function(n){return q.contains(n)&&!n.parentNode.closest('.dlabel')}):[];return {text:ns.map(function(n){return n.nodeValue}).join(''),start:ns.length?m.starts[m.nodes.indexOf(ns[0])]:-1}}
  function decSec(f){var id='';hs.forEach(function(h){if(h.compareDocumentPosition(f)&4)id=h.id});return id}
  // the decision card a comment thread sits in (null: none)
  function decOf(t,m){if(t.anchor.block)return null;m=m||model();var r=findAnchor(m.text,t.anchor,m.secs);if(!r)return null;for(var i=0;i<m.nodes.length;i++)if(m.starts[i]+m.nodes[i].nodeValue.length>r.start)return m.nodes[i].parentNode.closest('figure.decision');return null}
  function decList(hv){var f=el('div','hlf'),pend=decPending(),cnt={all:decs.length,open:pend.length,done:decs.length-pend.length},m=model(),withCm=[];
    state.threads.forEach(function(t){var d=decOf(t,m);if(d)withCm.push(d)});
    [['all','All'],['open','Needs you'],['done','Answered']].forEach(function(x){var b=el('button','chip'+(dfil===x[0]?' on':''));b.type='button';b.dataset.c=x[0];b.setAttribute('aria-pressed',String(dfil===x[0]));
      b.appendChild(document.createTextNode(x[1]+' '));b.appendChild(el('b',null,String(cnt[x[0]])));b.onclick=function(){dfil=x[0];vcur=-1;renderList()};f.appendChild(b)});hv.appendChild(f);
    var list=decs.filter(function(d){return dfil==='all'||(dfil==='done')===(d.dataset.answered==='1')});
    if(!list.length){hv.appendChild(el('div','empty',!decs.length?'This report has no decisions.':dfil==='open'?'Nothing needs you: every decision is answered.':'No answered decisions yet.'));return}
    var last=null;list.forEach(function(d){var k=decSec(d);if(k!==last){hv.appendChild(el('div','hsec',secTitle(k)));last=k}
      var done=d.dataset.answered==='1',row=window.__authors.stamp(el('div','hrow drow'+(done?' done':'')),d);row.dataset.d=d.dataset.dec;row.appendChild(el('span','ddot'));
      var bd=el('div','hbody');bd.appendChild(el('span','dqq',decQ(d,m).text));bd.appendChild(el('div','hctx',((d.querySelector('.dstate')||{}).textContent||'')+(withCm.indexOf(d)>=0?' · 💬 comment':'')));row.appendChild(bd);
      var jb=el('button','btn hjp','Jump');jb.type='button';jb.onclick=function(e){e.stopPropagation();jumpDec(d)};row.appendChild(jb);
      row.onclick=function(e){if(!e.target.closest('button')&&getSelection().isCollapsed)jumpDec(d)};hv.appendChild(row)})}
  function jumpDec(d){setView(null,true);openTo(d);d.scrollIntoView({block:'center'});d.classList.add('flash');setTimeout(function(){d.classList.remove('flash')},1400)}
  function decide(f,body){body.op='decide';body.id=f.dataset.dec;
    return fetch('decisions',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}).then(function(r){return r.json()}).then(function(d){if(d.error)InlineUI.toast('Not saved: '+d.error+' Pick again.',{err:true,ms:6000});else{decApply(d)}}).catch(function(){InlineUI.toast(NOT_SAVED,{err:true,ms:6000})})} /* no-dialogs */
  function decActions(f){var rec=f.querySelector('.dopt.rec'),row=document.createElement('div');row.className='dacts';
    var mk=function(t,cls,fn){var x=document.createElement('button');x.type='button';x.className='dact '+cls;x.textContent=t;x.onclick=fn;row.appendChild(x);return x};
    if(rec)mk('✓ Approve recommended','dapp',function(){decide(f,{choice:rec.dataset.opt,action:'approve'})});
    mk('✎ Write my own answer','dedit',function(){if(f.querySelector('.dedbox'))return;var box=document.createElement('div');box.className='dedbox';var ta=document.createElement('textarea');ta.rows=2;ta.placeholder='Your answer…';
      var ok=document.createElement('button');ok.className='btn pri';ok.textContent='Save';var cn=document.createElement('button');cn.className='btn';cn.textContent='Cancel';
      ok.onclick=function(){var v=ta.value.trim();if(v)decide(f,{action:'edit',text:v}).then(function(){box.remove()})};cn.onclick=function(){box.remove()};
      ta.onkeydown=function(e){if(e.key==='Enter'&&(e.metaKey||e.ctrlKey))ok.click();if(e.key==='Escape')cn.click()};
      var rw=document.createElement('div');rw.className='row';rw.appendChild(cn);rw.appendChild(ok);box.appendChild(ta);box.appendChild(rw);row.after(box);ta.focus({preventScroll:true})});
    mk('Ignore','dign',function(){decide(f,{action:'ignore'})});
    var u=mk('Undo','dundo',function(){decide(f,{choice:null})});u.hidden=true;
    f.querySelector('.dstate').before(row)}
  function ltT(iso){try{var p={};new Intl.DateTimeFormat('en-GB',{timeZone:TZN,day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}).formatToParts(new Date(iso)).forEach(function(x){p[x.type]=x.value});return p.day+'-'+p.month+' '+p.hour+':'+p.minute+TZL}catch(e){return ''}}
  if(decs.length){
    if(/^https?:$/.test(location.protocol)||window.__hubServed){
      fetch('decisions').then(function(r){return r.json()}).then(decApply).catch(function(){});
      window.__decRefresh=function(){fetch('decisions').then(function(r){return r.json()}).then(function(d){var ch=decApply(d);if(ch.length)try{window.parent!==window&&window.parent.__hubToast&&window.parent.__hubToast('Decision answered: '+ch[0])}catch(e){}}).catch(function(){})};
      decs.forEach(decActions);
      $$('.dopt',doc).forEach(function(b){b.addEventListener('click',function(){var on=b.classList.contains('chosen'),f=b.closest('figure.decision');
        decide(f,{choice:on?null:b.dataset.opt,action:on?null:(b.classList.contains('rec')?'approve':'pick')})})});
      setInterval(function(){if(!document.hidden)fetch('decisions').then(function(r){return r.json()}).then(decApply).catch(function(){})},8000);
    } else $$('.dstate',doc).forEach(function(x){x.textContent='Open the report in the hub to choose.'});
  }
