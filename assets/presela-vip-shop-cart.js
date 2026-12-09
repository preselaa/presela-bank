import { CartLinesUpdateEvent } from '@shopify/events';

document.addEventListener('submit', async (event) => {
  const form = event.target;
  if (!(form instanceof HTMLFormElement) || !form.matches('.ps-vshop form[data-vip-shop-cart]')) return;
  event.preventDefault();
  if (form.dataset.pending === 'true') return;
  const drawer = document.getElementById('cart-drawer');
  const button = form.querySelector('button[type="submit"]');
  const status = form.querySelector('[data-vip-shop-status]');
  const modal = form.closest('dialog');
  const data = new FormData(form);
  const id = Number(data.get('id'));
  const quantity = Number(data.get('quantity') || 1);
  if (!drawer || !button || !id || quantity < 1) {
    if (status) status.textContent = 'Unable to add this item. Please refresh and try again.';
    return;
  }
  form.dataset.pending = 'true';
  form.setAttribute('aria-busy','true');
  button.disabled = true;
  if (status) status.textContent = '';
  let added = false;
  try {
    const sectionIds = [...new Set(Array.from(document.querySelectorAll('cart-items-component[data-section-id]'), el => el.dataset.sectionId).filter(Boolean))].slice(0,5);
    const root = window.Shopify?.routes?.root || '/';
    const response = await fetch(root + 'cart/add.js', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ items: [{ id, quantity }], sections: sectionIds, sections_url: location.pathname })
    });
    const result = await response.json();
    if (!response.ok || result.status >= 400) throw new Error(result.description || result.message || 'Unable to add item.');
    added = true;
    const cartResponse = await fetch(root + 'cart.js', { headers: { Accept: 'application/json' }, cache: 'no-store' });
    if (!cartResponse.ok) throw new Error('Unable to refresh cart.');
    const cart = await cartResponse.json();
    if (modal?.open) modal.close();
    form.dispatchEvent(new CartLinesUpdateEvent({
      action: 'add', context: 'product', lines: [{ merchandiseId: String(id), quantity }],
      promise: Promise.resolve({
        cart: CartLinesUpdateEvent.createCartFromAjaxResponse(cart),
        detail: { items: cart.items, source: 'product-form-component', itemCount: quantity, sections: result.sections, didError: false }
      })
    }));
    await customElements.whenDefined('theme-drawer');
    const currentDrawer = document.getElementById('cart-drawer');
    if (currentDrawer && !currentDrawer.isOpen) currentDrawer.open();
    if (status) status.textContent = 'Added to cart.';
  } catch (error) {
    if (status) status.textContent = added ? 'Item added. Open your cart to review it before adding again.' : (error.message || 'Unable to add item. Please try again.');
  } finally {
    delete form.dataset.pending;
    form.removeAttribute('aria-busy');
    button.disabled = false;
  }
});
