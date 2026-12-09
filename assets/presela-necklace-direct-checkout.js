const base = () => {
  const routes = window.Shopify && window.Shopify.routes;
  return routes && routes.root ? routes.root : "/";
};

function necklaceItems(bundle) {
  if (typeof bundle.getItems === "function") return bundle.getItems();
  const offer = bundle.querySelector('[data-necklace-offer]:has([data-necklace-qty][aria-pressed="true"])');
  if (!offer) return null;
  const raw = bundle.querySelector("[data-necklace-variants]");
  const variants = JSON.parse(raw && raw.textContent ? raw.textContent : "[]");
  const items = new Map();
  const error = bundle.querySelector("[data-necklace-error]");
  for (const pick of offer.querySelectorAll("[data-necklace-pick]")) {
    const variant = variants.find((item) => String(item.id) === pick.value && item.available);
    if (!variant) {
      if (error) error.hidden = false;
      return null;
    }
    items.set(variant.id, (items.get(variant.id) || 0) + 1);
  }
  if (error) error.hidden = true;
  return Array.from(items, ([id, quantity]) => ({ id, quantity }));
}

async function checkoutNecklace(bundle) {
  if (bundle.dataset.checkingOut === "true") return;
  const items = necklaceItems(bundle);
  if (!items || !items.length) return;
  bundle.dataset.checkingOut = "true";
  const form = bundle.closest("form");
  if (form) form.setAttribute("aria-busy", "true");
  const buttons = form ? [...form.querySelectorAll('button[name="add"]')] : [];
  buttons.forEach((item) => { item.disabled = true; });
  const root = base();
  const headers = { "Content-Type": "application/json", Accept: "application/json" };
  try {
    const addedResponse = await fetch(root + "cart/add.js", {
      method: "POST",
      credentials: "same-origin",
      headers,
      body: JSON.stringify({ items }),
    });
    const added = await addedResponse.json();
    if (!addedResponse.ok || added.status) {
      const message = added.description ? added.description : added.message;
      throw new Error(message ? message : "Unable to add your selection.");
    }
    const cartResponse = await fetch(root + "cart.js", {
      credentials: "same-origin",
      headers: { Accept: "application/json" },
      cache: "no-store",
    });
    const cart = await cartResponse.json();
    const updates = {};
    const lines = cart.items ? cart.items : [];
    for (const item of lines) {
      if (item.handle === "shipping-protection") updates[item.key] = 0;
    }
    if (Object.keys(updates).length) {
      const clearedResponse = await fetch(root + "cart/update.js", {
        method: "POST",
        credentials: "same-origin",
        headers,
        body: JSON.stringify({ updates }),
      });
      const cleared = await clearedResponse.json();
      if (!clearedResponse.ok || cleared.status) {
        const message = cleared.description ? cleared.description : cleared.message;
        throw new Error(message ? message : "Unable to update your cart.");
      }
    }
    const checkoutButton = document.querySelector(".cart__checkout-button");
    if (checkoutButton) {
      checkoutButton.click();
      return;
    }
    window.location.assign(root + "checkout");
  } catch (error) {
    delete bundle.dataset.checkingOut;
    if (form) form.removeAttribute("aria-busy");
    buttons.forEach((item) => { item.disabled = false; });
    const node = bundle.querySelector("[data-necklace-error]");
    if (node) {
      node.hidden = false;
      node.textContent = error.message ? error.message : "Unable to continue to checkout.";
    }
  }
}

function bind(bundle) {
  if (!(bundle instanceof Element)) return;
  if (bundle.dataset.directCheckout === "true") return;
  const form = bundle.closest("form");
  if (!form) return;
  bundle.dataset.directCheckout = "true";
  form.addEventListener("click", (event) => {
    const target = event.target instanceof Element ? event.target : null;
    const button = target ? target.closest('button[name="add"]') : null;
    if (!button || !form.contains(button)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    checkoutNecklace(bundle);
  }, true);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    event.stopImmediatePropagation();
    checkoutNecklace(bundle);
  }, true);
}

function scan() {
  document.querySelectorAll("presela-necklace-bundle").forEach(bind);
}

customElements.whenDefined("presela-necklace-bundle").then(scan);
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", scan);
scan();
new MutationObserver(scan).observe(document.documentElement, { childList: true, subtree: true });
