import { CartLinesUpdateEvent } from '@shopify/events';

async function requestCart(path, body) {
  const root = window.Shopify.routes.root;
  const response = await fetch(root + path, {
    method: body ? 'POST' : 'GET',
    headers: { Accept: 'application/json', ...(body && { 'Content-Type': 'application/json' }) },
    body: body ? JSON.stringify(body) : undefined,
    cache: 'no-store',
  });
  const data = await response.json();
  if (!response.ok || data.status >= 400) throw new Error(data.description || data.message);
  return data;
}

class PreselaVipCart extends HTMLElement {
  #pending = false;

  constructor() {
    super();
    this.addEventListener('click', this.#addToCart);
  }

  #addToCart = async (event) => {
    const button = event.target.closest('button');
    if (!button || this.#pending) return;

    const consent = this.parentElement?.querySelector('[data-ps-vip-consent]');
    const consentError = this.parentElement?.querySelector('[data-ps-vip-consent-error]');
    if (consent && !consent.checked) {
      if (consentError) consentError.hidden = false;
      consent.focus();
      return;
    }
    if (consentError) consentError.hidden = true;

    this.#pending = true;
    button.setAttribute('aria-disabled', 'true');
    this.setAttribute('aria-busy', 'true');
    const status = this.querySelector('[data-vip-status]');
    const alert = this.closest('.ps-vip__hero').querySelector('[data-vip-error]');
    status.textContent = '';
    alert.hidden = true;

    try {
      if (navigator.locks) {
        await navigator.locks.request('presela-vip-cart', () => this.#ensureMembershipLine());
      } else {
        await this.#ensureMembershipLine();
      }
      status.textContent = this.dataset.added;
    } catch {
      alert.textContent = this.dataset.error;
      alert.hidden = false;
    } finally {
      this.#pending = false;
      button.removeAttribute('aria-disabled');
      this.removeAttribute('aria-busy');
    }
  };

  async #ensureMembershipLine() {
    const variant = Number(this.dataset.variant);
    const sellingPlan = Number(this.dataset.sellingPlan);
    const drawer = document.querySelector('#cart-drawer');
    if (!drawer) throw new Error('Cart drawer unavailable');

    const sectionIds = [...new Set(Array.from(
      document.querySelectorAll('cart-items-component[data-section-id]'),
      (element) => element.dataset.sectionId,
    ).filter(Boolean))].slice(0, 5);
    const sectionFields = { sections: sectionIds, sections_url: location.pathname };
    let cart = await requestCart('cart.js');
    let matches = cart.items.filter((item) => item.variant_id === variant);
    const hasCorrectPlan = (item) => Number(item.selling_plan_allocation?.selling_plan?.id || 0) === sellingPlan;
    if (matches.some((item) => !hasCorrectPlan(item))) throw new Error('A different membership offer is already in the cart');
    let sections;
    const added = matches.length === 0;

    if (added) {
      const line = { id: variant, quantity: 1 };
      if (sellingPlan) line.selling_plan = sellingPlan;
      const result = await requestCart('cart/add.js', {
        items: [line],
        ...sectionFields,
      });
      sections = result.sections;
      cart = await requestCart('cart.js');
      matches = cart.items.filter((item) => item.variant_id === variant);
    }

    if (matches.length > 1 || matches[0]?.quantity > 1) {
      const updates = Object.fromEntries(matches.map((item, index) => [item.key, index === 0 ? 1 : 0]));
      cart = await requestCart('cart/update.js', { updates, ...sectionFields });
      sections = cart.sections;
    }

    if (!cart.items.some((item) => item.variant_id === variant && hasCorrectPlan(item))) {
      throw new Error('Membership plan was not added');
    }

    this.dispatchEvent(new CartLinesUpdateEvent({
      action: added ? 'add' : 'change',
      context: 'product',
      lines: [{ merchandiseId: String(variant), quantity: 1 }],
      promise: Promise.resolve({
        cart: CartLinesUpdateEvent.createCartFromAjaxResponse(cart),
        detail: {
          items: cart.items,
          source: 'product-form-component',
          itemCount: added ? 1 : 0,
          sections,
          didError: false,
        },
      }),
    }));

    await customElements.whenDefined('theme-drawer');
    if (!drawer.isOpen) drawer.open();
  }
}

if (!customElements.get('presela-vip-cart')) {
  customElements.define('presela-vip-cart', PreselaVipCart);
}
