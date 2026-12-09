import { CartLinesUpdateEvent } from '@shopify/events';
import { enqueueCartMutation, getOrphanedProtectionUpdates, requestCart, waitForDrawerRender } from '@theme/presela-cart-protection';

const optOutKey = 'presela-shipping-protection-opt-out';
let optedOut = false;
try { optedOut = sessionStorage.getItem(optOutKey) === 'true'; } catch {}

class PreselaShippingProtection extends HTMLElement {
  connectedCallback() {
    if (!this.bound) {
      this.addEventListener('change', (event) => {
        if (event.target.matches('[data-protection-toggle]')) this.change(event.target);
      });
      this.bound = true;
    }

    const dialog = this.closest('dialog');
    if (!dialog) return;
    this.observer = new MutationObserver(() => this.selectByDefault(dialog));
    this.observer.observe(dialog, { attributes: true, attributeFilter: ['open'] });
    queueMicrotask(() => this.selectByDefault(dialog));
  }

  disconnectedCallback() {
    this.observer?.disconnect();
  }

  selectByDefault(dialog) {
    if (!this.isConnected) return;
    const input = this.querySelector('[data-protection-toggle]');
    if (!input) return;
    const inCart = this.dataset.inCart === 'true';
    if (optedOut) {
      if (!inCart) input.checked = false;
      return;
    }
    if (!dialog.open) return;
    if (!input.disabled && !inCart && !this.hasAttribute('data-protection-only')) {
      input.checked = true;
      this.change(input, true);
    }
  }

  async change(input, automatic = false) {
    const selected = automatic || input.checked;
    input.checked = automatic ? true : selected;
    if (document.documentElement.dataset.psProtectionPending === 'true') return;

    const variant = Number(this.dataset.variant);
    const product = Number(this.dataset.product);
    const errorNode = this.querySelector('[data-protection-error]');
    const checkout = Array.from(this.closest('dialog')?.querySelectorAll('button[name="checkout"]:enabled') || []);
    document.documentElement.dataset.psProtectionPending = 'true';
    if (!automatic) input.disabled = true;
    checkout.forEach((button) => { button.disabled = true; });
    if (errorNode) errorNode.hidden = true;

    try {
      await enqueueCartMutation(async () => {
        const isProtection = (item) => Number(item.product_id) === product || Number(item.variant_id) === variant;
        let cart = await requestCart('cart.js');
        const lines = cart.items.filter(isProtection);
        const sections = [...new Set(Array.from(document.querySelectorAll('cart-items-component[data-section-id]'),
          (element) => element.dataset.sectionId))].filter(Boolean).slice(0, 5);
        const sectionFields = { sections, sections_url: location.pathname };

        let result;
        if (selected && cart.items.some((item) => !isProtection(item))) {
          if (!lines.length) {
            result = await requestCart('cart/add.js', { items: [{ id: variant, quantity: 1 }], ...sectionFields });
            cart = await requestCart('cart.js');
          } else if (lines.length > 1 || lines[0].quantity !== 1) {
            const updates = Object.fromEntries(lines.map((item, index) => [item.key, index === 0 ? 1 : 0]));
            cart = result = await requestCart('cart/update.js', { updates, ...sectionFields });
          }
        } else if (lines.length) {
          const updates = Object.fromEntries(lines.map((item) => [item.key, 0]));
          cart = result = await requestCart('cart/update.js', { updates, ...sectionFields });
        }

        const orphans = getOrphanedProtectionUpdates(cart);
        if (orphans) cart = result = await requestCart('cart/update.js', { updates: orphans, ...sectionFields });
        const actual = cart.items.some(isProtection);
        if (!automatic) {
          optedOut = !selected;
          try { sessionStorage.setItem(optOutKey, String(optedOut)); } catch {}
        }

        const event = new CartLinesUpdateEvent({
          action: actual ? 'add' : 'remove',
          context: 'cart',
          lines: [{ merchandiseId: String(variant), quantity: actual ? 1 : 0 }],
          promise: Promise.resolve({
            cart: CartLinesUpdateEvent.createCartFromAjaxResponse(cart),
            detail: {
              items: cart.items,
              absoluteItemCount: cart.item_count,
              cartTotal: cart.total_price,
              itemCount: cart.item_count,
              sections: result?.sections,
              source: 'presela-shipping-protection',
              didError: false,
            },
          }),
        });
        document.dispatchEvent(event);
        await waitForDrawerRender(event);
      });
    } catch (error) {
      if (errorNode) {
        errorNode.textContent = error.message || 'Could not update shipping protection. Please try again.';
        errorNode.hidden = false;
      }
    } finally {
      delete document.documentElement.dataset.psProtectionPending;
      if (input.isConnected) input.disabled = false;
      checkout.forEach((button) => { if (button.isConnected) button.disabled = false; });
    }
  }
}

if (!customElements.get('presela-shipping-protection')) {
  customElements.define('presela-shipping-protection', PreselaShippingProtection);
}
