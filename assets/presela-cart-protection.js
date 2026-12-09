/**
 * Returns keyed removals if shipping protection is the only thing left in the cart.
 *
 * @param {{ items?: { handle: string, key: string }[] }} cart
 * @returns {Record<string, number> | null}
 */
export function getOrphanedProtectionUpdates(cart) {
  const items = cart.items;
  if (!items?.length || items.some((item) => item.handle !== 'shipping-protection')) return null;
  return Object.fromEntries(items.map((item) => [item.key, 0]));
}

/** Remove Rat-only fee lines when no Rat Plushie remains in the cart. */
export function getOrphanedRatFeeUpdates(cart) {
  const items = cart.items || [];
  if (items.some((item) => item.handle === 'rat-plush')) return null;
  const feeItems = items.filter((item) => item.handle === 'rat-shipping-fee' || item.handle === 'rat-handling-fee');
  return feeItems.length ? Object.fromEntries(feeItems.map((item) => [item.key, 0])) : null;
}

let pendingMutation = Promise.resolve();
const drawerRenders = new WeakMap();

export function enqueueCartMutation(task) {
  const result = pendingMutation.then(task);
  pendingMutation = result.catch(() => {});
  return result;
}

export function trackDrawerRender(event, render) {
  drawerRenders.set(event, render);
}

export function waitForDrawerRender(event) {
  return drawerRenders.get(event);
}

export async function requestCart(path, body) {
  const root = window.Shopify?.routes?.root || '/';
  const options = {
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { Accept: 'application/json' },
  };
  if (body) {
    options.method = 'POST';
    options.headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(body);
  }
  const response = await fetch(root + path, options);
  const cart = await response.json();
  if (!response.ok || cart.status >= 400 || cart.errors) {
    const message = cart.description || cart.message || cart.errors;
    const error = new Error(typeof message === 'string' ? message : 'Unable to update your cart. Please try again.');
    error.status = Number(cart.status) || response.status;
    throw error;
  }
  return cart;
}
