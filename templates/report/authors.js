// authors: the ONE registry of "who wrote it" colours for the report page and the hub (hub loads it at ui/authors.js).
//   human comment threads = purple, decisions = yellow, Claude = orange, each other agent = its own entry.
// To add an agent: add ONE entry to KINDS below (see references/report-standard.md "Adding an agent"). Nothing else.
// An entry: { label, color, bg?, dark?: {color, bg}, agent?: true, mark?: {svg} | {text}, palette?: [{color, bg?}] }
//   color   any CSS colour. An agent's must be a literal (#RRGGBB): its mark is drawn in it.
//   bg      the soft tint behind anchored text and marks; default = color at 22 %.
//   mark    the avatar / icon: inline SVG shapes (viewBox 0 0 24 24) or 1-2 letters. Humans show their face or initials.
//   palette several colours, one fixed per person (hashed from their login): teammates.
// How a page uses it: __authors.stamp(el, thing) sets data-kind (who started it) and data-ak (the last agent that
// wrote in it); CSS then reads --k / --kbg / --kmark (and --ak / --akbg / --akmark). No colour literal outside this file.
(function(root){
  var RAY='M12 1.5 13.5 10 12 12 10.5 10z',SPARK='';for(var a=0;a<360;a+=45)SPARK+='<path transform="rotate('+a+' 12 12)" d="'+RAY+'"/>';
  var KINDS={
    you:{label:'You',color:'var(--facc)'},
    teammate:{label:'Teammate',palette:[{color:'#2E9F6B'},{color:'#D9488B'},{color:'#3B82D6'}]},
    claude:{label:'Claude',agent:true,color:'#D97757',mark:{svg:SPARK}},
    codex:{label:'Codex',agent:true,color:'#0E9AA7',mark:{text:'Cx'}},
    decision:{label:'Decision',color:'var(--swatch)',bg:'var(--mid,color-mix(in srgb,var(--swatch) 22%,transparent))'} // the page's own "open / watch" yellow
  };
  var DEFAULT_AGENT='claude'; // an agent message that names no app, or one the registry does not know
  function tint(c){return 'color-mix(in srgb,'+c+' 22%,transparent)'}
  function markUrl(e){var m=e.mark;if(!m)return 'none';
    var inner=m.svg?'<g fill="'+e.color+'">'+m.svg+'</g>':'<text x="12" y="16.5" text-anchor="middle" font-family="system-ui,sans-serif" font-size="12" font-weight="700" fill="'+e.color+'">'+String(m.text).replace(/[<>&"]/g,'')+'</text>';
    return 'url("data:image/svg+xml,'+('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">'+inner+'</svg>').replace(/"/g,'%22').replace(/#/g,'%23').replace(/</g,'%3C').replace(/>/g,'%3E')+'")'}
  // the variants of a kind: one, or one per palette colour
  function vars(name){var e=KINDS[name];return e.palette?e.palette.map(function(p,i){return {id:name+'-'+i,sel:'[data-kv="'+i+'"]',e:p}}):[{id:name,sel:'',e:e}]}
  // the CSS block generated from the registry: root tokens (--k-<kind>, -bg, -mark) + what [data-kind] / [data-ak] set
  function css(){var rootT=[],dark=[],rules=[];
    Object.keys(KINDS).forEach(function(name){vars(name).forEach(function(v,i){var e=v.e,t='--k-'+v.id;
      rootT.push(t+':'+e.color,t+'-bg:'+(e.bg||tint(e.color)),t+'-mark:'+markUrl(e));
      if(e.dark)dark.push(t+':'+e.dark.color,t+'-bg:'+(e.dark.bg||tint(e.dark.color)));
      var set=function(p){return '--'+p+':var('+t+');--'+p+'bg:var('+t+'-bg);--'+p+'mark:var('+t+'-mark)'};
      if(v.sel&&!i)rules.push('[data-kind="'+name+'"]{'+set('k')+'}'); // no variant given: the first colour
      rules.push('[data-kind="'+name+'"]'+v.sel+'{'+set('k')+'}');
      if(KINDS[name].agent)rules.push('[data-ak="'+name+'"]{'+set('ak')+'}')})});
    var d=dark.join(';');
    return ':root{'+rootT.join(';')+'}\n'+(d?'@media (prefers-color-scheme: dark){:root:not([data-theme="light"]){'+d+'}}\n:root[data-theme="dark"]{'+d+'}\n':'')+rules.join('\n')+'\n'}
  function hash(k){k=String(k||'');var h=0;for(var i=0;i<k.length;i++)h=(h*31+k.charCodeAt(i))>>>0;return h}
  function isAgent(n){return !!(n&&KINDS.hasOwnProperty(n)&&KINDS[n].agent)}
  var A={KINDS:KINDS,css:css,
    // is this message mine? The report page sets it (comments.js isMine); alone, a message with no writer record is mine
    mine:function(m){return !m.by},
    // kindOf(thread | message | decision | hub Inbox item | element | kind name) -> a key of KINDS ('' = not an author thing)
    kindOf:function(x){
      if(!x)return '';
      if(typeof x==='string')return KINDS.hasOwnProperty(x)?x:'';
      if(x.nodeType===1)return x.getAttribute('data-kind')||(x.classList.contains('decision')?'decision':'');
      if(x.messages)return A.kindOf(x.messages[0]||{author:'you'}); // a thread: who started it (an update note is the agent's)
      if(x.kind==='decision'||x.type==='decision'||x.options)return 'decision';
      if(x.report&&x.target){var w=x.who||{};return isAgent(w.app)?w.app:isAgent(w.login)?w.login:x.who&&(x.kind==='reply'||x.kind==='mention')?'teammate':''} // a hub Inbox item
      if(x.author==='claude'){var app=x.agent&&x.agent.app;return isAgent(app)?app:DEFAULT_AGENT} // author 'claude' = written by an agent
      return A.mine(x)?'you':'teammate'},
    // which palette colour (teammates: fixed per person)
    variant:function(x){if(x&&x.messages)x=x.messages[0]||{};var k=A.kindOf(x),e=KINDS[k];if(!e||!e.palette)return '';
      var w=(x&&x.who)||{},by=(x&&x.by)||{};return String(hash(w.login||by.email||by.name||w.name||'Teammate')%e.palette.length)},
    // the last agent that wrote in a thread ('' = none)
    lastAgent:function(t){var ms=((t&&t.messages)||[]).filter(function(m){return m.author==='claude'});return ms.length?A.kindOf(ms[ms.length-1]):''},
    label:function(x){var e=KINDS[A.kindOf(x)];return e?e.label:''},
    // stamp(el, thing): the element now reads that kind's tokens. A thread also gets data-ak when an agent wrote in it.
    stamp:function(el,x){var k=A.kindOf(x);if(!el)return el;
      if(k){el.setAttribute('data-kind',k);var v=A.variant(x);if(v!=='')el.setAttribute('data-kv',v);else el.removeAttribute('data-kv')}else{el.removeAttribute('data-kind');el.removeAttribute('data-kv')}
      var ak=x&&x.messages?A.lastAgent(x):'';if(ak)el.setAttribute('data-ak',ak);else el.removeAttribute('data-ak');return el},
    // an agent's avatar: its mark on a soft disc
    avatar:function(x){var k=A.kindOf(x),s=document.createElement('span');s.className='av glyph '+k;s.setAttribute('data-kind',k);s.setAttribute('role','img');s.setAttribute('aria-label',A.label(k));return s},
    // every kind name, in registry order
    kinds:function(){return Object.keys(KINDS)},
    // meta(kind name | thing) -> {kind, label, agent, color, bg, mark, avatar()}: what another part needs to draw this author.
    //   color / bg / mark are CSS values (var(--k-<kind>) etc.), valid anywhere on the page. avatar() = a new avatar element
    //   (an agent: its mark; a person: an empty disc in their colour, the caller adds the face or initials).
    meta:function(x){var k=A.kindOf(x),e=KINDS[k];if(!e)return null;var v=typeof x==='string'?'':A.variant(x),id=k+(e.palette?'-'+(v||'0'):'');
      return {kind:k,variant:v,label:e.label,agent:!!e.agent,color:'var(--k-'+id+')',bg:'var(--k-'+id+'-bg)',mark:'var(--k-'+id+'-mark)',
        avatar:function(){if(e.agent)return A.avatar(k);var s=document.createElement('span');s.className='av';return A.stamp(s,x)}}},
    // add or change a kind at run time (tests, plugins); the CSS block is rebuilt
    add:function(name,entry){KINDS[name]=entry;A.inject()},
    inject:function(){if(typeof document==='undefined')return;var s=document.getElementById('author-kinds');
      if(!s){s=document.createElement('style');s.id='author-kinds';document.head.appendChild(s)}s.textContent=css()}
  };
  root.__authors=root.Authors=A;A.inject();
})(typeof window!=='undefined'?window:globalThis);
