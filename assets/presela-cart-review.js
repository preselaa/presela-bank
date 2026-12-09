// A review reminder only; this does not reserve inventory or expire a cart.
const duration = 5 * 60 * 1000;
const storageKey = 'presela-cart-review-end-v1';
let deadline = 0;
try { deadline = Number(sessionStorage.getItem(storageKey)) || 0; } catch {}
class PreselaCartReview extends HTMLElement {
  connectedCallback() {
    this.stop();
    const dialog = this.closest('dialog');
    if (!dialog) return;
    this.observer = new MutationObserver(() => this.sync());
    this.observer.observe(dialog, {attributes:true,attributeFilter:['open']});
    this.sync();
  }
  disconnectedCallback() { this.observer?.disconnect(); this.stop(); }
  stop() { if (this.interval) clearInterval(this.interval); this.interval = null; }
  sync() {
    if (!this.closest('dialog')?.open) { this.stop(); return; }
    this.tick();
    if (!this.interval) this.interval = setInterval(() => this.tick(), 1000);
  }
  tick() {
    const now = Date.now();
    if (deadline <= now) {
      deadline = now + duration;
      try { sessionStorage.setItem(storageKey, String(deadline)); } catch {}
    }
    const seconds = Math.ceil((deadline - now) / 1000);
    const time = this.querySelector('[data-review-time]');
    if (time) {
      const minutes = String(Math.floor(seconds / 60)).padStart(2, '0');
      const remainder = String(seconds % 60).padStart(2, '0');
      time.textContent = `${minutes}:${remainder}`;
    }
  }
}
if (!customElements.get('presela-cart-review')) customElements.define('presela-cart-review', PreselaCartReview);
