  // ---------- lane column: the WHOLE comments column is resizable by dragging its left edge ----------
  // One grip on the column's left edge (shown on hover). Width 300 px .. 55% of the window (and the report keeps at
  // least 360 px), remembered per person in this browser, double-click (or Enter) resets. The width is the CSS
  // variable --cmw on .layout, so the report column reflows by itself. An expanded thread (thread-panel.js) fills the
  // same column; it has its own remembered width ('tpw', wider by default) and uses the same grip.
  var CMW_KEY='cmw',TPW_KEY='tpw',TPW_DEF=480,CMW_MIN=300,CMW_DOC_MIN=360;
  var cgrip=el('div');cgrip.id='cgrip';cgrip.appendChild(el('i'));cgrip.tabIndex=0;
  cgrip.setAttribute('role','separator');cgrip.setAttribute('aria-orientation','vertical');cgrip.setAttribute('aria-label','Resize the comments column');
  cgrip.title='Drag to resize · double-click to reset';margin.appendChild(cgrip);
  function cmwRead(k){var v=0;try{v=+localStorage.getItem(k)||0}catch(e){}return v}
  function cmwKey(){return xpId?TPW_KEY:CMW_KEY}
  // the widest the column may be now: 55% of the window, and the report column keeps CMW_DOC_MIN
  function colMax(){var lay=$('.layout'),cap=innerWidth*0.55;if(!lay)return Math.max(CMW_MIN,cap);var cs=getComputedStyle(lay),tr=cs.gridTemplateColumns.split(' ').map(parseFloat);
    if(cs.display!=='grid'||tr.length<2||tr.some(isNaN))return Math.round(Math.max(CMW_MIN,cap));
    var other=parseFloat(cs.paddingLeft)+parseFloat(cs.paddingRight)+(parseFloat(cs.columnGap)||0)*(tr.length-1);for(var i=0;i<tr.length-2;i++)other+=tr[i];
    return Math.round(Math.max(CMW_MIN,Math.min(cap,lay.clientWidth-other-CMW_DOC_MIN)))}
  function clampW(w){return Math.round(Math.max(CMW_MIN,Math.min(colMax(),w)))}
  // the width to show now; 0 = the stylesheet's default column
  function colWant(){if(xpId)return clampW(cmwRead(TPW_KEY)||Math.max(TPW_DEF,cmwRead(CMW_KEY)));var c=cmwRead(CMW_KEY);return c?clampW(c):0}
  function setCol(w){var lay=$('.layout');if(!lay)return;if(w&&!sheet())lay.style.setProperty('--cmw',w+'px');else lay.style.removeProperty('--cmw');
    cgrip.setAttribute('aria-valuemin',CMW_MIN);cgrip.setAttribute('aria-valuenow',Math.round(margin.getBoundingClientRect().width))}
  function applyCol(){setCol(colWant())}
  function saveCol2(w){try{localStorage.setItem(cmwKey(),w)}catch(e){}}
  // drag: put the column's left edge under the pointer. The grid is centred, so 1 px of width can move the edge by
  // 1 px or by half a px; measure the real slope once and correct, so the edge tracks the pointer exactly.
  function colEdgeTo(x){var r=margin.getBoundingClientRect(),l0=r.left,w0=r.width;if(Math.abs(l0-x)<0.5)return;
    var w1=clampW(w0+(l0-x));setCol(w1);var l1=margin.getBoundingClientRect().left,s=w1!==w0?(l0-l1)/(w1-w0):0;
    if(s>0.05&&Math.abs(l1-x)>=0.5){w1=clampW(w1+(l1-x)/s);setCol(w1)}saveCol2(w1)}
  var cgT=0;function colSettle(){clearTimeout(cgT);cgT=setTimeout(function(){place()},90)}
  cgrip.onpointerdown=function(e){if(sheet()||e.button)return;e.preventDefault();try{cgrip.setPointerCapture(e.pointerId)}catch(x){}
    var off=e.clientX-margin.getBoundingClientRect().left,root=document.documentElement;root.classList.add('cdrag');
    cgrip.onpointermove=function(ev){colEdgeTo(ev.clientX-off);colSettle()};
    cgrip.onpointerup=cgrip.onpointercancel=function(){cgrip.onpointermove=cgrip.onpointerup=cgrip.onpointercancel=null;root.classList.remove('cdrag');clearTimeout(cgT);colDone()}};
  // a new width changes which comments are longer than 6 lines: redo "See more", then line the cards up again
  function colDone(){if(!xpId)clampLong();place()}
  function colReset(){try{localStorage.removeItem(cmwKey())}catch(x){}applyCol();colDone()}
  cgrip.ondblclick=function(e){e.preventDefault();colReset()};
  cgrip.onkeydown=function(e){if(sheet())return;var d=e.key==='ArrowLeft'?16:e.key==='ArrowRight'?-16:0;
    if(d){e.preventDefault();var w=clampW(margin.getBoundingClientRect().width+d);setCol(w);saveCol2(w);colDone()}else if(e.key==='Enter'){e.preventDefault();colReset()}};
  addEventListener('resize',applyCol);
  // another tab or report of the same person changed the width: follow it
  addEventListener('storage',function(e){if(e.key===CMW_KEY||e.key===TPW_KEY||e.key===null){applyCol();placeSoon()}});
  applyCol();placeSoon();
  window.__cmw=function(){return {w:Math.round(margin.getBoundingClientRect().width),max:colMax(),saved:cmwRead(CMW_KEY),panel:cmwRead(TPW_KEY)}};
  // ---------- end lane column ----------
