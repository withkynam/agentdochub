// ---- Author filter: who wrote in a comment thread (pure, no DOM; unit test: scripts/__tests__/author-filter.test.mjs).
// One key per author:
//   'agent:<kind>'  an agent. The kind comes from the author registry (report/authors.js, Authors.kindOf): 'claude'
//                   today (update notes are Claude's too); a new agent is one registry entry, nothing here changes.
//   'me'            my own messages (isMine(message) says so)
//   'h:<id>'        another person: GitHub login, else email, else name (lower case)
// A thread COUNTS FOR an author when they started it OR replied in it. Several selected authors = any of them.
(function(root){
  // an agent message's kind, from the registry (without it, e.g. a bare test: the author field)
  function agentKind(m){if(!m||m.author!=='claude')return '';var R=root.Authors;return (R&&R.kindOf&&R.kindOf({author:'claude',agent:m.agent}))||'claude'}
  function keyOf(m,isMine){var ak=agentKind(m);if(ak)return 'agent:'+ak;if(!isMine||isMine(m))return 'me';
    var w=m.who||{},b=m.by||{};return 'h:'+String(w.login||b.email||b.name||w.name||'teammate').toLowerCase()}
  function live(t){return (t.messages||[]).filter(function(m){return !m.deleted})}
  function threadKeys(t,isMine){var seen={},out=[];live(t).forEach(function(m){var k=keyOf(m,isMine);if(!seen[k]){seen[k]=1;out.push(k)}});return out}
  // every author in these threads: me first, then people in order of first message, then agents.
  // {key, kind:'me'|'human'|'agent', agent, n (threads they are in), who, by, sample (their first message: what
  //  Authors.stamp / Authors.meta take to colour them), agents:[message.agent...]}
  function list(threads,isMine){var by={},out=[];(threads||[]).forEach(function(t){var inT={};live(t).forEach(function(m){var k=keyOf(m,isMine),a=by[k];
      if(!a){a=by[k]={key:k,kind:k==='me'?'me':k.indexOf('agent:')===0?'agent':'human',agent:k.indexOf('agent:')===0?k.slice(6):'',n:0,who:null,by:null,sample:m,agents:[]};out.push(a)}
      if(!inT[k]){inT[k]=1;a.n++}if(!a.who&&m.who)a.who=m.who;if(!a.by&&m.by)a.by=m.by;if(a.kind==='agent'&&m.agent)a.agents.push(m.agent)})});
    var rank={me:0,human:1,agent:2};return out.map(function(a,i){return {a:a,i:i}}).sort(function(x,y){return rank[x.a.kind]-rank[y.a.kind]||x.i-y.i}).map(function(x){return x.a})}
  // the saved choice, without authors who have no comments here (any more)
  function effective(sel,authors){var have={};(authors||[]).forEach(function(a){have[a.key]=1});return (sel||[]).filter(function(k,i,l){return have[k]&&l.indexOf(k)===i})}
  function match(t,sel,isMine){if(!sel||!sel.length)return true;return threadKeys(t,isMine).some(function(k){return sel.indexOf(k)>=0})}
  // the numbers on the Open / Unread / Resolved / All chips, for the selected authors only (none selected = everyone)
  function counts(threads,sel,isMine,isUnread){var pool=(threads||[]).filter(function(t){return match(t,sel,isMine)});
    return {open:pool.filter(function(t){return t.status==='open'}).length,unread:isUnread?pool.filter(isUnread).length:0,resolved:pool.filter(function(t){return t.status==='resolved'}).length,all:pool.length}}
  function toggle(sel,key){var out=(sel||[]).filter(function(k){return k!==key});if(out.length===(sel||[]).length)out.push(key);return out}
  root.AuthorFilter={keyOf:keyOf,threadKeys:threadKeys,list:list,effective:effective,match:match,counts:counts,toggle:toggle};
})(typeof window!=='undefined'?window:globalThis);
