  // ---------- lane 6: composer autocomplete in every text box ("/" skills, "@" sessions + people + files) ----------
  // Data: GET ../../suggest?kind=skills|files|sessions|people&q=  (cached on the server; behind the local guard).
  // Inserts plain text: "@claude" (the report's agent session), "@<session>", "@<login>", "@/abs/path", "/skill".
  // Saved comments draw those as chips (sgChips); a file chip opens in VS Code.
  var SG={box:null,ta:null,items:[],sel:0,skip:0,tok:null,seq:0},SKILLS=null,PEOPLE=null,SGC={};
  var SGURL='../../suggest',SGN=[]; // SGN: session names picked from the list (marked in the box at once)
  function sgFetch(kind,q){var k=kind+'\u0000'+q;if(SGC[k])return Promise.resolve(SGC[k]);
    return fetch(SGURL+'?kind='+kind+'&q='+encodeURIComponent(q)+(kind==='sessions'?'&report='+encodeURIComponent(reportIdSG()):'')).then(function(r){return r.ok?r.json():[]}).then(function(d){d=Array.isArray(d)?d:[];SGC[k]=d;setTimeout(function(){delete SGC[k]},kind==='sessions'?5000:30000);return d}).catch(function(){return []})}
  function reportIdSG(){return (location.pathname.match(/\/r\/([^/]+)/)||[])[1]||''}
  // the token being typed right before the caret: {ch:'@'|'/', q, start}
  function sgToken(ta){var b=ta.value.slice(0,ta.selectionStart),m=b.match(/(^|\s)@([^\s@]*)$/);if(m)return {ch:'@',q:m[2],start:b.length-m[2].length-1};
    m=b.match(/(^|\s)\/([^\s@/]*)$/);return m?{ch:'/',q:m[2],start:b.length-m[2].length-1}:null}
  // closing also drops a list that is still being fetched (else it reopened right after Esc)
  function sgClose(){clearTimeout(sgT);SG.seq++;if(SG.box){SG.box.remove();SG.box=null}SG.ta=null;SG.items=[]}
  function mclose(){sgClose()}
  function stName(s){return s==='busy'?'working':stLabel(s)}
  function sgBuild(ta,tok){var my=++SG.seq,q=tok.q;
    if(tok.ch==='/')return sgFetch('skills',q).then(function(sk){if(my!==SG.seq)return null;return sk.map(function(s){return {group:'Skills',label:'/'+s.name,sub:s.desc,text:'/'+s.name,kind:'skill'}})});
    var cl=q&&'claude'.indexOf(q.toLowerCase())===0; // typing "@cl…" must still offer the report's agent session, whatever its name
    return Promise.all([sgFetch('sessions',q),sgFetch('people',q),q.length?sgFetch('files',q):Promise.resolve([]),cl?sgFetch('sessions',''):Promise.resolve([])]).then(function(r){if(my!==SG.seq)return null;
      var ses=r[0].filter(function(a){var hit=q&&a.name.toLowerCase().indexOf(q.toLowerCase())>=0;return !(a.status==='stopped'&&!a.isReportAgent&&Date.now()-(a.lastActive||0)>WEEK&&!hit)})
        .sort(function(a,b){return (b.isReportAgent?1:0)-(a.isReportAgent?1:0)||(MRANK[a.status]||5)-(MRANK[b.status]||5)||(b.lastActive||0)-(a.lastActive||0)}).slice(0,12);
      // "@claude" itself always offers the report's agent session first
      if(cl&&!ses.some(function(a){return a.isReportAgent})){var ra=r[3].filter(function(a){return a.isReportAgent});if(!ra.length&&AGENTS)ra=AGENTS.filter(function(a){return a.isReportAgent});ses=ra.concat(ses)}
      var out=ses.map(function(a){return {group:'Sessions',label:a.isReportAgent?'@'+shortName(a.name):a.name,sub:(a.isReportAgent?'agent session · ':'')+(a.forkOf?'fork of '+a.forkOf+' · ':'')+stName(a.status),dot:a.status,text:a.isReportAgent?'@claude':'@'+a.name,agent:a.isReportAgent?null:a.name,ra:a.isReportAgent,full:a.name,kind:'session'}});
      r[1].slice(0,8).forEach(function(p){out.push({group:'People',label:'@'+p.login,sub:(p.name||'')+(p.isMe?' (you)':''),text:'@'+p.login,kind:'person',avatar:p.avatar})});
      r[2].slice(0,20).forEach(function(f){var i=f.path.lastIndexOf('/');out.push({group:'Files',label:f.path.slice(i+1),sub:i>0?f.path.slice(0,i):'',text:'@'+f.abs,kind:'file',full:f.path})});
      return out})}
  function sgPaint(hover){if(!SG.box)return;$$('.mo',SG.box).forEach(function(o,i){o.classList.toggle('sel',i===SG.sel);o.setAttribute('aria-selected',i===SG.sel);if(i===SG.sel&&!hover)o.scrollIntoView({block:'nearest'})})}
  function sgShow(ta,items){if(!items)return;SG.items=items;if(!items.length){sgClose();return}SG.ta=ta;
    if(!SG.box){SG.box=el('div');SG.box.id='mentbox';SG.box.setAttribute('role','listbox');document.body.appendChild(SG.box)}
    SG.box.setAttribute('aria-label',items[0].kind==='skill'?'Skills':'Sessions, people and files');SG.box.innerHTML='';SG.sel=0;var g='';
    items.forEach(function(it,i){if(it.group!==g){g=it.group;SG.box.appendChild(el('div','mg',g))}
      var o=el('button','mo'+(it.ra?' ra':'')+' k-'+it.kind);o.type='button';o.setAttribute('role','option');
      if(it.kind==='session')o.appendChild(el('i','dot s-'+it.dot));
      if(it.kind==='person'){var av=el('i','pav');if(it.avatar){var im=document.createElement('img');im.alt='';im.src=it.avatar;av.appendChild(im)}o.appendChild(av)}
      o.appendChild(el(it.ra||it.kind==='skill'?'b':'em',null,it.label));if(it.sub)o.appendChild(el('span',null,it.sub));o.title=(it.full||it.label)+(it.sub?' · '+it.sub:'');
      o.onmousedown=function(e){e.preventDefault();sgInsert(ta,it)};o.onmouseenter=function(){SG.sel=i;sgPaint(true)};SG.box.appendChild(o)});sgPaint();
    var r=ta.getBoundingClientRect(),h=SG.box.offsetHeight||52,top=r.bottom+4;if(top+h>innerHeight-8)top=Math.max(8,r.top-h-4);SG.box.style.left=Math.max(8,Math.min(r.left,innerWidth-SG.box.offsetWidth-8))+'px';SG.box.style.top=top+'px'}
  function sgInsert(ta,it){var tok=sgToken(ta);if(!tok||!it){sgClose();return}var p=ta.selectionStart,a=ta.value.slice(p),nb=ta.value.slice(0,tok.start)+it.text+(/^\s/.test(a)?'':' ');
    ta.value=nb+a;ta.setSelectionRange(nb.length,nb.length);if(it.kind==='session'){if(it.agent&&SGN.indexOf(it.agent)<0)SGN.push(it.agent);ta._agent=it.agent;ta.title=it.full?'@claude goes to the agent session '+it.full:''}
    sgClose();SG.skip=1;ta.dispatchEvent(new Event('input'));SG.skip=0;ta.focus({preventScroll:true})}
  var sgT=0;function sgInput(ta){if(SG.skip)return;var tok=sgToken(ta);if(!tok){if(SG.ta===ta)sgClose();return}clearTimeout(sgT);
    sgT=setTimeout(function(){sgBuild(ta,tok).then(function(items){if(document.activeElement===ta&&sgToken(ta))sgShow(ta,items)})},tok.q?60:0);if(!OWNER&&typeof ownerName==='function')ownerName()}
  // keyboard: arrows move, Tab/Enter insert, Esc closes; true = handled
  function sgKey(e,ta){if(!SG.box||SG.ta!==ta)return false;var n=SG.items.length;
    if(e.key==='ArrowDown'||e.key==='ArrowUp'){SG.sel=(SG.sel+(e.key==='ArrowDown'?1:-1)+n)%n;sgPaint();return true}
    if(e.key==='Enter'||e.key==='Tab'){sgInsert(ta,SG.items[SG.sel]);return true}if(e.key==='Escape'){sgClose();return true}return false}
  // attach to any textarea (the Edit composer uses this; input() boxes get it through mention())
  function attachSuggest(ta){if(ta._sg)return;ta._sg=1;ta.addEventListener('input',function(){sgInput(ta)});ta.addEventListener('blur',function(){setTimeout(function(){if(SG.ta===ta)sgClose()},150)});
    ta.addEventListener('keydown',function(e){if(sgKey(e,ta)){e.preventDefault();e.stopImmediatePropagation()}},true)}
  // ---------- chips in saved text ----------
  function sgLoadNames(){if(SKILLS===null){SKILLS=[];sgFetch('skills','').then(function(d){SKILLS=d.map(function(s){return s.name});if(SKILLS.length&&typeof render==='function')try{render(true)}catch(e){}})}
    if(PEOPLE===null){PEOPLE=[];sgFetch('people','').then(function(d){PEOPLE=d.map(function(p){return p.login}).filter(Boolean)})}}
  function sgEsc(s){return String(s).replace(/[.*+?^${}()|[\]\\]/g,'\\$&')}
  // ranges of chip tokens in v: [{s,e,kind,val}]
  function sgRanges(v,to){var names=[];(AGENTS||[]).forEach(function(a){if(a.name)names.push(a.name)});if(to)names.push(to);SGN.forEach(function(n){names.push(n)});(PEOPLE||[]).forEach(function(l){names.push(l)});
    names=names.filter(function(x,i,a){return x&&a.indexOf(x)===i}).sort(function(a,b){return b.length-a.length});
    var alts=['claude'].concat(names.map(sgEsc)),re=new RegExp('(^|[^\\w@])(@(?:'+alts.join('|')+')(?![\\w-])|@\\/[^\\s]+|\\/(?:'+((SKILLS||[]).length?SKILLS.map(sgEsc).join('|'):'(?!)')+')(?![\\w:-]))','g'),out=[],m;
    while((m=re.exec(v))){var s0=m.index+m[1].length,t=m[2];out.push({s:s0,e:s0+t.length,val:t,kind:/^@claude$/i.test(t)?'claude':t.indexOf('@/')===0?'file':t[0]==='/'?'skill':'name'})}return out}
  // A file chip is a link only when the hub says the path is a real, non-secret file INSIDE the repo (real paths
  // compared on the server). Comment text can come from anyone on a team store; any other path stays plain text.
  var SGIN={};
  function sgInside(abs){if(Object.prototype.hasOwnProperty.call(SGIN,abs))return SGIN[abs]===true;SGIN[abs]=null;
    fetch(SGURL+'?kind=inrepo&p='+encodeURIComponent(abs)).then(function(r){return r.ok?r.json():null}).then(function(d){SGIN[abs]=!!(d&&d.ok===true);if(SGIN[abs]&&typeof render==='function')try{render(true)}catch(e){}}).catch(function(){SGIN[abs]=false});return false}
  function sgChips(v,to){sgLoadNames();var d=el('div','tx'),i=0,on=to||(OWNER&&OWNER.owner);
    sgRanges(v,to).forEach(function(r){var ch;
      // a file path not (yet) known to be inside the repo is skipped whole: it stays in the plain text, no link
      if(r.kind==='file'&&!sgInside(r.val.slice(1)))return;
      d.appendChild(document.createTextNode(v.slice(i,r.s)));
      if(r.kind==='claude'){ch=el('span','mention',on?'@'+shortName(on):'@claude');ch.title=on?'@claude = this report\'s agent session: '+on:'@claude'}
      else if(r.kind==='file'){var abs=r.val.slice(1);ch=el('a','mention mpath','@'+abs.slice(abs.lastIndexOf('/')+1));ch.href='vscode://file'+abs;ch.title='Open in VS Code: '+abs}
      else if(r.kind==='skill'){ch=el('span','mention mskill',r.val);ch.title='Skill '+r.val}
      else{ch=el('span','mention',r.val.length>30?r.val.slice(0,29)+'…':r.val);ch.title=r.val}
      d.appendChild(ch);i=r.e});d.appendChild(document.createTextNode(v.slice(i)));return d}
