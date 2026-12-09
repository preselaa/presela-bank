const MIN_CYCLE_SECONDS = 105 * 60;
const MAX_CYCLE_SECONDS = 120 * 60;
const STORAGE_KEY = 'presela-banner-cycle:v2';
class PreselaSaleBanner extends HTMLElement {
  connectedCallback() {
    this.abort?.abort();
    this.abort = new AbortController();
    this.end = 0;
    this.zeroShown = false;
    const {signal} = this.abort;
    const refresh = () => this.tick();
    window.addEventListener('pageshow', refresh, {signal});
    window.addEventListener('storage', e => { if(e.key === STORAGE_KEY){this.readEnd();this.tick();} }, {signal});
    this.readEnd();
    this.tick();
    clearInterval(this.interval);
    this.interval = setInterval(refresh, 1000);
  }
  disconnectedCallback(){clearInterval(this.interval);this.abort?.abort();}
  readEnd(){
    try {
      const stored=Number(localStorage.getItem(STORAGE_KEY));
      if(stored>0 && stored<=Date.now()+MAX_CYCLE_SECONDS*1000) this.end=stored;
    } catch {}
  }
  start(now){
    const duration=MIN_CYCLE_SECONDS+Math.floor(Math.random()*(MAX_CYCLE_SECONDS-MIN_CYCLE_SECONDS+1));
    this.end=now+duration*1000;
    this.zeroShown=false;
    try {localStorage.setItem(STORAGE_KEY,String(this.end));}catch{}
  }
  tick(){
    const now=Date.now();
    if(!this.end)this.start(now);
    if(now>=this.end){
      if(this.zeroShown)this.start(now);
      else this.zeroShown=true;
    } else this.zeroShown=false;
    const remaining=Math.max(0,Math.ceil((this.end-now)/1000));
    const values={hours:Math.floor(remaining/3600),minutes:Math.floor(remaining/60)%60,seconds:remaining%60};
    for(const [key,value] of Object.entries(values)){
      const node=this.querySelector('[data-ps-'+key+']');
      if(node)node.textContent=String(value).padStart(2,'0');
    }
    const timer=this.querySelector('.ps-sale-timer');
    if(timer)timer.hidden=false;
  }
}
if(!customElements.get('presela-sale-banner'))customElements.define('presela-sale-banner',PreselaSaleBanner);
