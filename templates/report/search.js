// Search inside a report: "Search" in the middle switch of the top bar, "/" or Cmd/Ctrl+F.
// A search box opens INLINE at the top of the content, in whatever view is on, and the content below filters in place:
//   report view -> a list of matching snippets, grouped by section, each with Jump;
//   Decisions / Highlights list -> their rows filter to the matching ones.
// Part 1 is the matcher (pure, no DOM; unit-tested in scripts/__tests__/search.test.mjs).
// Part 2 is the page part. The matcher is a plain-JS port of a MiniSearch-based transcript search:
// fold case + accents, light English stems, prefix, typo (fuzzy), a low-weight sound key,
// many words joined with OR and ranked (BM25). No library, no network.
(function(root){
  'use strict';
  // ================= Part 1: matcher =================
  var PHONETIC_WEIGHT=0.3,PREFIX_WEIGHT=0.375,FUZZY_WEIGHT=0.45,K1=1.2,B=0.7;
  var WORD_RE=/[\p{L}\p{N}]+(?:['’][\p{L}]+)?/gu;
  // lowercase, strip accents (Vietnamese đ too)
  function foldText(s){return String(s).normalize('NFD').replace(/\p{M}+/gu,'').replace(/[đĐ]/g,'d').toLowerCase()}
  var STEM_RULES=[[/ies$/,'y'],[/ied$/,'y'],[/(ss)es$/,'$1'],[/([sxz]|ch|sh)es$/,'$1'],[/ments?$/,''],[/ness$/,''],[/ingly$/,''],[/edly$/,''],[/ing$/,''],[/ed$/,''],[/ly$/,''],[/ers?$/,''],[/([^s])s$/,'$1']];
  // light English suffix stripping; short and non-English words are left alone
  function stem(word){var w=String(word).replace(/['’]s$/,'').replace(/['’]/g,'');if(w.length<=3)return w;
    for(var i=0;i<STEM_RULES.length;i++){var re=STEM_RULES[i][0];if(!re.test(w))continue;var next=w.replace(re,STEM_RULES[i][1]);if(next.length<3)return w;w=next;break}
    if(/([bdfgklmnprt])\1$/.test(w)&&w.length>3)w=w.slice(0,-1); // running -> runn -> run
    if(w.length>3&&w.charAt(w.length-1)==='e')w=w.slice(0,-1);   // make / making meet
    return w}
  // common irregular forms no suffix rule can reach: "sent" also counts as "send", "built" as "build"
  var IRREG={sent:'send',built:'build',made:'make',ran:'run',wrote:'write',written:'write',found:'find',kept:'keep',took:'take',taken:'take',gave:'give',given:'give',went:'go',gone:'go',did:'do',done:'do',seen:'see',got:'get',came:'come',knew:'know',known:'know',thought:'think',told:'tell',said:'say',lost:'lose',paid:'pay',held:'hold',brought:'bring',bought:'buy',chose:'choose',chosen:'choose',broke:'break',broken:'break',began:'begin',begun:'begin',drew:'draw',drawn:'draw',fell:'fall',felt:'feel',sold:'sell',shown:'show',spoke:'speak',spoken:'speak',spent:'spend',stood:'stand',understood:'understand',hidden:'hide',meant:'mean',caught:'catch',taught:'teach',grew:'grow',grown:'grow',threw:'throw',thrown:'throw',drove:'drive',driven:'drive',sought:'seek',slept:'sleep',swept:'sweep',dealt:'deal',stuck:'stick',struck:'strike',heard:'hear',laid:'lay',fed:'feed',fought:'fight',forgot:'forget',forgotten:'forget',froze:'freeze',frozen:'freeze',shook:'shake',shaken:'shake',stole:'steal',stolen:'steal',woke:'wake',wore:'wear',worn:'wear',men:'man',women:'woman',children:'child',people:'person',mice:'mouse',feet:'foot'};
  // index keys of a word: its stem, plus the folded word when different (so a typo is one edit from the full word),
  // plus the base of an irregular form
  function lexKeys(word){var f=foldText(word),folded=f.replace(/['’]/g,''),st=stem(f),out=folded&&folded!==st?[st,folded]:[st],base=IRREG.hasOwnProperty(folded)?stem(IRREG[folded]):'';if(base&&out.indexOf(base)<0)out.unshift(base);return out}
  // small Metaphone-style sound key: phone/fone, night/nite, Kathy/Cathy share one
  function phoneticKey(word){var w=foldText(word).replace(/[^a-z]/g,'');if(!w)return '';
    w=w.replace(/^(kn|gn|pn|wr|ps)/,function(m){return m.slice(1)}).replace(/^x/,'s').replace(/^wh/,'w').replace(/mb$/,'m').replace(/ph/g,'f').replace(/gh(?![aeiou])/g,'').replace(/gh/g,'g')
      .replace(/tch/g,'ch').replace(/sch/g,'sk').replace(/sh|ti(?=[ao])/g,'X').replace(/ch/g,'X').replace(/th/g,'0').replace(/dg(?=[eiy])/g,'j').replace(/c(?=[eiy])/g,'s').replace(/ck/g,'k')
      .replace(/[cq]/g,'k').replace(/g(?=[eiy])/g,'j').replace(/x/g,'ks').replace(/z/g,'s').replace(/v/g,'f').replace(/d/g,'t').replace(/b/g,'p');
    var first=w.charAt(0),head='aeiou'.indexOf(first)>=0?'A':first;
    var rest=w.slice(1).replace(/[wy](?![aeiou])/g,'').replace(/h(?![aeiou])/g,'').replace(/[aeiouhwy]/g,'').replace(/(.)\1+/g,'$1');
    return (head+rest).replace(/(.)\1+/g,'$1').slice(0,6)}
  // edit distance where two swapped neighbours count as ONE edit ("plna" -> "plan"); gives up (returns max+1)
  // as soon as it must exceed max. Only the band |i-j|<=max is worked out.
  var ROW=96,rowA=new Int32Array(ROW+2),rowB=new Int32Array(ROW+2),rowC=new Int32Array(ROW+2);
  function editDistance(a,b,max){var la=a.length,lb=b.length,big=max+1;if(Math.abs(la-lb)>max)return big;if(a===b)return 0;if(lb>=ROW)return big;
    var pp=rowA,prev=rowB,cur=rowC,i,j;for(j=0;j<=lb;j++){prev[j]=j;pp[j]=big}
    for(i=1;i<=la;i++){for(j=0;j<=lb;j++)cur[j]=big;if(i<=max)cur[0]=i;
      var lo=Math.max(1,i-max),hi=Math.min(lb,i+max),best=cur[0],ca=a.charCodeAt(i-1);
      for(j=lo;j<=hi;j++){var cb=b.charCodeAt(j-1),v=prev[j-1]+(ca===cb?0:1),up=prev[j]+1,left=cur[j-1]+1;if(up<v)v=up;if(left<v)v=left;
        if(i>1&&j>1&&ca===b.charCodeAt(j-2)&&a.charCodeAt(i-2)===cb&&pp[j-2]+1<v)v=pp[j-2]+1;
        if(v>big)v=big;cur[j]=v;if(v<best)best=v}
      if(best>max)return big;var t=pp;pp=prev;prev=cur;cur=t}
    return prev[lb]>max?big:prev[lb]}
  function maxEdits(term){return term.length>=7?Math.round(term.length*0.25):term.length>=4?1:0}
  // per-word caches: a long report repeats the same few thousand words
  var wordCache=new Map(),soundCache=new Map();
  function wordInfo(surface){var c=wordCache.get(surface);if(!c){if(wordCache.size>60000)wordCache.clear();c={keys:lexKeys(surface)};wordCache.set(surface,c)}return c}
  function sound(key){var c=soundCache.get(key);if(c===undefined){if(soundCache.size>60000)soundCache.clear();c=phoneticKey(key);soundCache.set(key,c)}return c}
  // docs: [{text, ...}]; the index keeps the docs array as given (callers put kind, section, element on each doc)
  function buildIndex(docs){var post=new Map(),len=new Float64Array(docs.length),total=0;
    function add(key,i){var p=post.get(key);if(!p){p=[];post.set(key,p)}var n=p.length;if(n&&p[n-2]===i)p[n-1]++;else p.push(i,1)}
    for(var i=0;i<docs.length;i++){var words=String(docs[i].text||'').toLowerCase().match(WORD_RE)||[];len[i]=words.length;total+=words.length;
      for(var j=0;j<words.length;j++){var info=wordInfo(words[j]);for(var k=0;k<info.keys.length;k++)if(info.keys[k])add(info.keys[k],i)}}
    var vocab=[];post.forEach(function(_,key){vocab.push(key)});vocab.sort();
    return {docs:docs,post:post,vocab:vocab,len:len,avg:docs.length?Math.max(1,total/docs.length):1,memo:new Map()}}
  function lowerBound(arr,x){var lo=0,hi=arr.length;while(lo<hi){var mid=(lo+hi)>>1;if(arr[mid]<x)lo=mid+1;else hi=mid}return lo}
  // Every index key one query word can match, with a weight (weights as in MiniSearch):
  //   always  the word, its stem, words that start with it (send -> sending), and for a word of 5+ letters words one
  //           typo away that start with the same letter (pricng -> pricing);
  //   only when all that finds nothing: looser typos (4-letter words, two typos on long words) and sound-alikes.
  // So a short word that IS in the report never drags in look-alikes ("test" does not show "text").
  function expand(index,word){var hit=index.memo.get(word);if(hit)return hit;var out=new Map(),keys=wordInfo(word).keys,vocab=index.vocab;
    function put(key,w){if((out.get(key)||0)<w)out.set(key,w)}
    keys.forEach(function(q){if(!q)return;if(index.post.has(q))put(q,1);
      if(q.length>=2)for(var i=lowerBound(vocab,q);i<vocab.length&&vocab[i].lastIndexOf(q,0)===0;i++){var d=vocab[i].length-q.length;if(d)put(vocab[i],PREFIX_WEIGHT*q.length/(q.length+0.3*d))}});
    var none=!out.size,full=keys[keys.length-1];
    if(full&&full.length>=5){var c0=full.charCodeAt(0);for(var a=lowerBound(vocab,full.charAt(0));a<vocab.length&&vocab[a].charCodeAt(0)===c0;a++){var tv=vocab[a];if(tv.length<5||Math.abs(tv.length-full.length)>1||out.has(tv))continue;if(editDistance(full,tv,1)===1)put(tv,FUZZY_WEIGHT*full.length/(full.length+1))}}
    if(none)keys.forEach(function(q){var max=q?maxEdits(q):0;if(max)for(var j=0;j<vocab.length;j++){var t=vocab[j];if(Math.abs(t.length-q.length)>max)continue;var e=editDistance(q,t,max);if(e<=max)put(t,FUZZY_WEIGHT*q.length/(q.length+e))}});
    if(none){var q=keys[keys.length-1],code=q.length>=4?sound(q):'';// same sound, about the same length, not a wholly different spelling
      if(code.length>=2){var far=Math.ceil(q.length*0.5);for(var k=0;k<vocab.length;k++){var v=vocab[k];if(Math.abs(v.length-q.length)<=2&&sound(v)===code&&editDistance(q,v,far)<=far)put(v,PHONETIC_WEIGHT)}}}
    if(index.memo.size>400)index.memo.clear();index.memo.set(word,out);return out}
  // Matches ANY word of the query. -> {hits:[{i,score,n}] (n = how many DISTINCT query words the block holds; most
  // words first, then score), keys:Set of matched index keys, kw:Map key -> bit mask of the query words it stands for,
  // words:n, list:[the query words]}. Up to 30 words are told apart.
  function search(index,query){var qWords=[],seen={};(String(query||'').toLowerCase().match(WORD_RE)||[]).forEach(function(w){if(!seen[w]&&qWords.length<30){seen[w]=1;qWords.push(w)}});
    var N=index.docs.length,keys=new Set(),kw=new Map();if(!qWords.length||!N)return {hits:[],keys:keys,kw:kw,words:0,list:[]};
    var score=new Float64Array(N),count=new Uint8Array(N),word=new Float64Array(N),touched=[];
    for(var w=0;w<qWords.length;w++){var ex=expand(index,qWords[w]),mine=[],bit=1<<w;
      ex.forEach(function(weight,key){keys.add(key);kw.set(key,(kw.get(key)||0)|bit);var p=index.post.get(key),df=p.length/2,idf=Math.log(1+(N-df+0.5)/(df+0.5));
        for(var x=0;x<p.length;x+=2){var d=p[x],tf=p[x+1],s=weight*idf*tf*(K1+1)/(tf+K1*(1-B+B*index.len[d]/index.avg));if(!word[d])mine.push(d);if(s>word[d])word[d]=s}});
      for(var m=0;m<mine.length;m++){var dd=mine[m];if(!count[dd])touched.push(dd);score[dd]+=word[dd];count[dd]++;word[dd]=0}}
    var hits=[];for(var t=0;t<touched.length;t++){var id=touched[t];hits.push({i:id,score:score[id],n:count[id]})}
    hits.sort(function(a,b){return b.n-a.n||b.score-a.score||a.i-b.i});
    return {hits:hits,keys:keys,kw:kw,words:qWords.length,list:qWords}}
  function bitsOf(tok,kw){var ks=wordInfo(tok).keys,m=0;for(var k=0;k<ks.length;k++)m|=kw.get(ks[k])||0;return m}
  function pop(m){var n=0;while(m){n+=m&1;m>>>=1}return n}
  // The order results are shown in for a query of several words:
  //   1 how many distinct words a block holds (2/2 before 1/2);
  //   2 the exact phrase (the words next to each other, in the order typed);
  //   3 closeness: the shortest run of words in the block that holds all its matched words (span, in words);
  //   4 the score (rarer words and shorter blocks count more); then report order.
  // -> [{i,n,phrase,span,score}]. Only the first `limit` hits are measured for phrase and span (the rest keep their order).
  function rank(index,res,limit){var out=[],nq=res.words,lim=limit||400;
    res.hits.forEach(function(h,idx){var r={i:h.i,n:h.n,score:h.score,phrase:false,span:h.n>1?1e9:1};
      if(nq>1&&h.n>1&&idx<lim){var toks=String(index.docs[h.i].text||'').toLowerCase().match(WORD_RE)||[],ms=[],T=toks.length,p;for(p=0;p<T;p++)ms.push(bitsOf(toks[p],res.kw));
        // shortest window that holds every word this block matches
        var all=0;for(p=0;p<T;p++)all|=ms[p];var need=pop(all),cnt=new Int32Array(nq),have=0,lo=0,best=1e9;
        for(p=0;p<T;p++){var mk=ms[p];if(!mk)continue;for(var b=0;b<nq;b++)if(mk>>b&1){if(!cnt[b])have++;cnt[b]++}
          while(have===need){if(p-lo+1<best)best=p-lo+1;var ml=ms[lo];for(var c=0;c<nq;c++)if(ml>>c&1){cnt[c]--;if(!cnt[c])have--}lo++}}
        r.span=best;
        if(h.n===nq)for(p=0;p+nq<=T&&!r.phrase;p++){var ok=true;for(var j=0;j<nq&&ok;j++)ok=!!(ms[p+j]>>j&1);r.phrase=ok}}
      out.push(r)});
    out.sort(function(a,b){return b.n-a.n||(b.phrase?1:0)-(a.phrase?1:0)||a.span-b.span||b.score-a.score||a.i-b.i});return out}
  // [start,end) offsets of the words in `text` that the search matched
  function ranges(text,keys){var out=[],re=new RegExp(WORD_RE.source,'gu'),m;text=String(text);
    while((m=re.exec(text))){var info=wordInfo(m[0].toLowerCase()),ok=false;for(var k=0;!ok&&k<info.keys.length;k++)ok=keys.has(info.keys[k]);if(ok)out.push([m.index,m.index+m[0].length])}
    return out}
  // a short piece of `text` around the first match: {text, ranges (shifted), head, tail (true = cut there)}
  function snippet(text,rs,max){text=String(text);max=max||150;if(text.length<=max)return {text:text,ranges:rs,head:false,tail:false};
    var first=rs.length?rs[0][0]:0,start=Math.max(0,first-Math.round(max*0.3));if(start){var sp=text.indexOf(' ',start);if(sp>=0&&sp<first)start=sp+1}
    var end=Math.min(text.length,start+max);if(end<text.length){var ls=text.lastIndexOf(' ',end);if(ls>start+max*0.6)end=ls}
    var out=[];rs.forEach(function(r){if(r[0]>=start&&r[1]<=end)out.push([r[0]-start,r[1]-start])});
    return {text:text.slice(start,end),ranges:out,head:start>0,tail:end<text.length}}
  // [start,end,mask] of every matched word in `text` (mask = which query words it stands for)
  function marks(text,res){var out=[],re=new RegExp(WORD_RE.source,'gu'),m;text=String(text);while((m=re.exec(text))){var b=bitsOf(m[0].toLowerCase(),res.kw);if(b)out.push([m.index,m.index+m[0].length,b])}return out}
  function piece(text,ms,from,size){var start=Math.max(0,from-Math.round(size*0.25));if(start){var sp=text.indexOf(' ',start);if(sp>=0&&sp<from)start=sp+1;else start=from}
    var end=Math.min(text.length,start+size);if(end<text.length){var ls=text.lastIndexOf(' ',end);if(ls>start+size*0.6)end=ls}
    var rs=[],bits=0;ms.forEach(function(r){if(r[0]>=start&&r[1]<=end){rs.push([r[0]-start,r[1]-start]);bits|=r[2]}});
    return {text:text.slice(start,end),ranges:rs,head:start>0,tail:end<text.length,s:start,e:end,bits:bits}}
  // What a result shows of a long block: the stretch that holds the most DISTINCT matched words; when the words sit
  // far apart, two shorter stretches, so every matched word is on screen. -> [{text,ranges,head,tail}] in text order
  function excerpt(text,ms,max){text=String(text);max=max||220;if(text.length<=max||!ms.length)return [piece(text,ms,0,Math.max(max,text.length<=max?text.length:max))];
    var all=0,i;for(i=0;i<ms.length;i++)all|=ms[i][2];
    function bestOf(list,size,skip,got){var b=null,bn=-1;for(var k=0;k<list.length&&k<400;k++){if(skip&&list[k][0]<skip.e&&list[k][1]>skip.s)continue;var c=piece(text,ms,list[k][0],size),n=pop(c.bits&~got);if(n>bn){b=c;bn=n;if((c.bits|got)===all)break}}return b}
    var one=bestOf(ms,max,null,0);if(one.bits===all)return [one];
    var a=bestOf(ms,Math.floor(max/2),null,0),b=bestOf(ms.filter(function(r){return r[2]&~a.bits}),Math.floor(max/2),a,a.bits);
    if(!b||!(b.bits&~a.bits)||(b.s<a.e&&b.e>a.s))return [one];return a.s<b.s?[a,b]:[b,a]}
  var api={foldText:foldText,stem:stem,lexKeys:lexKeys,phoneticKey:phoneticKey,editDistance:editDistance,buildIndex:buildIndex,search:search,rank:rank,marks:marks,excerpt:excerpt,ranges:ranges,snippet:snippet};
  root.ReportSearch=api;
  if(typeof document==='undefined')return;

  // ================= Part 2: the inline search box and the in-place filter =================
  var $=function(s,r){return (r||document).querySelector(s)},$$=function(s,r){return [].slice.call((r||document).querySelectorAll(s))};
  var html=document.documentElement,doc=$('#doc');if(!doc)return;
  function el(tag,cls,text){var e=document.createElement(tag);if(cls)e.className=cls;if(text!=null)e.textContent=text;return e}
  var KINDS=[['all','All'],['text','Text'],['table','Tables'],['comment','Comments'],['decision','Decisions'],['highlight','Highlights']];
  var KLABEL={text:'Text',table:'Table',comment:'Comment',decision:'Decision',highlight:'Highlight'};
  var BLOCK=/^(P|DIV|UL|OL|LI|TABLE|THEAD|TBODY|TFOOT|TR|TD|TH|BLOCKQUOTE|PRE|H[1-6]|FIGURE|FIGCAPTION|DETAILS|SUMMARY|SECTION|ARTICLE|DL|DT|DD|HR)$/;
  var SKIP='svg,script,style,#hlview,#srbar,#srres,#printComments,.copy,.blk-c,.hl,.filter,.dacts,.dedbox,.viz-out';
  var NOSCROLL={preventScroll:true},MAXROWS=100,bar=null,input,resBox,secSel,chipBox,countEl,index=null,stale=true,comments=[],kind='all',sec='',res=null,shown=[],active=-1,showAll=false;
  var on=false,filtering=false,lastQ='',sy0=0,resY=0,rowJump=0,busy=false;
  function skipped(n){return n.nodeType===1&&n.matches(SKIP)}
  // the text nodes of one result (same walk for the index and for the on-page highlight)
  function pieces(node,sepAll){var out=[],text='',last=null;
    (function walk(n){for(var c=n.firstChild;c;c=c.nextSibling){if(c.nodeType===3){var v=c.nodeValue;if(!v)continue;var own=sepAll?c.parentNode:blockOf(c);if(last&&own!==last&&text&&!/\s$/.test(text))text+=' ';last=own;out.push({node:c,start:text.length});text+=v}else if(c.nodeType===1&&!skipped(c))walk(c)}})(node);
    return {text:text,nodes:out}}
  function blockOf(n){var p=n.parentNode;while(p&&p!==doc&&!BLOCK.test(p.tagName))p=p.parentNode;return p}
  function norm(s){return s.replace(/\s+/g,' ').trim()}
  function listMode(){return html.classList.contains('hlv')}
  // every searchable piece of the report, in report order (ord), with its section
  // path = the ids of the headings a piece sits under (h2, h3, h4): the outline limits a search to any of them
  function collect(){var docs=[],h2='',h2Title='',nearTitle='',n=0,lv=['','',''];
    function push(elm,kind,sepAll,runs){var text=runs!=null?runs:pieces(elm,sepAll).text;if(!norm(text))return;elm._srOrd=n;elm._srPath=lv.filter(Boolean);docs.push({text:text,kind:kind,el:elm,sec:h2,secTitle:h2Title,title:nearTitle,path:elm._srPath,sepAll:!!sepAll,run:runs!=null,ord:n++})}
    (function walk(p){for(var c=p.firstElementChild;c;c=c.nextElementSibling){if(skipped(c))continue;var tag=c.tagName;
      if(p!==doc&&!BLOCK.test(tag))continue; // inline parts (a mark, a link) are already in their block's own text
      if(/^H[2-4]$/.test(tag)){var t=norm(pieces(c).text),L=+tag.charAt(1)-2;lv[L]=c.id||'';for(var z=L+1;z<3;z++)lv[z]='';if(tag==='H2'){h2=c.id||t;h2Title=t}nearTitle=t;push(c,'text');continue}
      if(tag==='FIGURE'&&c.classList.contains('decision')){push(c,'decision',true);continue}
      if(tag==='TR'){push(c,'table');continue}
      if(tag==='PRE'||c.classList.contains('kpi')){push(c,'text',true);continue}
      var kids=false;for(var k=c.firstElementChild;k;k=k.nextElementSibling)if(BLOCK.test(k.tagName)&&!skipped(k)){kids=true;break}
      if(!kids){push(c,'text');continue}
      // a block that holds blocks AND loose text (a list item with a nested list): keep its own text too
      var own='';for(var x=c.firstChild;x;x=x.nextSibling){if(x.nodeType===3)own+=x.nodeValue;else if(x.nodeType===1&&!BLOCK.test(x.tagName)&&!skipped(x))own+=pieces(x).text}
      if(norm(own))push(c,'text',false,own);
      walk(c)}})(doc);
    // where a mark sits: the section and order of the block around it
    function near(node){var s=secOf(node),o=1e9,pa=[];for(var p=node;p&&p!==doc;p=p.parentNode)if(p._srOrd!=null){o=p._srOrd+0.5;pa=p._srPath||[];break}return {sec:s.h2,secTitle:s.h2Title,title:s.title,ord:o,path:pa}}
    // highlights: one result per highlight, read from the marks on the page
    var hl={},order=[];$$('mark.hlt[data-h],.hl-hit[data-h]',doc).forEach(function(m){var id=m.getAttribute('data-h');if(!hl[id]){hl[id]={text:'',el:m};order.push(id)}hl[id].text+=(hl[id].text?' ':'')+m.textContent});
    order.forEach(function(id){var h=hl[id],w=near(h.el);docs.push({text:h.text,kind:'highlight',el:h.el,hid:id,sec:w.sec,secTitle:w.secTitle,title:w.title,ord:w.ord,path:w.path})});
    comments.forEach(function(t){var mk=$('mark.cm[data-t="'+t.id+'"]',doc),w=mk?near(mk):{sec:'',secTitle:'',title:'',ord:1e9,path:[]};
      docs.push({text:t.text,kind:'comment',el:mk,tid:t.id,sec:w.sec,secTitle:w.secTitle,title:w.title,ord:w.ord,path:w.path,quote:t.quote})});
    return docs}
  // the section (nearest h2, nearest heading title) of any node in the report
  function secOf(node){var hs=$$('h2[id],h3[id],h4[id]',doc),h2='',h2Title='',title='';for(var i=0;i<hs.length;i++){if(!(hs[i].compareDocumentPosition(node)&4))break;title=norm(pieces(hs[i]).text);if(hs[i].tagName==='H2'){h2=hs[i].id;h2Title=title}}return {h2:h2,h2Title:h2Title,title:title}}
  function loadComments(){if(!(/^https?:$/.test(location.protocol)||window.__hubServed))return Promise.resolve();
    return fetch('comments').then(function(r){return r.json()}).then(function(d){var next=(d.threads||[]).filter(function(t){return t.status!=='deleted'}).map(function(t){
      return {id:t.id,quote:(t.anchor&&t.anchor.quote)||'',text:(t.messages||[]).filter(function(m){return !m.deleted}).map(function(m){return m.text}).join(' · ')}}).filter(function(t){return norm(t.text)});
      if(JSON.stringify(next)!==JSON.stringify(comments)){comments=next;stale=true}}).catch(function(){})}
  function ensureIndex(){if(index&&!stale)return;index=api.buildIndex(collect());stale=false}
  function mine(n){for(;n&&n!==doc;n=n.parentNode)if(n.nodeType===1&&(n.id==='srbar'||n.id==='srres'||n.id==='hlview'))return true;return false}
  new MutationObserver(function(ms){for(var i=0;i<ms.length;i++)if(!mine(ms[i].target)){stale=true;return}}).observe(doc,{childList:true,subtree:true,characterData:true});

  function build(){bar=el('div');bar.id='srbar';bar.setAttribute('role','search');bar.setAttribute('aria-label','Search this report');bar.hidden=true;
    var top=el('div','sr-top'),ic=el('span','sr-ic');ic.innerHTML='<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><circle cx="7" cy="7" r="4.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M10.5 10.5 14 14" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';
    input=el('input');input.id='srq';input.type='search';input.setAttribute('aria-label','Search');input.autocomplete='off';input.spellcheck=false;input.setAttribute('enterkeyhint','search');
    countEl=el('span','sr-n');countEl.setAttribute('aria-live','polite');var x=el('button','sr-x','Close');x.type='button';x.title='Close search (Esc)';x.onclick=function(){close()};
    top.appendChild(ic);top.appendChild(input);top.appendChild(countEl);top.appendChild(x);bar.appendChild(top);
    var f=el('div','sr-f');chipBox=el('span','sr-chips');chipBox.setAttribute('role','group');chipBox.setAttribute('aria-label','Kind of result');f.appendChild(chipBox);
    KINDS.forEach(function(k){var b=el('button','chip');b.type='button';b.dataset.k=k[0];b.appendChild(document.createTextNode(k[1]+' '));b.appendChild(el('b',null,''));b.onclick=function(){kind=k[0];showAll=false;paint();input.focus(NOSCROLL)};chipBox.appendChild(b)});
    // "Searching in: <section> ✕": set by a click on a section in the outline; a click here widens back to the whole report
    secSel=el('button','sr-scope');secSel.id='srscope';secSel.type='button';secSel.hidden=true;secSel.onclick=function(){setScope('');input.focus(NOSCROLL)};f.appendChild(secSel);bar.appendChild(f);
    // while results show, a click on an outline section limits the search to it (and its subsections); again = whole report
    var ol=$('#outline');if(ol)ol.addEventListener('click',function(e){if(!on||!filtering)return;var a=e.target.closest&&e.target.closest('a[data-id]');if(!a||e.target.closest('.car'))return;
      e.preventDefault();e.stopPropagation();setScope(sec===a.dataset.id?'':a.dataset.id);if(innerWidth<=1380&&!html.classList.contains('ol-hover'))ol.classList.remove('open')},true);
    resBox=el('div');resBox.id='srres';resBox.setAttribute('role','listbox');resBox.setAttribute('aria-label','Search results');resBox.hidden=true;
    doc.insertBefore(resBox,doc.firstChild);doc.insertBefore(bar,resBox);
    input.addEventListener('input',function(){showAll=false;apply()});
    bar.addEventListener('keydown',function(e){
      if(e.key==='Escape'){e.preventDefault();e.stopPropagation();close()}
      else if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();move(e.key==='ArrowDown'?1:-1)}
      else if(e.key==='Enter'&&e.target===input){e.preventDefault();var r=rows();if(!r.length)return;if(active<0||active>=r.length)setActive(0);($('.hjp',r[active])||r[active]).click()}}); // a list row jumps by its own Jump button
    // a Jump from a Decisions / Highlights row leaves the list: search closes with it (the words stay for next time)
    var hv=$('#hlview');if(hv){hv.addEventListener('click',function(e){if(on&&e.target.closest&&(e.target.closest('.hjp')||(e.target.closest('.drow')&&!e.target.closest('button'))))rowJump=Date.now()},true);
      // the list was redrawn (its own chips, a live update): filter the new rows. Our own "no rows match" line does not count.
      var ours=function(n){return n.nodeType===1&&n.classList.contains('sr-none')};
      new MutationObserver(function(ms){if(!on||busy||!listMode())return;var real=ms.some(function(m){return [].some.call(m.addedNodes,function(n){return !ours(n)})||[].some.call(m.removedNodes,function(n){return !ours(n)})});if(real)filterRows()}).observe(hv,{childList:true})}
    // the view changed under the open box (Report <-> Decisions <-> Highlights): filter the new view the same way
    new MutationObserver(function(){if(!on||busy)return;if(!listMode()&&Date.now()-rowJump<3000){rowJump=0;close(true);return}var was=bar.classList.contains('lv');apply();if(was!==listMode())input.focus(NOSCROLL)}).observe(html,{attributes:true,attributeFilter:['class']});
    // Esc anywhere on the page (not while typing somewhere else, not over the image viewer) closes search first
    root.addEventListener('keydown',function(e){if(e.key!=='Escape'||!on||bar.contains(e.target)||$('#mlb'))return;var tg=(e.target&&e.target.tagName)||'';if(/TEXTAREA|INPUT|SELECT/.test(tg)||(e.target&&e.target.isContentEditable))return;
      e.preventDefault();e.stopImmediatePropagation();close()},true)}
  function setScope(id){sec=id||'';showAll=false;paint()}
  function paintScope(){var h=sec&&document.getElementById(sec);if(sec&&!h)sec='';secSel.hidden=!sec;secSel.textContent='';
    if(sec){secSel.appendChild(document.createTextNode('Searching in: '));secSel.appendChild(el('b',null,norm(pieces(h).text)));secSel.appendChild(el('span','sr-sx','✕'));secSel.title='Search the whole report again';secSel.setAttribute('aria-label','Searching in '+norm(pieces(h).text)+'. Search the whole report again')}}
  // the outline while searching: each section shows how many results it holds; the chosen one is marked
  function paintOutline(per){var ol=$('#outline');if(!ol)return;$$('.sr-oc',ol).forEach(function(x){x.remove()});$$('a.sr-in,a.sr-zero',ol).forEach(function(a){a.classList.remove('sr-in','sr-zero')});ol.classList.toggle('sr-counting',!!per);if(!per)return;
    $$('a[data-id]',ol).forEach(function(a){var n=per[a.dataset.id]||0;if(a.dataset.id===sec)a.classList.add('sr-in');if(!n){a.classList.add('sr-zero');return} // sections with no match fade, no "0"
      var b=el('span','sr-oc',String(n));b.title=n+(n===1?' result':' results')+' here. Click to search only this section.';a.appendChild(b)})}
  function paintBtn(){var sb=$('#searchBtn');if(sb){sb.classList.toggle('on',on);sb.setAttribute('aria-pressed',String(on))}
    try{if(root.parent!==root&&root.parent.__hubSearch)root.parent.__hubSearch(on)}catch(e){}}
  function open(){if(!bar)build();clearMarks();
    if(!on){on=true;bar.hidden=false;html.classList.add('srch-on');ensureIndex();input.value=lastQ;paintBtn();apply();if(filtering&&resY)scrollTo(0,resY);
      loadComments().then(function(){if(stale&&on)apply()})}
    var y=scrollY;try{root['focus']()}catch(e){}input.focus(NOSCROLL);input.select(); // root focus: inside the hub the report is a frame
    if(scrollY!==y)scrollTo(0,y)} // selecting the words must not move the page (the box sticks to the top by itself)
  // keep = the page scrolls itself next (a Jump): do not go back to where the reader was
  function close(keep){if(!on)return;busy=true;on=false;lastQ=input.value;resY=filtering?scrollY:0;bar.hidden=true;html.classList.remove('srch-on');unfilterRows();setFilter(false,keep);busy=false;
    paintBtn();if(document.activeElement===input)input.blur()}
  // the report gives way to the result list (and comes back at the place the reader left)
  // (the box takes room at the top of the content while it is open: positions are kept without it)
  function barH(){return bar.hidden?0:bar.offsetHeight+14}
  function setFilter(v,keep){if(v===filtering)return;filtering=v;if(v){sy0=scrollY-barH();html.classList.add('srf');resBox.hidden=false;scrollTo(0,0)}else{html.classList.remove('srf');resBox.hidden=true;resBox.innerHTML='';shown=[];paintOutline(null);secSel.hidden=true;if(!keep)scrollTo(0,Math.max(0,sy0+barH()))}
    if(root.__placeCards)root.__placeCards()}
  function apply(){if(!on)return;var q=norm(input.value),list=listMode();bar.classList.toggle('lv',list);active=-1;busy=true;
    input.placeholder=list?'Filter this list':'Search this report';
    if(list){setFilter(false,true);filterRows()}
    else{unfilterRows();if(!q){res=null;setFilter(false);countEl.textContent='';paintChips(null)}else{var t0=performance.now();ensureIndex();res=api.search(index,q);setFilter(true);paint();root.__searchMs=performance.now()-t0}} // search + ranking + drawing the rows
    busy=false}
  // ---- report view: matching snippets, grouped by section, in report order ----
  function paintChips(counts){$$('.chip',chipBox).forEach(function(b){var k=b.dataset.k;b.classList.toggle('on',k===kind);b.setAttribute('aria-pressed',String(k===kind));b.lastChild.textContent=counts?String(counts[k]):''})}
  function paint(){if(!res||!filtering)return;var counts={all:0,text:0,table:0,comment:0,decision:0,highlight:0},list=[],per={};paintScope();
    // one word: results in report order, grouped by section. Several words: ANY word counts; the blocks holding the
    // most of them come first (then the exact phrase, then words close together), grouped as "All n words" / "k of n words"
    var many=res.words>1;hitN={};
    (many?api.rank(index,res):res.hits).forEach(function(h){var d=index.docs[h.i],mine=kind==='all'?d.kind!=='highlight':d.kind===kind;d._i=h.i;hitN[h.i]=h.n;
      if(mine)d.path.forEach(function(id){per[id]=(per[id]||0)+1}); // outline counts: this kind of result, whole report
      if(sec&&d.path.indexOf(sec)<0)return;counts[d.kind]++;if(d.kind!=='highlight')counts.all++;if(mine)list.push(d)});
    if(!many)list.sort(function(a,b){return a.ord-b.ord});paintChips(counts);paintOutline(per);resBox.innerHTML='';shown=[];active=-1;
    countEl.textContent=list.length+(list.length===1?' result':' results');
    if(!list.length){var other=kind==='all'?0:counts.all+counts.highlight-counts[kind],e=el('div','sr-empty');
      e.appendChild(el('span',null,(kind==='all'&&!sec)?'No matches for “'+norm(input.value)+'”. Try a shorter word.':'No matches here'+(other?'. '+other+' in other kinds.':'.')));
      if(kind!=='all'||sec){var b=el('button','btn link','Search everything');b.type='button';b.onclick=function(){kind='all';sec='';paint();input.focus(NOSCROLL)};e.appendChild(b)}
      resBox.appendChild(e);return}
    var lim=showAll?list.length:Math.min(list.length,MAXROWS),last=null;
    for(var i=0;i<lim;i++){var d=list[i],grp=many?nOf(d):d.sec;
      if(grp!==last){var tot=0;if(many)list.forEach(function(x){if(nOf(x)===grp)tot++});
        resBox.appendChild(el('div','sr-sec'+(many?' sr-tier':''),many?(grp===res.words?'All '+res.words+' words':grp+' of '+res.words+' words')+' · '+tot:(d.secTitle||'Top of report')));last=grp}
      resBox.appendChild(row(d,i))}
    shown=list.slice(0,lim);
    if(lim<list.length){var more=el('button','btn link sr-more','Show all '+list.length+' results');more.type='button';more.onclick=function(){showAll=true;paint();input.focus(NOSCROLL)};resBox.appendChild(more)}}
  var hitN={};function nOf(d){return hitN[d._i]||1}
  function row(d,i){var r=el('div','sr-r');r.id='srr'+i;r.setAttribute('role','option');r.setAttribute('aria-selected','false');
    var flat=norm(d.text),parts=api.excerpt(flat,api.marks(flat,res),220),bd=el('div','sr-b'),s=el('div','sr-s'),many=res.words>1;
    if(d.kind==='highlight'){var dot=el('span','sr-dot'),c=(d.el.className.match(/hc-\w+/)||[''])[0];if(c)dot.classList.add(c);s.appendChild(dot)}
    // every matched word is marked; a long block shows the stretch (or two) that holds the most of them
    parts.forEach(function(sn,k){var pos=0;if(sn.head||k)s.appendChild(document.createTextNode(k?' … ':'…'));
      sn.ranges.forEach(function(g){if(g[0]>pos)s.appendChild(document.createTextNode(sn.text.slice(pos,g[0])));s.appendChild(el('mark',null,sn.text.slice(g[0],g[1])));pos=g[1]});
      s.appendChild(document.createTextNode(sn.text.slice(pos)+(sn.tail&&k===parts.length-1?'…':'')))});bd.appendChild(s);
    var m=el('div','sr-m');m.appendChild(el('span','sr-k k-'+d.kind,KLABEL[d.kind]));
    if(many){var n=nOf(d),wb=el('span','sr-w'+(n===res.words?' full':''),n+'/'+res.words+' words');wb.title=n===res.words?'This holds every word you typed':'This holds '+n+' of the '+res.words+' words you typed';m.appendChild(wb);
      m.appendChild(el('span','sr-h',d.title&&d.title!==d.secTitle?(d.secTitle?d.secTitle+' › ':'')+d.title:(d.secTitle||'Top of report')))}
    else if(d.title&&d.title!==d.secTitle)m.appendChild(el('span','sr-h',d.title));
    if(d.kind==='comment'&&d.quote){var q=norm(d.quote);m.appendChild(el('span','sr-q','on “'+(q.length>40?q.slice(0,39)+'…':q)+'”'))}
    bd.appendChild(m);r.appendChild(bd);var jb=el('button','btn sr-j','Jump');jb.type='button';jb.tabIndex=-1;r.appendChild(jb);
    r.addEventListener('click',function(){go(d)});return r}
  // ---- Decisions / Highlights list: their rows filter to the matching ones ----
  function filterRows(){var hv=$('#hlview');if(!hv)return;var was=busy;busy=true;var q=norm(input.value),all=$$('.hrow',hv),old=$('.sr-none',hv);if(old)old.remove();
    try{if(root.CSS&&CSS.highlights)CSS.highlights.delete('sr-hit')}catch(e){}
    if(!q){all.forEach(function(r){r.classList.remove('sr-hide')});$$('.hsec',hv).forEach(function(h){h.classList.remove('sr-hide')});countEl.textContent='';busy=was;return}
    var t0=performance.now(),ix=api.buildIndex(all.map(function(r){return {text:($('.hbody',r)||r).textContent}})),rs=api.search(ix,q),hit={};rs.hits.forEach(function(h){hit[h.i]=h.n});root.__searchMs=performance.now()-t0;
    var n=0,marks=[];all.forEach(function(r,i){r.classList.toggle('sr-hide',!hit[i]);if(!hit[i])return;n++;
      var p=pieces($('.hq,.dqq',r)||r,false);api.ranges(p.text,rs.keys).forEach(function(g){var rg=toRange(p,g);if(rg)marks.push(rg)})});
    // a section title stays only while one of its rows is shown
    var kids=[].slice.call(hv.children),head=null,any=false;kids.concat([null]).forEach(function(k){if(!k||k.classList.contains('hsec')){if(head)head.classList.toggle('sr-hide',!any);head=k;any=false}else if(k.classList.contains('hrow')&&!k.classList.contains('sr-hide'))any=true});
    countEl.textContent=n+' of '+all.length;
    if(!n&&all.length)hv.appendChild(el('div','sr-none sr-empty','No rows match “'+q+'”. Clear the box to see them all.'));
    hilite(marks);busy=was}
  function unfilterRows(){var hv=$('#hlview');if(!hv)return;$$('.sr-hide',hv).forEach(function(x){x.classList.remove('sr-hide')});var o=$('.sr-none',hv);if(o)o.remove()}
  // ---- keys: ↑ ↓ over what is shown, Enter jumps ----
  function rows(){return listMode()?$$('#hlview .hrow:not(.sr-hide)'):$$('.sr-r',resBox)}
  function setActive(i){var r=rows();$$('.sr-on').forEach(function(x){x.classList.remove('sr-on');if(x.classList.contains('sr-r'))x.setAttribute('aria-selected','false')});if(!r.length){active=-1;return}
    active=Math.max(0,Math.min(r.length-1,i));r[active].classList.add('sr-on');if(r[active].classList.contains('sr-r'))r[active].setAttribute('aria-selected','true');r[active].scrollIntoView({block:'nearest'})}
  function move(d){var n=rows().length;if(!n)return;setActive(active<0?(d>0?0:n-1):(active+d+n)%n)}
  // ---- jump: back to the report, open folded parents, scroll, flash the block, mark the matched words ----
  var flashT=0,markT=0,flashed=[];
  function clearMarks(){try{if(root.CSS&&CSS.highlights)CSS.highlights.delete('sr-hit')}catch(e){}flashed.forEach(function(x){x.classList.remove('sr-flash')});flashed=[];clearTimeout(flashT);clearTimeout(markT)}
  function toRange(p,g){var a=null,b=null;for(var i=0;i<p.nodes.length;i++){var n=p.nodes[i],end=n.start+n.node.nodeValue.length;if(!a&&g[0]>=n.start&&g[0]<end)a=[n.node,g[0]-n.start];if(g[1]>n.start&&g[1]<=end){b=[n.node,g[1]-n.start];break}}
    if(!a||!b)return null;var r=document.createRange();r.setStart(a[0],a[1]);r.setEnd(b[0],b[1]);return r}
  function hilite(rs){try{if(!(root.CSS&&CSS.highlights&&root.Highlight)||!rs.length)return;var h=new Highlight();rs.forEach(function(r){h.add(r)});CSS.highlights.set('sr-hit',h)}catch(e){}}
  function go(d){if(!d)return;var keys=res&&res.keys;close(true);clearMarks();
    if(d.kind==='comment'&&root.__focusThread&&root.__focusThread(d.tid)){if(!d.el||!d.el.isConnected)return}
    var t=d.el;if(!t||!t.isConnected){stale=true;return}
    for(var p=t.parentNode;p&&p!==doc;p=p.parentNode)if(p.tagName==='DETAILS'&&!p.open)p.open=true;
    if(d.kind!=='comment')t.scrollIntoView({block:'center'});
    t.classList.add('sr-flash');flashed=[t];
    if(keys&&!d.run){var pc=pieces(t,d.sepAll),out=[];api.ranges(pc.text,keys).forEach(function(g){var r=toRange(pc,g);if(r)out.push(r)});hilite(out)}
    flashT=setTimeout(function(){t.classList.remove('sr-flash')},1800);markT=setTimeout(clearMarks,8000)}
  // __search() opens (and puts the cursor in the box); __search('toggle') is the button; __search(false) closes
  root.__search=function(v){if(v===false||(v==='toggle'&&on))close();else open()};
  root.__searchState=function(){return {on:on,filtering:filtering,query:on?input.value:lastQ}};
  var sb=$('#searchBtn');if(sb){sb.setAttribute('aria-pressed','false');sb.onclick=function(){root.__search('toggle')}}
  // ---- the middle group (Search icon + the switch) sits centred over the REPORT column, not over the window ----
  // This page alone: move the pair in its own top bar. Inside the hub: the hub bar draws the pair; tell it when the
  // columns here change width (outline, comments column, focus mode) so it can follow.
  var inHub=html.classList.contains('in-hub'),seg=$('#vseg');
  function midPlace(){if(inHub){try{if(root.parent.__hubMid)root.parent.__hubMid()}catch(e){}return}
    // How: the title box before the pair gets the exact width that puts the switch over the column (the title
    // shortens with … when it must, never under 40px); the buttons on the right always keep their room.
    var t=$('header.top .t'),tr=$('header.top .tr');if(!sb||!seg||!t||!tr)return;t.style.flex='';if(seg.hidden||innerWidth<=600)return;
    var dr=doc.getBoundingClientRect(),vr=seg.getBoundingClientRect(),sr=sb.getBoundingClientRect(),tb=t.getBoundingClientRect(),rb=tr.getBoundingClientRect();if(!dr.width||!vr.width)return;
    var kids=[].filter.call(tr.children,function(c){return c.getBoundingClientRect().width>0}),need=kids.length?kids[kids.length-1].getBoundingClientRect().right-kids[0].getBoundingClientRect().left:0;
    var gap=sr.left-tb.right,group=vr.right-sr.left,gapR=rb.left-vr.right;
    var w=dr.left+dr.width/2-vr.width/2-(vr.left-sr.left)-gap-tb.left,max=rb.right-need-gapR-group-gap-tb.left;
    t.style.flex='0 0 '+Math.round(Math.max(40,Math.min(max,w)))+'px'}
  root.__midPlace=midPlace;addEventListener('resize',midPlace);
  if(root.ResizeObserver){var mro=new ResizeObserver(midPlace);[doc,$('#margin'),$('#outline'),$('header.top'),seg].forEach(function(x){if(x)mro.observe(x)})}
  new MutationObserver(midPlace).observe(html,{attributes:true,attributeFilter:['class']});setTimeout(midPlace,0);
  document.addEventListener('keydown',function(e){var find=(e.metaKey||e.ctrlKey)&&!e.altKey&&!e.shiftKey&&(e.key==='f'||e.key==='F');
    if(find){if(on&&document.activeElement===input)return; // a second Cmd/Ctrl+F reaches the browser's own find
      var ft=e.target,ftg=(ft&&ft.tagName)||'';if(/TEXTAREA|INPUT|SELECT/.test(ftg)||(ft&&ft.isContentEditable))return; // typing (a comment, a reply, an edit): the browser's own find stays
      e.preventDefault();open();return}
    if(e.key!=='/'||e.metaKey||e.ctrlKey||e.altKey)return;var tg=e.target.tagName||'';if(/TEXTAREA|INPUT|SELECT/.test(tg)||e.target.isContentEditable)return;
    e.preventDefault();open()});
})(typeof window!=='undefined'?window:globalThis);
