import { CartLinesUpdateEvent, StandardEvents } from '@shopify/events';
import { enqueueCartMutation, requestCart } from '@theme/presela-cart-protection';

const KEY = 'presela-vip-opt-in';
const optedIn = () => { try { return sessionStorage.getItem(KEY) === '1'; } catch { return false; } };
const setOpt = (on) => { try { on ? sessionStorage.setItem(KEY, '1') : sessionStorage.removeItem(KEY); } catch {} };
const sectionFields = () => ({
  sections: [...new Set([...document.querySelectorAll('cart-items-component[data-section-id]')].map((el) => el.dataset.sectionId).filter(Boolean))].slice(0, 5),
  sections_url: location.pathname,
});

function announce(target, cart, action, variant) {
  target.dispatchEvent(new CartLinesUpdateEvent({
    action,
    context: 'product',
    lines: [{ merchandiseId: String(variant), quantity: action === 'remove' ? 0 : 1 }],
    promise: Promise.resolve({
      cart: CartLinesUpdateEvent.createCartFromAjaxResponse(cart),
      detail: { items: cart.items, source: 'presela-vip-offer', itemCount: action === 'add' ? 1 : 0, sections: cart.sections, didError: false },
    }),
  }));
}

async function ensureVip(target, variant, consent) {
  return enqueueCartMutation(async () => {
    let cart = await requestCart('cart.js');
    const lines = cart.items.filter((i) => i.variant_id === variant);
    if (lines.length === 1 && lines[0].quantity === 1) return cart;
    if (lines.length) {
      cart = await requestCart('cart/update.js', { updates: Object.fromEntries(lines.map((l, i) => [l.key, i === 0 ? 1 : 0])), ...sectionFields() });
    } else {
      await requestCart('cart/add.js', { items: [{ id: variant, quantity: 1, properties: { 'Membership terms': '10-day free trial, then $39.99 USD every 28 days until canceled', 'Subscription consent': consent } }] });
      cart = await requestCart('cart/update.js', { updates: {}, ...sectionFields() });
    }
    if (!cart.items.some((i) => i.variant_id === variant)) throw new Error('VIP not added');
    announce(target, cart, 'add', variant);
    return cart;
  });
}

async function removeVip(target, variant) {
  return enqueueCartMutation(async () => {
    let cart = await requestCart('cart.js');
    const lines = cart.items.filter((i) => i.variant_id === variant);
    if (!lines.length) return cart;
    cart = await requestCart('cart/update.js', { updates: Object.fromEntries(lines.map((l) => [l.key, 0])), ...sectionFields() });
    announce(target, cart, 'remove', variant);
    return cart;
  });
}

class PreselaVipOffer extends HTMLElement {
  connectedCallback() {
    this.variant = Number(this.dataset.variant);
    this.box = this.querySelector('[data-ps-vip-offer-toggle]');
    this.status = this.querySelector('[data-ps-vip-offer-status]');
    requestCart('cart.js').then((c) => {
      const inCart = c.items.some((i) => i.variant_id === this.variant);
      this.box.checked = inCart;
      if (!inCart) setOpt(false);
    }).catch(() => {});
    this.box.addEventListener('change', () => this.toggle());
  }

  async toggle() {
    const on = this.box.checked;
    this.box.disabled = true;
    this.status.textContent = '';
    try {
      if (on) {
        setOpt(true);
        await ensureVip(this, this.variant, this.dataset.consent);
        this.status.textContent = 'Presela VIP (10-day free trial, then $39.99 every 28 days) is in your cart.';
      } else {
        setOpt(false);
        await removeVip(this, this.variant);
        this.status.textContent = 'Presela VIP removed from your cart.';
      }
    } catch (e) {
      this.box.checked = !on;
      setOpt(!on);
      this.status.textContent = 'Something went wrong. Please try again.';
    } finally {
      this.box.disabled = false;
    }
  }
}
if (!customElements.get('presela-vip-offer')) customElements.define('presela-vip-offer', PreselaVipOffer);

// If the shopper opted in, keep exactly one VIP line in the cart when other add-to-cart flows change it.
let guarding = false;
document.addEventListener(StandardEvents.cartLinesUpdate, (event) => {
  event.promise?.then(async ({ detail, cart }) => {
    if (guarding || detail?.source === 'presela-vip-offer' || !optedIn()) return;
    const offer = document.querySelector('presela-vip-offer');
    if (!offer) return;
    const current = await requestCart('cart.js');
    if (!current.items.length) return;
    if (current.items.some((i) => i.variant_id === Number(offer.dataset.variant))) return;
    guarding = true;
    try { await ensureVip(offer, Number(offer.dataset.variant), offer.dataset.consent); } catch {} finally { guarding = false; }
  }).catch(() => {});
});
