// Reading aids: progress bar, words per outline section, "N need you" + n key, PDF export, focus mode (f), density.
(function(){
  var $=function(s,r){return (r||document).querySelector(s)},$$=function(s,r){return [].slice.call((r||document).querySelectorAll(s))};
  var root=document.documentElement,doc=$('#doc'),outline=$('#outline'),inHub=root.classList.contains('in-hub');
  var ls=function(k,v){try{if(v===undefined)return JSON.parse(localStorage.getItem('hub.'+k)||'null');localStorage.setItem('hub.'+k,JSON.stringify(v))}catch(e){return null}};
  // ---- reading progress ----
  var bar=document.createElement('div');bar.id='readbar';document.body.appendChild(bar);
  function prog(){var h=document.documentElement.scrollHeight-innerHeight;bar.style.transform='scaleX('+(h>0?Math.min(1,scrollY/h):1)+')'}
  addEventListener('scroll',prog,{passive:true});addEventListener('resize',prog);prog();
  // ---- words per outline section ----
  var hs=$$('h2[id],h3[id],h4[id]',doc);
  function words(t){var m=String(t).match(/[A-Za-z0-9À-ɏ'’-]+/g);return m?m.length:0}
  hs.forEach(function(h,i){var lvl=+h.tagName[1],n=0,el=h.nextElementSibling;
    while(el&&!(/^H[2-4]$/.test(el.tagName)&&+el.tagName[1]<=lvl)){{var c=el.cloneNode(true);$$('svg,script,style,.blk-c,.copy',c).forEach(function(x){x.remove()});n+=words(c.textContent)}el=el.nextElementSibling}
    var a=outline&&$('a[data-id="'+h.id+'"]',outline);if(a&&!$('.ometa',a)){var m=document.createElement('span');m.className='ometa';var w=document.createElement('span');w.className='wc';w.textContent=(n>=1000?(n/1000).toFixed(1)+'k':String(n))+' words';m.appendChild(w);a.appendChild(m)}});
  // ---- decisions that still need you: counter + n key ----
  var need=$('#needBtn');
  function pending(){return $$('figure.decision',doc).filter(function(f){return f.dataset.answered!=='1'})}
  window.__needYou=function(){var n=pending().length;if(need){need.classList.toggle('has',n>0);need.querySelector('b').textContent=n}return n};
  function nextNeed(){var p=pending();if(!p.length)return;if(window.__viewClose)window.__viewClose(true); /* topbar: a list view hides the report */var y=scrollY+innerHeight*0.35,t=p.filter(function(f){return f.getBoundingClientRect().top+scrollY>y+4})[0]||p[0];
    t.scrollIntoView({block:'center',behavior:'smooth'});t.classList.add('flash');setTimeout(function(){t.classList.remove('flash')},1300)}
  window.__nextNeed=nextNeed; /* topbar: the Decisions button opens the Decisions list (highlights-view.js); n still jumps */
  window.__needYou();
  // ---- focus mode + density (density is set from the hub and remembered) ----
  window.__focus=function(on){root.classList.toggle('focus',on==null?!root.classList.contains('focus'):!!on);if(window.__placeCards)window.__placeCards()};
  document.addEventListener('keydown',function(e){var tg=(e.target.tagName||'');if(/TEXTAREA|INPUT|SELECT/.test(tg)||e.target.isContentEditable||e.metaKey||e.ctrlKey||e.altKey)return;
    if(e.key==='n'){e.preventDefault();nextNeed()}
    else if(e.key==='f'){e.preventDefault();try{if(inHub&&window.parent.__hubFocus){window.parent.__hubFocus();return}}catch(x){}window.__focus()}});
  // ==== [lane export] Export ▾ : formats (PDF, HTML) + "Include comments" / "Include highlights" ====
  // One panel for the hub bar and the report page: __exportPanel(hostDocument, close) builds it in the document that
  // shows it. The two toggles are remembered per person, in this browser (localStorage hub.exp; hub and report share it).
  //   html.pc = print with comments (a list after the report, anchors keep their marks)
  //   html.ph = print with highlights (marks keep their colour; print CSS in base.css)
  var canHub=/^https?:$/.test(location.protocol)||!!window.__hubServed,prepared=false; // __hubServed: the private shell's sandboxed frame
  window.__exportPrefs=function(set){var p=ls('exp')||{},o={comments:p.comments===true,highlights:p.highlights!==false},k;
    if(typeof p.format==='string')o.format=p.format; /* the Format choice: stored only once someone picks one */
    if(set){for(k in o)if(typeof set[k]==='boolean')o[k]=set[k];if(typeof set.format==='string')o.format=set.format;ls('exp',o)}if(!o.format)o.format='pdf';return o};
  function hlBack(){$$('.hl-off',doc).forEach(function(n){n.classList.remove('hl-off');n.classList.add('hl-hit')})}
  /* closed toggles (<details>) print open; put back as they were afterwards */
  function unprep(){var b=$('#printComments');if(b)b.remove();hlBack();$$('details[data-pr-open]',doc).forEach(function(x){x.open=false;x.removeAttribute('data-pr-open')});root.classList.remove('pc','ph');prepared=false}
  function prep(o){unprep();$$('details:not([open])',doc).forEach(function(x){x.setAttribute('data-pr-open','');x.open=true});root.classList.toggle('pc',!!o.comments);root.classList.toggle('ph',!!o.highlights);
    /* diagram nodes carry their highlight as a stroke: take it off for a print without highlights */
    if(!o.highlights)$$('.viz-out .hl-hit',doc).forEach(function(n){n.classList.remove('hl-hit');n.classList.add('hl-off')});prepared=true}
  function commentList(d,host,nameOf){host=host||doc;nameOf=nameOf||function(m){return m.author==='claude'?'Claude':'You'};var ts=(d.threads||[]).filter(function(t){return t.status!=='deleted'});if(!ts.length)return;
    var box=document.createElement('section');box.id='printComments';var h=document.createElement('h2');h.textContent='Comments ('+ts.length+')';box.appendChild(h);
    ts.forEach(function(t,i){var it=document.createElement('div');it.className='pcm';var q=document.createElement('div');q.className='pq';q.textContent=(i+1)+'. '+(t.anchor&&t.anchor.general?'General comment':'“'+((t.anchor&&t.anchor.quote)||'')+'”')+(t.status==='resolved'?' (resolved)':'');it.appendChild(q);
      (t.messages||[]).filter(function(m){return !m.deleted}).forEach(function(m){var p=document.createElement('div');p.className='pmsg';p.textContent=nameOf(m)+': '+m.text;it.appendChild(p)});box.appendChild(it)});
    host.appendChild(box)}
  // ---- HTML export: one self-contained, still-interactive file of the report ----
  // Kept: the report DOM as you see it (CSS inline, images/videos as data: URIs, outline, details, code with Copy,
  // tables with sort + filter, diagrams/charts drawn live by viz.js with the vendored libs inlined). Removed: hub-only
  // parts (comment column and authoring, Send to agent, top-bar tools, popovers, every hub script). The file makes no
  // network request: nothing in it fetches, links to the hub, or loads a library from outside.
  /* a human's real name when the data has it (team: message.who / message.by), else "You" */
  function realName(m){if(m.author==='claude')return 'Claude';var w=m.who||{},b=m.by||{};return w.name||b.name||w.login||b.login||'You'}
  function fileName(){var t=(($('.hero h1',doc)||{}).textContent||document.title||'report').replace(/[\\/:*?"<>|\u0000-\u001f]+/g,' ').replace(/\s+/g,' ').trim().slice(0,120);return (t||'report')+'.html'}
  function unwrap(n){var p=n.parentNode;while(n.firstChild)p.insertBefore(n.firstChild,n);p.removeChild(n)}
  function dataUri(url){return fetch(url).then(function(r){if(!r.ok)throw 0;return r.blob()}).then(function(b){return new Promise(function(ok,no){var f=new FileReader();f.onload=function(){ok(f.result)};f.onerror=no;f.readAsDataURL(b)})})}
  function txt(url){return fetch(url).then(function(r){if(!r.ok)throw 0;return r.text()})}
  /* the reader script inside the file: only local behaviour, no fetch, no storage */
  function reader(){var $$=function(s,r){return [].slice.call((r||document).querySelectorAll(s))},doc=document.getElementById('doc');
    $$('.tbl table',doc).forEach(function(t){var body=t.tBodies[0];if(!body)return;
      $$('th',t).forEach(function(th,ci){th.title='Click to sort';th.onclick=function(){var dir=th.dataset.dir==='asc'?'desc':'asc';$$('th',t).forEach(function(x){delete x.dataset.dir});th.dataset.dir=dir;
        var val=function(r){var s=((r.cells[ci]||{}).textContent||'').trim(),n=parseFloat(s.replace(/[, %]/g,''));return /^[-+]?[\d,.]+%?$/.test(s)&&!isNaN(n)?n:s.toLowerCase()};
        $$('tr',body).sort(function(a,b){var x=val(a),y=val(b),c=(typeof x==='number'&&typeof y==='number')?x-y:String(x).localeCompare(String(y),undefined,{numeric:true});return dir==='asc'?c:-c}).forEach(function(r){body.appendChild(r)})}});
      var w=t.closest('.tbl')||t.parentNode,f=w.previousElementSibling;if(!f||!f.classList.contains('filter'))return;
      var inp=f.querySelector('input'),cnt=f.querySelector('span'),n=body.rows.length;if(!inp)return;inp.value='';
      inp.oninput=function(){var q=inp.value.toLowerCase(),shown=0;$$('tr',body).forEach(function(r){var ok=!q||r.textContent.toLowerCase().indexOf(q)>=0;r.style.display=ok?'':'none';if(ok)shown++});if(cnt)cnt.textContent=q?shown+' of '+n:''}});
    $$('pre').forEach(function(p){var b=p.querySelector(':scope>button.copy');if(!b)return;b.onclick=function(){var c=p.cloneNode(true);$$('button.copy',c).forEach(function(x){x.remove()});var t=(c.querySelector('code')||c).textContent,done=function(){b.textContent='Copied';setTimeout(function(){b.textContent='Copy'},1200)};
      if(navigator.clipboard&&navigator.clipboard.writeText)navigator.clipboard.writeText(t).then(done,done);else done()}});
    var ob=document.getElementById('outlineBtn'),ol=document.getElementById('outline');if(ob&&ol)ob.onclick=function(){ol.classList.toggle('open')};
    var flash=function(n){n.scrollIntoView({block:'center'});n.classList.add('xflash');setTimeout(function(){n.classList.remove('xflash')},1400)};
    var list=document.getElementById('printComments');
    if(list){var th=function(id){return list.querySelector('details.pcm[data-t="'+id+'"]')};
      $$('mark.cm[data-t]').forEach(function(m){m.onclick=function(){var t=th(m.dataset.t);if(!t)return;t.hidden=false;t.open=true;flash(t)}});
      list.addEventListener('click',function(e){var t=e.target.closest&&e.target.closest('details.pcm');if(!t||(e.target.closest('summary')))return;if(!e.target.closest('.pmsg,.pgo'))return;e.preventDefault();var m=document.querySelector('mark.cm[data-t="'+t.dataset.t+'"]');if(m)flash(m)});
      var f='all',who=list.querySelector('.pwho'),apply=function(){$$('details.pcm',list).forEach(function(t){t.hidden=!((f==='all'||t.dataset.st===f)&&(!who||!who.value||t.dataset.who.indexOf('|'+who.value+'|')>=0))})};
      $$('.pf',list).forEach(function(b){b.onclick=function(){f=b.dataset.f;$$('.pf',list).forEach(function(x){x.classList.toggle('on',x===b)});apply()}});if(who)who.onchange=apply}
    if(ol)ol.addEventListener('click',function(e){var a=e.target.closest&&e.target.closest('a[href^="#"]');if(a&&innerWidth<=1380)ol.classList.remove('open')})}
  /* the exported comments list: one collapsible thread per comment, linked both ways with its passage, plus a filter */
  function richList(c,data){var box=$('#printComments',c);if(!box)return;var ts=(data.threads||[]).filter(function(t){return t.status!=='deleted'}),who={};
    $$('.pcm',box).forEach(function(it,i){var t=ts[i];if(!t)return;var dt=document.createElement('details');dt.className='pcm';dt.open=true;dt.dataset.t=t.id;dt.dataset.st=t.status==='resolved'?'resolved':'open';
      var ns=(t.messages||[]).filter(function(m){return !m.deleted}).map(realName);ns.forEach(function(n){who[n]=1});dt.dataset.who='|'+ns.join('|')+'|';
      var sm=document.createElement('summary');sm.appendChild($('.pq',it));dt.appendChild(sm);
      $$('.pmsg',it).forEach(function(m){dt.appendChild(m)});
      if($('mark.cm[data-t="'+t.id+'"]',c)){var go=document.createElement('a');go.className='pgo';go.href='#';go.textContent='Show in report';dt.appendChild(go);dt.classList.add('linked')}
      it.replaceWith(dt)});
    var bar=document.createElement('div');bar.className='pfil';
    ['all','open','resolved'].forEach(function(k){var b=document.createElement('button');b.type='button';b.dataset.f=k;b.className='pf'+(k==='all'?' on':'');b.textContent=k==='all'?'All':k==='open'?'Open':'Resolved';bar.appendChild(b)});
    var sel=document.createElement('select');sel.className='pwho';sel.setAttribute('aria-label','Filter by author');var o0=document.createElement('option');o0.value='';o0.textContent='Everyone';sel.appendChild(o0);
    Object.keys(who).sort().forEach(function(n){var op=document.createElement('option');op.value=n;op.textContent=n;sel.appendChild(op)});bar.appendChild(sel);
    box.insertBefore(bar,$('h2',box).nextSibling)}
  var HCSS='body{background:var(--bg)}#outline li.closed{display:list-item}#outline .car{display:none}'+
    '#printComments .pfil{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:8px 0 12px}#printComments .pf,#printComments .pwho{font:inherit;font-size:14px;min-height:36px;padding:0 12px;border-radius:8px;border:1px solid var(--bd);background:var(--card);color:var(--fg);cursor:pointer}#printComments .pf.on{border-color:var(--acc);background:var(--dir)}'+
    '#printComments details.pcm{border:1px solid var(--bd);border-radius:10px;padding:0 12px 8px;margin:8px 0;background:var(--card)}#printComments details.pcm>summary{padding:10px 0;font-weight:600}#printComments .pmsg{padding:2px 0}#printComments details.linked .pmsg{cursor:pointer}#printComments .pgo{font-size:13px}'+
    'mark.cm[data-t]{cursor:pointer}.xflash{outline:3px solid var(--acc);outline-offset:2px;border-radius:4px;transition:outline-color .8s}'+
    '.ro-box button,.ro-box input,.ro-box label,button.ro,input.ro{cursor:default!important;pointer-events:auto}button.ro:not(.chosen){opacity:.6;box-shadow:none!important;transform:none!important}button.ro:hover{filter:none!important}.ro-box .dstate::after{content:" (read-only in export)";color:var(--mut);font-size:12px}';
  var esc=function(t){return String(t).replace(/<\/script/gi,'<\\/script')};
  var VIZ_JS=null;$$('script').forEach(function(sc){if(/Mermaid \+ Vega-Lite upgrade/.test(sc.textContent.slice(0,200)))VIZ_JS=sc.textContent});
  window.__htmlExport=function(o,data){var c=root.cloneNode(true),b=$('body',c),d=$('#doc',c),head=$('head',c);
    c.removeAttribute('class');c.removeAttribute('data-theme');c.removeAttribute('style');
    var viz=$$('script.viz',c).map(function(x){return x.dataset.kind});
    $$('script:not(.viz),noscript,link,iframe,base,meta[http-equiv],.expp,#printComments,#composer,.menu,.blk-c,.car,#margin,aside.margin,#cbtn,#readbar,#searchBtn,#vseg,header.top .tr',c).forEach(function(n){n.remove()});
    if(b)[].slice.call(b.children).forEach(function(n){if(!(n.matches('header.top,.layout,#scrim,script.viz')))n.remove()}); /* sidebars, popovers, tool layers */
    $$('[role="dialog"],[popover]',c).forEach(function(n){if(!d||!d.contains(n))n.remove()});
    $$('mark.pend',c).forEach(unwrap);if(!(o.comments&&data))$$('mark.cm',c).forEach(unwrap);$$('mark.cm',c).forEach(function(m){m.classList.remove('bgn','cm-hit');m.removeAttribute('title')});$$('.cm-hit',c).forEach(function(n){n.classList.remove('cm-hit')});
    if(o.highlights)$$('.hl-off',c).forEach(function(n){n.classList.remove('hl-off');n.classList.add('hl-hit')});
    else{$$('mark.hlt',c).forEach(unwrap);$$('.hl-hit,.hl-off',c).forEach(function(n){n.classList.remove('hl-hit','hl-off')})}
    $$('#outline li.closed',c).forEach(function(n){n.classList.remove('closed')});$$('#outline,.outline',c).forEach(function(n){n.classList.remove('open')});
    $$('*',c).forEach(function(n){[].slice.call(n.attributes).forEach(function(a){if(/^on/i.test(a.name)||a.name==='contenteditable'||/^\s*javascript:/i.test(a.value))n.removeAttribute(a.name)})});
    /* links back into the hub (same site) would leave the file: keep the words, drop the link */
    $$('a[href]',c).forEach(function(a){var h=a.getAttribute('href');if(/^#/.test(h))return;if(!/^(https?:|mailto:)/i.test(h)||new URL(a.href,location.href).origin===location.origin){a.removeAttribute('href');a.removeAttribute('target')}});
    $$('.filter span',c).forEach(function(n){n.textContent=''});$$('.tbl tr',c).forEach(function(r){r.style.display=''});
    if(o.comments&&data&&d){commentList(data,d,realName);richList(c,data)}
    /* decisions and checklists: the saved choice stays, the controls are visibly read-only */
    $$('figure.decision button,figure.decision input,figure.decision textarea,figure.checklist input,input[data-cl]',c).forEach(function(n){n.setAttribute('disabled','');n.setAttribute('aria-disabled','true');n.setAttribute('title','Read-only in export');n.classList.add('ro')});
    $$('figure.decision,figure.checklist',c).forEach(function(f){f.setAttribute('title','Read-only in export');f.classList.add('ro-box')});
    $$('figure.decision .dundo,figure.decision textarea',c).forEach(function(n){n.remove()});
    var st=document.createElement('style');st.textContent=HCSS;head.appendChild(st);
    var meta=document.createElement('meta');meta.name='color-scheme';meta.content='light dark';head.appendChild(meta);
    var jobs=$$('img[src],video[src],source[src],video[poster]',c).map(function(m){m.removeAttribute('srcset');m.removeAttribute('loading');
      return Promise.all(['src','poster'].map(function(k){var v=m.getAttribute(k);if(!v||/^data:/.test(v))return;var u=new URL(v.replace(/#.*$/,''),location.href).href;
        return dataUri(u).then(function(x){m.setAttribute(k,x)}).catch(function(){m.removeAttribute(k)})}))});
    var libs=[],mm=viz.indexOf('mm')>=0,vl=viz.indexOf('vl')>=0;
    if(VIZ_JS&&(mm||vl))libs=(mm?['mermaid.min.js']:[]).concat(vl?['vega.min.js','vega-lite.min.js','vega-embed.min.js']:[]);
    var libP=libs.length?Promise.all(libs.map(function(n){return txt('/vendor/'+n)})).catch(function(){return null}):Promise.resolve(null);
    return Promise.all(jobs).then(function(){return libP}).then(function(code){
      var tail='<script>('+reader.toString()+')()<\/script>';
      if(code)tail+='\n<script>window.__VIZ_INLINE=1<\/script>\n'+code.filter(Boolean).map(function(x){return '<script>'+esc(x)+'<\/script>'}).join('\n')+'\n<script>'+esc(VIZ_JS.replace(/load\('\/vendor\/[^']*'\)/g,'Promise.resolve()'))+'<\/script>';
      return '<!doctype html>\n'+c.outerHTML.replace(/<\/body>(?![\s\S]*<\/body>)/,function(){return tail+'\n</'+'body>'})})}; // never the closing tag as one literal: the site export and --inline-libs insert at the page's closing body tag
  function download(html){var a=document.createElement('a'),u=URL.createObjectURL(new Blob([html],{type:'text/html'}));a.href=u;a.download=fileName();document.body.appendChild(a);a.click();a.remove();setTimeout(function(){URL.revokeObjectURL(u)},4000)}
  // a new format = one more row here: {id, label, go (the button text), run({comments, highlights})}
  var FORMATS=[{id:'pdf',label:'PDF',go:'Export PDF',run:function(o){prep(o);var go=function(){setTimeout(function(){window.print()},50)};
    if(!o.comments||!canHub)return go();
    fetch('comments').then(function(r){return r.json()}).then(function(d){commentList(d);go()}).catch(go)}},
    {id:'html',label:'HTML',go:'Export HTML',run:function(o){var make=function(d){return window.__htmlExport(o,d).then(download)};
      if(!o.comments||!canHub)return make(null);
      return fetch('comments').then(function(r){return r.json()}).then(make,function(){return make(null)})}}];
  window.__export=function(o){o=o||{};var p=window.__exportPrefs(),f=FORMATS.filter(function(x){return x.id===(o.format||p.format)})[0]||FORMATS[0];
    return f.run({comments:o.comments==null?p.comments:!!o.comments,highlights:o.highlights==null?p.highlights:!!o.highlights})};
  window.__pdf=function(withComments){window.__export({format:'pdf',comments:!!withComments})}; /* older callers */
  /* the browser's own Print (Ctrl/Cmd+P): the remembered highlights choice still applies */
  window.addEventListener('beforeprint',function(){if(!prepared)prep({comments:false,highlights:canHub&&window.__exportPrefs().highlights})});
  /* no-dialogs: after printing, take the print-only comments list and the print modes off the page again (the list
     stayed at the bottom of the page and confused the comments panel) */
  window.addEventListener('afterprint',unprep);
  var PCSS='.expp{position:fixed;z-index:80;width:min(300px,calc(100vw - 16px));box-sizing:border-box;padding:12px 14px;display:flex;flex-direction:column;background:var(--card);color:var(--fg);border:1px solid var(--bd);border-radius:12px;box-shadow:var(--shadow);font-size:13px;line-height:1.35;text-align:left}'+
    '.expp .exph{font-weight:700;font-size:14px;padding-bottom:6px}'+
    '.expp .expf{display:flex;align-items:center;gap:6px;min-height:44px}.expp .expk{flex:1;font-weight:600}'+
    '.expp .expo{font:inherit;font-weight:600;min-height:30px;padding:0 12px;border-radius:8px;border:1px solid var(--bd);background:none;color:var(--mut);cursor:pointer}'+
    '.expp .expo.on{border-color:var(--facc,var(--acc));color:var(--fg);background:var(--dir)}'+
    '.expp .expt{display:flex;align-items:center;gap:12px;min-height:48px;padding:4px 0;border-top:1px solid var(--bd);cursor:pointer;-webkit-user-select:none;user-select:none}'+
    '.expp .expx{flex:1;min-width:0;display:flex;flex-direction:column}.expp .expl{font-weight:600}.expp .exps{font-size:12px;color:var(--mut)}.expp .expn{border-top:1px solid var(--bd);padding:8px 0}'+
    '.expp .expsw{-webkit-appearance:none;appearance:none;flex:none;position:relative;width:38px;height:22px;margin:0;border-radius:11px;background:var(--mut);opacity:.55;cursor:pointer;transition:background .15s,opacity .15s}'+
    '.expp .expsw::after{content:"";position:absolute;top:2px;left:2px;width:18px;height:18px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.3);transition:transform .15s}'+
    '.expp .expsw:checked{background:var(--facc,var(--acc));opacity:1}.expp .expsw:checked::after{transform:translateX(16px)}'+
    '.expp .expsw:focus-visible,.expp .expo:focus-visible,.expp .expgo:focus-visible{outline:2px solid var(--facc,var(--acc));outline-offset:2px}.expp .expsw:disabled{opacity:.3;cursor:not-allowed}'+
    '.expp .exprow{display:flex;justify-content:flex-end;border-top:1px solid var(--bd);padding-top:12px}'+
    '.expp .expgo{font:inherit;font-weight:600;min-height:36px;padding:0 16px;border-radius:8px;border:1px solid var(--facc,var(--acc));background:var(--facc,var(--acc));color:#fff;cursor:pointer}'+
    '@media (hover:none){.expp{font-size:15px}.expp .exps{font-size:13px}.expp .expt{min-height:56px}.expp .expo{min-height:40px}.expp .expgo{min-height:44px;flex:1}}'+
    '@media (prefers-reduced-motion:reduce){.expp .expsw,.expp .expsw::after{transition:none}}@media print{.expp{display:none!important}}';
  window.__exportPanel=function(hd,close){hd=hd||document;
    if(!hd.getElementById('expp-css')){var s=hd.createElement('style');s.id='expp-css';s.textContent=PCSS;hd.head.appendChild(s)}
    var mk=function(t,c,x){var e=hd.createElement(t);if(c)e.className=c;if(x!=null)e.textContent=x;return e};
    var p=mk('div','expp'),prefs=window.__exportPrefs(),fmt=FORMATS.filter(function(f){return f.id===prefs.format})[0]||FORMATS[0],go=mk('button','expgo'),fr=mk('div','expf'),opts=[];
    p.setAttribute('role','dialog');p.setAttribute('aria-label','Export');go.type='button';
    p.appendChild(mk('div','exph','Export'));
    fr.setAttribute('role','radiogroup');fr.setAttribute('aria-label','Format');fr.appendChild(mk('span','expk','Format'));
    function paint(){opts.forEach(function(b){var on=b.dataset.format===fmt.id;b.classList.toggle('on',on);b.setAttribute('aria-checked',on?'true':'false')});go.textContent=fmt.go}
    FORMATS.forEach(function(f){var b=mk('button','expo',f.label);b.type='button';b.setAttribute('role','radio');b.dataset.format=f.id;b.onclick=function(){fmt=f;prefs=window.__exportPrefs({format:f.id});paint()};opts.push(b);fr.appendChild(b)});
    p.appendChild(fr);
    [['comments','Include comments','As a list after the report'],['highlights','Include highlights','Keep their colour marks']].forEach(function(r){
      var l=mk('label','expt'),tx=mk('span','expx'),c=mk('input','expsw');c.type='checkbox';c.setAttribute('role','switch');c.dataset.exp=r[0];c.checked=canHub&&prefs[r[0]];c.disabled=!canHub;
      c.onchange=function(){var v={};v[r[0]]=c.checked;prefs=window.__exportPrefs(v)};
      tx.appendChild(mk('span','expl',r[1]));tx.appendChild(mk('span','exps',r[2]));l.appendChild(tx);l.appendChild(c);p.appendChild(l)});
    if(!canHub)p.appendChild(mk('div','exps expn','Open this report from the report hub to include comments and highlights.'));
    go.onclick=function(){var o={format:fmt.id,comments:canHub&&prefs.comments,highlights:canHub&&prefs.highlights};if(close)close();window.__export(o)};
    var row=mk('div','exprow');row.appendChild(go);p.appendChild(row);paint();return p};
  /* the report page's own buttons: Export ▾ in the top bar; under 600px it lives in the ⋯ button instead */
  var pop=null,popBy=null;
  function closeExp(back){if(!pop)return;pop.remove();pop=null;if(popBy){popBy.setAttribute('aria-expanded','false');if(back)popBy.focus({preventScroll:true})}popBy=null}
  function openExp(a){pop=window.__exportPanel(document,closeExp);document.body.appendChild(pop);popBy=a;a.setAttribute('aria-expanded','true');
    var r=a.getBoundingClientRect(),w=pop.offsetWidth;pop.style.top=(r.bottom+8)+'px';pop.style.left=Math.max(8,Math.min(r.right-w,innerWidth-w-8))+'px';$('.expgo',pop).focus({preventScroll:true})}
  ['#exportBtn','#topMore'].forEach(function(s){var b=$(s);if(b)b.onclick=function(){if(pop){var same=popBy===b;closeExp();if(same)return}openExp(b)}});
  document.addEventListener('pointerdown',function(e){if(pop&&!pop.contains(e.target)&&!(e.target.closest&&e.target.closest('#exportBtn,#topMore')))closeExp()},true);
  document.addEventListener('keydown',function(e){if(e.key==='Escape'&&pop){e.stopPropagation();closeExp(true)}},true);
  // ==== [/lane export] ====
})();
