// Media: ONE component for report media and comment attachments (scripts/attachments.mjs is the server side).
//   window.__media.attach(host, ta, onChange)  paste / drop / pick files into a text box: strip with progress + remove
//   window.__media.busy(ta) / has(ta) / take(ta)  upload state; take() returns the finished files and clears the strip
//   window.__media.thumbs(files)               thumbnails for a saved comment (image, video poster + play, file chip)
//   window.__media.open(list, i)               the lightbox: full size, arrows / Esc, swipe, pinch zoom on the phone
// Report body: every image and video in main.doc opens the lightbox; a missing file shows a fix-it line.
(function(){
  var WARN=10*1048576,MAX=50*1048576;
  var $$=function(s,r){return [].slice.call((r||document).querySelectorAll(s))};
  function el(t,c,x){var e=document.createElement(t);if(c)e.className=c;if(x!=null)e.textContent=x;return e}
  function mb(n){return n<1048576?Math.max(1,Math.round(n/1024))+' KB':(n/1048576).toFixed(n<10485760?1:0)+' MB'}
  var isVid=function(p){return /\.(mp4|m4v|webm|mov)$/i.test(String(p||'').split(/[?#]/)[0])};
  var isImg=function(p){return /\.(png|jpe?g|gif|webp)$/i.test(String(p||'').split(/[?#]/)[0])};
  // uploads need the hub (served at /r/<id>/); the file:// page and the Pages site are read-only for files
  var canUpload=/^https?:$/.test(location.protocol)&&/\/r\/[^/]+\/$/.test(location.pathname);
  // the private Pages site loads files through the GitHub API (shell.mjs sets window.__assetUrl)
  function src(rel,cb){if(window.__assetUrl&&/^assets\//.test(rel)){window.__assetUrl(rel).then(cb,function(){cb('')})}else cb(rel)}

  // ---------- compose: strip under a text box ----------
  // opts.inline: a one-row box (the Edit composer: textarea + Cancel + Send). The 📎 sits right after the textarea in
  // the row (never on top of the buttons) and the strip goes under the row.
  function attach(host,ta,onChange,opts){opts=opts||{};
    if(!canUpload||!host||!ta||ta._media)return;var st=ta._media={items:[]};
    var strip=el('div','mstrip');strip.setAttribute('aria-label','Attachments');strip.hidden=true;
    var pick=el('input');pick.type='file';pick.multiple=true;pick.hidden=true;pick.setAttribute('aria-hidden','true');
    var clip=el('button','mclip');clip.type='button';clip.title='Attach files (or paste / drop them here)';clip.setAttribute('aria-label','Attach files');clip.textContent='📎';
    clip.onclick=function(){pick.click()};pick.onchange=function(){add([].slice.call(pick.files||[]));pick.value=''};
    if(opts.inline){clip.classList.add('inl');ta.after(clip);host.appendChild(pick);host.after(strip)}
    else{if(ta.nextSibling)host.insertBefore(strip,ta.nextSibling);else host.appendChild(strip);
      host.appendChild(clip);host.appendChild(pick);host.classList.add('has-mclip')}
    ta.addEventListener('paste',function(e){var fs=[].slice.call((e.clipboardData&&e.clipboardData.files)||[]);if(fs.length){e.preventDefault();add(fs)}});
    host.addEventListener('dragover',function(e){if(e.dataTransfer&&[].indexOf.call(e.dataTransfer.types||[],'Files')>=0){e.preventDefault();host.classList.add('mdrop')}});
    host.addEventListener('dragleave',function(e){if(!host.contains(e.relatedTarget))host.classList.remove('mdrop')});
    host.addEventListener('drop',function(e){host.classList.remove('mdrop');var fs=[].slice.call((e.dataTransfer&&e.dataTransfer.files)||[]);if(fs.length){e.preventDefault();add(fs)}});
    function changed(){strip.hidden=!st.items.length;ta.dispatchEvent(new Event('input',{bubbles:true}));if(onChange)onChange()}
    function add(files){files.slice(0,10-st.items.length).forEach(function(f){var it={file:f,state:'up',pct:0};st.items.push(it);it.node=item(it);strip.appendChild(it.node);send(it)});changed()}
    function item(it){var f=it.file,n=el('div','mitem');n.setAttribute('role','group');n.setAttribute('aria-label',f.name);
      var th=el('div','mth');if(/^image\//.test(f.type)){var im=el('img');im.alt='';im.src=URL.createObjectURL(f);th.appendChild(im)}else if(/^video\//.test(f.type)){var v=el('video');v.muted=true;v.preload='metadata';v.src=URL.createObjectURL(f)+'#t=0.1';th.appendChild(v);th.appendChild(el('i','mplay','▶'))}else th.appendChild(el('span','mico',(f.name.split('.').pop()||'file').slice(0,4).toUpperCase()));
      n.appendChild(th);var meta=el('div','mmeta');meta.appendChild(el('b',null,f.name));var sub=el('span','msub',mb(f.size));meta.appendChild(sub);var bar=el('i','mbar');meta.appendChild(bar);n.appendChild(meta);
      var x=el('button','mrm','×');x.type='button';x.setAttribute('aria-label','Remove '+f.name);x.title='Remove';x.onclick=function(){if(it.xhr)it.xhr.abort();st.items.splice(st.items.indexOf(it),1);n.remove();changed();ta.focus({preventScroll:true})};n.appendChild(x);
      it.sub=sub;it.bar=bar;return n}
    function paint(it){var n=it.node;n.dataset.state=it.state;it.bar.style.transform='scaleX('+(it.state==='up'?it.pct:it.state==='ok'?1:0)+')';
      var r=n.querySelector('.mretry');if(r)r.remove();
      if(it.state==='up')it.sub.textContent=mb(it.file.size)+' · uploading '+Math.round(it.pct*100)+'%';
      else if(it.state==='ok')it.sub.textContent=mb(it.file.size)+(it.warn?' · large file':'');
      else{it.sub.textContent=it.error;if(it.retry){var b=el('button','mretry','Retry');b.type='button';b.onclick=function(){send(it)};it.sub.after(b)}}}
    function send(it){var f=it.file;it.error='';it.retry=false;
      if(f.size>MAX){it.state='err';it.error='Too large to attach (over 50 MB). Share a smaller file or a link.';paint(it);return}
      if(!f.size){it.state='err';it.error='This file is empty.';paint(it);return}
      it.state='up';it.pct=0;paint(it);var x=it.xhr=new XMLHttpRequest();
      x.open('POST','attachments?name='+encodeURIComponent(f.name||'pasted.png'));x.setRequestHeader('content-type','application/octet-stream');
      x.upload.onprogress=function(e){if(e.lengthComputable){it.pct=e.loaded/e.total;paint(it)}};
      x.onload=function(){it.xhr=null;var d={};try{d=JSON.parse(x.responseText)}catch(e){}
        if(x.status===200&&d.path){it.state='ok';it.res={path:d.path,name:d.name,size:d.size,type:d.type};it.warn=d.warn||'';if(it.warn)it.node.title=it.warn}
        else{it.state='err';it.error=(d.error||'Upload failed.')+(d.fix?' '+d.fix:'');it.retry=x.status!==413}
        paint(it);changed()};
      x.onerror=function(){it.xhr=null;it.state='err';it.error='Upload failed: you are offline or the hub stopped.';it.retry=true;paint(it);changed()};
      x.onabort=function(){it.xhr=null};
      x.send(f)}
    st.clear=function(){st.items.forEach(function(it){if(it.xhr)it.xhr.abort()});st.items=[];strip.innerHTML='';changed()};
  }
  function busy(ta){return !!(ta&&ta._media&&ta._media.items.some(function(i){return i.state==='up'}))}
  function done(ta){return ta&&ta._media?ta._media.items.filter(function(i){return i.state==='ok'}).map(function(i){return i.res}):[]}
  function has(ta){return done(ta).length>0}
  function take(ta){var f=done(ta);if(ta&&ta._media)ta._media.clear();return f}

  // ---------- saved comment: thumbnails ----------
  function thumbs(files){var w=el('div','mthumbs');var media=files.filter(function(f){return isImg(f.path)||isVid(f.path)});
    files.forEach(function(f){
      if(isImg(f.path)||isVid(f.path)){var b=el('button','mthumb');b.type='button';b.setAttribute('aria-label','Open '+f.name);b.title=f.name+' · '+mb(f.size);
        if(isVid(f.path)){var v=el('video');v.muted=true;v.preload='metadata';v.playsInline=true;src(f.path,function(u){v.src=u?u+'#t=0.1':''});b.appendChild(v);b.appendChild(el('i','mplay','▶'))}
        else{var im=el('img');im.alt=f.name;im.loading='lazy';src(f.path,function(u){im.src=u});im.onerror=function(){b.classList.add('miss');b.title='This file is missing. Attach it again.'};b.appendChild(im)}
        b._mi={src:f.path,name:f.name,video:isVid(f.path)};b.onclick=function(){openAt(b)};w.appendChild(b)}
      else{var a=el('a','mfile');a.target='_blank';a.rel='noopener';a.setAttribute('download',f.name);src(f.path,function(u){a.href=u});a.appendChild(el('span','mico',(f.name.split('.').pop()||'file').slice(0,4).toUpperCase()));var t=el('span','mfn');t.appendChild(el('b',null,f.name));t.appendChild(el('span',null,mb(f.size)));a.appendChild(t);w.appendChild(a)}
    });return w}

  // ---------- lightbox ----------
  var lb=null,list=[],at=0,back=null,pos=null;
  // closing puts the page back exactly where it was (scroll position and focus)
  var mzEl=null,mzAt=-1; // motion: the picture the viewer was opened from (the viewer zooms from it, and back to it)
  function mzRect(){var n=mzEl;if(!n||!n.isConnected||n.tagName==='A')return null;var t=n.tagName==='IMG'?n:n.querySelector('img');return t?t.getBoundingClientRect():null}
  function close(quiet){if(!lb)return;quiet=quiet===true;var mz=!quiet&&window.Motion?Motion.zoomSnap(lb):null,mBack=at===mzAt;/* motion */var v=lb.querySelector('video');if(v)v.pause();lb.remove();lb=null;document.documentElement.classList.remove('mlb-open');if(back&&back.focus)back.focus({preventScroll:true});
    if(pos){try{window.scrollTo({left:pos.x,top:pos.y,behavior:'instant'})}catch(e){window.scrollTo(pos.x,pos.y)}pos=null}
    if(mz)mz(mBack?mzRect():null);if(!quiet){mzEl=null;mzAt=-1}}
  function show(){var m=list[at],stage=lb.querySelector('.mstage');stage.innerHTML='';
    var node;if(m.video){node=el('video');node.controls=true;node.playsInline=true;node.autoplay=true;src(m.src,function(u){node.src=u})}else{node=el('img');node.alt=m.name||'';src(m.src,function(u){node.src=u});node.ondblclick=function(){node.classList.toggle('zoom')}}
    node.onerror=function(){stage.innerHTML='';stage.appendChild(el('p','mmiss','This file is missing: '+(m.name||m.src)+'. Attach it again, or ask the agent to re-add it.'))};
    stage.appendChild(node);lb.querySelector('.mcap').textContent=(m.name||'')+(list.length>1?'  ·  '+(at+1)+' / '+list.length:'');
    lb.querySelector('.mprev').hidden=lb.querySelector('.mnext').hidden=list.length<2}
  function go(d){if(list.length<2)return;at=(at+d+list.length)%list.length;show()}
  function open(l,i){if(!l||!l.length)return;var keep=lb?pos:null,mFrom=mzRect();close(true);list=l;at=Math.max(0,i||0);back=document.activeElement;pos=keep||{x:window.scrollX,y:window.scrollY};
    lb=el('div');lb.id='mlb';lb.setAttribute('role','dialog');lb.setAttribute('aria-modal','true');lb.setAttribute('aria-label','Media viewer');lb.tabIndex=-1;
    var x=el('button','mclose','×');x.type='button';x.setAttribute('aria-label','Close');x.onclick=close;
    var p=el('button','mprev','‹');p.type='button';p.setAttribute('aria-label','Previous');p.onclick=function(){go(-1)};
    var n=el('button','mnext','›');n.type='button';n.setAttribute('aria-label','Next');n.onclick=function(){go(1)};
    lb.appendChild(el('div','mstage'));lb.appendChild(p);lb.appendChild(n);lb.appendChild(x);lb.appendChild(el('div','mcap'));
    // a double-click on a thumbnail must not open and at once close it: the backdrop ignores clicks for a moment
    var born=Date.now();lb.addEventListener('click',function(e){if(Date.now()-born<400)return;if(e.target===lb||e.target.classList.contains('mstage'))close()});
    var sx=0,sy=0,touches=0;lb.addEventListener('touchstart',function(e){touches=e.touches.length;sx=e.touches[0].clientX;sy=e.touches[0].clientY},{passive:true});
    lb.addEventListener('touchend',function(e){if(touches!==1||e.touches.length)return;var t=e.changedTouches[0],dx=t.clientX-sx,dy=t.clientY-sy;if(Math.abs(dx)>60&&Math.abs(dx)>Math.abs(dy)*1.5&&!(window.visualViewport&&visualViewport.scale>1.05))go(dx<0?1:-1)},{passive:true});
    document.body.appendChild(lb);document.documentElement.classList.add('mlb-open');show();lb.focus({preventScroll:true});
    if(window.Motion)Motion.zoomIn(lb,lb.querySelector('.mstage img,.mstage video'),mFrom)}
  document.addEventListener('keydown',function(e){if(!lb)return;if(e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();close()}else if(e.key==='ArrowRight'){e.preventDefault();e.stopImmediatePropagation();go(1)}else if(e.key==='ArrowLeft'){e.preventDefault();e.stopImmediatePropagation();go(-1)}},true);

  // ---------- report body media ----------
  // ONE list for the viewer: every image, video and link to an image in the report, in page order (also the ones in
  // a closed "N images" strip), then the visible comment attachments. ‹ › step through all of it.
  var SKIP='.mthumbs,.mstrip,#threads,figure.chart,svg,.viz-out,#mlb';
  function mediaLink(a){var h=a.getAttribute('href')||'';return (isImg(h)||isVid(h))&&!(/^[a-z][a-z0-9+.-]*:/i.test(h)&&!/^https?:/i.test(h))&&!a.querySelector('img,video')}
  function bodyNodes(){var doc=document.getElementById('doc');return doc?$$('img,video,a[href]',doc).filter(function(n){return !n.closest(SKIP)&&(n.tagName!=='A'||mediaLink(n))}):[]}
  function toItem(n){if(n._mi)return n._mi;
    if(n.tagName==='A'){var h=n.getAttribute('href');return {src:h,name:n.textContent.trim()||h,video:isVid(h)}}
    var fig=n.closest('figure'),cap=fig&&fig.querySelector('figcaption');return {src:n.getAttribute('data-hub-asset')||(n.getAttribute('src')||'').replace(/#t=[\d.]+$/,''),name:cap?cap.textContent:(n.getAttribute('alt')||n.getAttribute('aria-label')||''),video:n.tagName==='VIDEO'}}
  function openAt(n){// the list skips files that turned out missing, and attachments of comments that are not shown
    var l=bodyNodes().filter(function(x){return !x._miss}).concat($$('.mthumbs .mthumb').filter(function(b){return b._mi&&!b.classList.contains('miss')&&(b===n||b.getClientRects().length)}));
    var i=l.indexOf(n);if(i<0){l=[n];i=0}mzEl=n;mzAt=i;/* motion: the viewer zooms open from this picture */open(l.map(toItem),i)}
  // an image alone on its line fills the column; a tall or small one keeps its shape instead (class mfit)
  function fit(n){var fig=n.closest('figure.media');if(!fig||n.closest('td,th,li'))return;var w=n.naturalWidth,h=n.naturalHeight;if(w&&h)fig.classList.toggle('mfit',h/w>1.25||w<480)}
  function bodyMedia(){var doc=document.getElementById('doc');if(!doc)return;
    var nodes=bodyNodes();
    nodes.forEach(function(n,i){if(n._mb)return;n._mb=1;
      // a link to an image opens the viewer, never the raw file or a new tab
      if(n.tagName==='A'){n.classList.add('mlink');n.addEventListener('click',function(e){e.preventDefault();openAt(n)});return}
      var miss=function(){if(n._miss)return;n._miss=1;var s=n.getAttribute('src')||'';if(!s||/^blob:/.test(s)&&!n.getAttribute('data-hub-asset'))return;var p=el('p','mmiss','This '+(n.tagName==='VIDEO'?'video':'image')+' is missing from the report: '+s.replace(/#t=[\d.]+$/,'')+'. Fix: put the file next to report.md and run hub.mjs update, or ask the agent to re-add it.');p.setAttribute('role','note');n.after(p);n.hidden=true;var fx=n.parentNode&&n.parentNode.querySelector(':scope>.mexpand');if(fx)fx.remove()};
      n.addEventListener('error',miss);if(n.tagName==='IMG'&&n.complete&&n.naturalWidth===0&&n.getAttribute('src'))miss();
      if(n.tagName==='VIDEO'){n.addEventListener('error',miss,true);var fig=n.closest('figure')||n.parentNode;if(fig.querySelector(':scope>.mexpand'))return;var b=el('button','mexpand','⤢');b.type='button';b.title='Open full screen';b.setAttribute('aria-label','Open video full screen');b.onclick=function(){n.pause();openAt(n)};fig.classList.add('mhost');fig.appendChild(b);if(n.error)miss()}
      else{n.classList.add('mzoomable');n.tabIndex=0;n.setAttribute('role','button');if(!n.getAttribute('aria-label'))n.setAttribute('aria-label','Open image'+(n.getAttribute('alt')?': '+n.getAttribute('alt'):''));
        if(n.complete)fit(n);n.addEventListener('load',function(){fit(n)});
        // an image inside a link: the image wins, the link never navigates
        n.addEventListener('click',function(e){var a=n.closest('a[href]');if(a&&doc.contains(a))e.preventDefault();if(getSelection&&String(getSelection()).length)return;openAt(n)});
        n.addEventListener('keydown',function(e){if(e.key==='Enter'||e.key===' '){e.preventDefault();openAt(n)}})}})}
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',bodyMedia);else bodyMedia();

  window.__media={attach:attach,busy:busy,has:has,take:take,thumbs:thumbs,open:open,refresh:bodyMedia,canUpload:canUpload};
})();
