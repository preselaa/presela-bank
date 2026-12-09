(() => {
  if (window.__preselaCowMotionHD) return;
  window.__preselaCowMotionHD = true;
  const states = new Map(), motion = matchMedia('(prefers-reduced-motion: reduce)');
  const selector = '[data-cow-motion][data-sheets]';
  const W=512,H=910,COLS=4,PER=16,COUNT=125,FPS=20;
  let raf=0;
  function inView(el, margin=0) {
    const r=el.getBoundingClientRect(), vv=window.visualViewport;
    const top=vv?vv.offsetTop:0,left=vv?vv.offsetLeft:0;
    return r.width>0 && r.height>0 && r.bottom>top-margin && r.top<top+(vv?vv.height:innerHeight)+margin && r.right>left && r.left<left+(vv?vv.width:innerWidth);
  }
  const eligible=s=>s.images[0]?.ready&&!s.manualPause&&!motion.matches&&!document.hidden&&inView(s.el);
  function load(s,n){
    if(n>=s.urls.length||s.images[n])return;
    const img=new Image(), item={img,ready:false};s.images[n]=item;
    img.onload=()=>{
      if(img.naturalWidth<4||img.naturalHeight<4)return;
      item.ready=true;
      if(n===0){draw(s,0);s.frame=0;}
      if(s.preloading)load(s,n+1);
      refresh();
    };
    img.onerror=()=>{delete s.images[n];};
    img.decoding='async';img.src=s.urls[n];
  }
  function preload(s){
    if(s.preloading)return;
    s.preloading=true;
    for(let i=0;i<s.urls.length;i++){
      if(!s.images[i]){load(s,i);break;}
      if(!s.images[i].ready)break;
    }
  }
  function draw(s,i){
    const item=s.images[Math.floor(i/PER)];
    if(!item?.ready)return false;
    const local=i%PER, sw=item.img.naturalWidth/COLS,sh=item.img.naturalHeight/4;
    s.ctx.drawImage(item.img,(local%COLS)*sw,Math.floor(local/COLS)*sh,sw,sh,0,0,W,H);
    return true;
  }
  function tick(t){
    raf=0;let active=false;
    for(const s of states.values()){
      if(!eligible(s)){s.last=0;continue;}
      active=true;
      const next=s.elapsed+(s.last?Math.min(t-s.last,150):0);
      s.last=t;
      const f=Math.floor(next*FPS/1000)%COUNT;
      if(f===s.frame||draw(s,f)){s.elapsed=next;s.frame=f;}
      else load(s,Math.floor(f/PER));
    }
    if(active)raf=requestAnimationFrame(tick);
  }
  function refresh(){
    document.querySelectorAll(selector).forEach(init);
    for(const [el,s] of states){
      if(!el.isConnected){observer?.unobserve(el);nearObserver?.unobserve(el);states.delete(el);continue;}
      if(inView(el,600)&&!motion.matches&&!document.hidden)preload(s);
      if(!eligible(s))s.last=0;
    }
    if([...states.values()].some(eligible)){if(!raf)raf=requestAnimationFrame(tick);}
    else if(raf){cancelAnimationFrame(raf);raf=0;}
  }
  const observer='IntersectionObserver' in window?new IntersectionObserver(refresh,{threshold:[0,.01,.5]}):null;
  const nearObserver='IntersectionObserver' in window?new IntersectionObserver(refresh,{rootMargin:'600px'}):null;
  function init(el){
    if(states.has(el))return;
    const canvas=el.querySelector('canvas'),ctx=canvas?.getContext('2d');if(!ctx)return;
    ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';
    const s={el,ctx,urls:el.dataset.sheets.split('|'),images:[],preloading:false,manualPause:false,last:0,elapsed:0,frame:0};
    states.set(el,s);load(s,0);
    const toggle=()=>{s.manualPause=!s.manualPause;s.last=0;refresh();};
    canvas.addEventListener('click',toggle);
    canvas.addEventListener('keydown',e=>{if(e.key===' '||e.key==='Enter'){e.preventDefault();toggle();}});
    observer?.observe(el);nearObserver?.observe(el);
  }
  window.addEventListener('scroll',refresh,{passive:true});
  window.addEventListener('resize',refresh,{passive:true});
  window.addEventListener('pageshow',refresh);
  window.visualViewport?.addEventListener('scroll',refresh,{passive:true});
  window.visualViewport?.addEventListener('resize',refresh,{passive:true});
  document.addEventListener('visibilitychange',refresh);
  document.addEventListener('shopify:section:load',refresh);
  if(motion.addEventListener)motion.addEventListener('change',refresh);else motion.addListener(refresh);
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',refresh,{once:true});else refresh();
})();