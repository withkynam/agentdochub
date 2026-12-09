// Mermaid + Vega-Lite upgrade. The hand-drawn SVG stays as the fallback (file://, offline, load error).
(function(){
  var srcs=[].slice.call(document.querySelectorAll('script.viz'));
  if(!srcs.length)return;
  var css=function(v){return getComputedStyle(document.documentElement).getPropertyValue(v).trim()||v};
  function load(u){return new Promise(function(ok,no){var s=document.createElement('script');s.src=u;s.onload=ok;s.onerror=no;document.head.appendChild(s)})}
  function libs(needMm,needVl){
    if(window.__VIZ_INLINE||location.protocol==='file:')return Promise.resolve();
    var p=[];
    if(needMm&&!window.mermaid)p.push(load('/vendor/mermaid.min.js'));
    if(needVl&&!window.vegaEmbed)p.push(load('/vendor/vega.min.js').then(function(){return load('/vendor/vega-lite.min.js')}).then(function(){return load('/vendor/vega-embed.min.js')}));
    return Promise.all(p.map(function(x){return x.catch(function(){})}));
  }
  function res(o){if(typeof o==='string')return /^--[a-z0-9]+$/.test(o)?css(o):o;if(Array.isArray(o))return o.map(res);if(o&&typeof o==='object'){var r={};for(var k in o)r[k]=res(o[k]);return r}return o}
  function vlConfig(){var font='-apple-system,BlinkMacSystemFont,"Segoe UI",Inter,Roboto,sans-serif',m=css('--mut'),b=css('--bd');
    return {font:font,view:{stroke:null},axis:{labelColor:m,titleColor:m,domainColor:b,tickColor:b,gridColor:b,gridOpacity:.6,labelFontSize:12},legend:{labelColor:css('--fg'),labelFontSize:12,symbolType:'circle'},text:{color:css('--fg'),fontSize:12},arc:{stroke:css('--card'),strokeWidth:1.5}}}
  function mmVars(){return {fontFamily:'-apple-system,BlinkMacSystemFont,"Segoe UI",Inter,Roboto,sans-serif',fontSize:'14px',background:css('--card'),primaryColor:css('--card'),primaryBorderColor:css('--bd'),primaryTextColor:css('--fg'),secondaryColor:css('--dir'),tertiaryColor:css('--dir'),lineColor:css('--mut'),textColor:css('--fg'),mainBkg:css('--card'),nodeBorder:css('--bd'),edgeLabelBackground:css('--card'),cScale0:css('--c1'),cScale1:css('--c2'),cScale2:css('--c3'),cScale3:css('--c4'),cScale4:css('--c5'),cScale5:css('--c6'),cScaleLabel0:'#1d1d1b',cScaleLabel1:'#1d1d1b',cScaleLabel2:'#1d1d1b',cScaleLabel3:'#1d1d1b',cScaleLabel4:'#1d1d1b',cScaleLabel5:'#1d1d1b'}}
  var n=0;
  function draw(){
    srcs.forEach(function(s){
      var host=s.parentNode,kind=s.getAttribute('data-kind'),data;try{data=JSON.parse(s.textContent)}catch(e){return}
      var out=host.querySelector(':scope>.viz-out');
      if(!out){out=document.createElement('div');out.className='viz-out';host.insertBefore(out,s)}
      if(kind==='vl'&&window.vegaEmbed){
        var spec=res(data);spec.config=Object.assign(vlConfig(),spec.config||{});
        window.vegaEmbed(out,spec,{actions:false,renderer:'svg'}).then(function(res){host.classList.add('viz-on');if(window.__vizRendered)window.__vizRendered();res.view.addEventListener('click',function(e,item){var d=item&&item.datum;if(!d||!window.__commentItem)return;var lb=d.part?d.part:d.series&&d.x!=null?d.x:d.label!=null?d.label:null;if(lb!=null)window.__commentItem(host,String(lb))})}).catch(function(){out.remove()});
      }else if(kind==='mm'&&window.mermaid){
        var txt=data.replace(/var\((--[a-z0-9]+)\)/g,function(_,v){return css(v)});
        window.mermaid.render('mmviz'+(++n),txt).then(function(r){out.innerHTML=r.svg;host.classList.add('viz-on');if(window.__vizRendered)window.__vizRendered();out.onclick=function(e){var nd=e.target.closest&&e.target.closest('.node');if(nd&&window.__nodePick){var nk=(nd.id||'').match(/-([ngt]\d+)-\d+$/);window.__nodePick(host,nd,nk?nk[1]:null)}else if(nd&&window.__commentItem){var mm=(nd.id||'').match(/-([ngt]\d+)-\d+$/);window.__commentItem(host,nd.textContent,mm?mm[1]:null)}}}).catch(function(){out.remove();var e=document.getElementById('dmmviz'+n);if(e)e.remove()});
      }
    });
  }
  function init(){
    if(window.mermaid)window.mermaid.initialize({startOnLoad:false,securityLevel:'strict',theme:'base',themeVariables:mmVars(),flowchart:{htmlLabels:true,curve:'basis'}});
    draw();
  }
  var started=false;var go=function(){if(started)return;if(!innerWidth||!innerHeight||document.visibilityState==='hidden'){addEventListener('resize',go);document.addEventListener('visibilitychange',go);return}
    started=true;removeEventListener('resize',go);libs(srcs.some(function(s){return s.dataset.kind==='mm'}),srcs.some(function(s){return s.dataset.kind==='vl'})).then(init)};
  if(document.readyState==='complete')go();else window.addEventListener('load',go);
  var redo=function(){if(window.mermaid||window.vegaEmbed)setTimeout(init,30)};
  new MutationObserver(redo).observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});
  if(window.matchMedia)matchMedia('(prefers-color-scheme: dark)').addEventListener('change',redo);
})();
