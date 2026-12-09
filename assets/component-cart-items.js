import { Component } from '@theme/component';
import { resetShimmer } from '@theme/utilities';
import { morphSection, sectionRenderer } from '@theme/section-renderer';
import { ThemeEvents, QuantitySelectorUpdateEvent, CartSectionRestoredEvent } from '@theme/events';
import { cartPerformance } from '@theme/performance';
import {
  enqueueCartMutation,
  getOrphanedProtectionUpdates,
  getOrphanedRatFeeUpdates,
  requestCart,
  trackDrawerRender,
} from '@theme/presela-cart-protection';
import {
  createViewEventElement,
  CartErrorEvent,
  CartDiscountUpdateEvent,
  CartLinesUpdateEvent,
  CartNoteUpdateEvent,
  StandardEvents,
} from '@shopify/events';

/** @typedef {import('./utilities').TextComponent} TextComponent */

/**
 * A custom element that displays a cart items component.
 *
 * @typedef {object} Refs
 * @property {HTMLElement[]} quantitySelectors - The quantity selector elements.
 * @property {HTMLTableRowElement[]} cartItemRows - The cart item rows.
 * @property {TextComponent} cartTotal - The cart total.
 *
 * @extends {Component<Refs>}
 */
export class CartItemsComponent extends createViewEventElement(Component) {
  /** @type {Set<Promise<boolean>>} */
  static #pendingQuantityUpdates = new Set();

  /** The number of Check out submits that wait for quantity saves, across all cart instances. */
  static #checkoutHolds = 0;

  /**
   * Includes quantity mutations, their section renders, and control cleanup across all cart instances.
   * Each promise resolves to true when the store rejected the quantity and the line shows the error.
   * @returns {ReadonlyArray<Promise<boolean>>} A snapshot that cannot modify the shared pending set.
   */
  static get pendingQuantityUpdates() {
    return Array.from(CartItemsComponent.#pendingQuantityUpdates);
  }

  #handleQuantityChange = (event) => {
    if (event instanceof QuantitySelectorUpdateEvent) this.#onQuantityChange(event);
  };

  /** @type {Promise<any> | null} */
  #pendingCartFetch = null;

  /**
   * True when the event was dispatched from outside this cart-items-component (e.g.
   * `Shopify.actions.updateCart(...)` from an external app, or the SFAPI default
   * handler). Internal dispatchers (cart-discount-component, cart-note) live inside
   * `this` and either morph the section themselves or don't need a refresh — running
   * a fallback render in that case double-renders and can clobber form state.
   * @param {Event} event
   */
  #isExternalCartUpdate(event) {
    return !(event.target instanceof Node) || !this.contains(event.target);
  }

  /**
   * Refreshes this section when a cart AJAX response cannot include rendered section HTML.
   * @param {Object} [options] - Additional section morph options.
   * @param {boolean} [options.injectStylesheet]
   * @param {(html: string) => boolean} [options.shouldRender] - Return false to keep the current section.
   */
  async #refreshCartSection(options = {}) {
    try {
      await sectionRenderer.renderSection(this.sectionId, {
        cache: false,
        mode: this.isDrawer ? 'hydration' : 'full',
        ...options,
      });
      this.#updateCartQuantitySelectorButtonStates();
    } catch (error) {
      if (error?.name === 'AbortError') return;

      this.dispatchEvent(
        new CartErrorEvent({
          error: error?.message || 'Failed to refresh cart',
          code: 'SERVICE_UNAVAILABLE',
        })
      );
    }
  }

  /** @param {CartDiscountUpdateEvent} event */
  #handleDiscountUpdate = (event) => {
    const isExternalCartUpdate = this.#isExternalCartUpdate(event);

    event.promise
      ?.then(({ detail }) => {
        if (!isExternalCartUpdate) return;

        const sectionsHtml = detail?.sections?.[this.sectionId];
        if (sectionsHtml) {
          sectionRenderer.abortRender(this.sectionId);
          morphSection(this.sectionId, sectionsHtml, { mode: this.isDrawer ? 'hydration' : 'full' });
          this.#updateCartQuantitySelectorButtonStates();
        } else {
          // External caller (Shopify.actions.updateCart or SFAPI default handler) didn't
          // attach sections; refetch so the discount UI reflects the post-mutation cart.
          this.#refreshCartSection();
        }
      })
      .catch((error) => {
        if (error?.name !== 'AbortError') console.warn('[cart-items] Event promise rejected:', error);
      });
  };

  /** @param {CartNoteUpdateEvent} event */
  #handleNoteUpdate = (event) => {
    // Internal cart-note dispatches don't need a section refresh — the user typed the
    // value and the textarea retains it. Only external callers need the UI synced.
    if (!this.#isExternalCartUpdate(event)) return;
    event.promise
      ?.then(({ detail }) => {
        const sections = /** @type {Record<string, string> | undefined} */ (detail?.sections);
        const sectionsHtml = sections?.[this.sectionId];
        if (sectionsHtml) {
          sectionRenderer.abortRender(this.sectionId);
          morphSection(this.sectionId, sectionsHtml, { mode: this.isDrawer ? 'hydration' : 'full' });
          this.#updateCartQuantitySelectorButtonStates();
        } else {
          this.#refreshCartSection();
        }
      })
      .catch((error) => {
        if (error?.name !== 'AbortError') console.warn('[cart-items] Event promise rejected:', error);
      });
  };

  connectedCallback() {
    super.connectedCallback();
    this.addEventListener('formdata', this.#preserveCartQuantityOrder);
    this.addEventListener('click', this.#handleRemoveClick, true);

    document.addEventListener(StandardEvents.cartLinesUpdate, this.#handleCartUpdate);
    document.addEventListener(ThemeEvents.quantitySelectorUpdate, this.#handleQuantityChange);
    document.addEventListener(StandardEvents.cartDiscountUpdate, this.#handleDiscountUpdate);
    document.addEventListener(StandardEvents.cartNoteUpdate, this.#handleNoteUpdate);
    window.addEventListener('pageshow', this.#handlePageShow);
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    this.removeEventListener('formdata', this.#preserveCartQuantityOrder);
    this.removeEventListener('click', this.#handleRemoveClick, true);

    document.removeEventListener(StandardEvents.cartLinesUpdate, this.#handleCartUpdate);
    document.removeEventListener(ThemeEvents.quantitySelectorUpdate, this.#handleQuantityChange);
    document.removeEventListener(StandardEvents.cartDiscountUpdate, this.#handleDiscountUpdate);
    document.removeEventListener(StandardEvents.cartNoteUpdate, this.#handleNoteUpdate);
    window.removeEventListener('pageshow', this.#handlePageShow);
  }

  /** @param {number} line */
  #getCartRow(line) {
    return this.refs.cartItemRows.find((row) => Number(row.dataset.lineIndex) === Number(line));
  }

  /** @param {FormDataEvent} event */
  #preserveCartQuantityOrder = (event) => {
    if (!this.isDrawer || !(event.target instanceof HTMLFormElement)) return;

    // Drawer rows can be displayed in a different order from Shopify's cart lines.
    const inputs = Array.from(event.target.querySelectorAll('input[name="updates[]"]:not(:disabled)'));
    if (inputs.length !== event.formData.getAll('updates[]').length) return;

    inputs.sort((a, b) => Number(a.dataset.cartLine) - Number(b.dataset.cartLine));
    event.formData.delete('updates[]');
    for (const input of inputs) event.formData.append('updates[]', input.value);
  };

  /**
   * Re-renders the cart section when the page is restored from the back/forward cache.
   *
   * A restored page replays a frozen DOM, so the line items still show whatever the cart
   * held before the shopper navigated away. `cart-icon.js` self-corrects its count bubble
   * on this same event, which is why the bubble and the cart body disagree until a reload.
   *
   * `persisted` alone does not cover Chrome. Chrome refuses the bfcache for any document holding
   * the Sign in with Shop iframe, `/services/login_with_shop/authorize` inside the shadow root of
   * `shopify-account > shop-login`, and every product page carries one. A shopper's Back there
   * rebuilds the document from the HTTP disk cache instead: `persisted` is false and the frozen
   * cart markup renders anyway. Only the navigation entry separates that from an ordinary page
   * view, so it is the second channel. Safari and Firefox do restore the same page and arrive
   * through `persisted`. Measured on os3 across all three browsers, 2026-09-03.
   *
   * Both channels are still needed. A restored document keeps its ORIGINAL navigation entry in
   * Chrome and Safari, reporting `navigate`, so `back_forward` alone would miss every real
   * restore. And `pageshow` fires after `load` on every ordinary navigation, so dropping both
   * guards would put a section fetch on every page view.
   *
   * @param {PageTransitionEvent} event
   */
  #handlePageShow = (event) => {
    const navigationEntry = globalThis.performance?.getEntriesByType?.('navigation')[0];
    const navigationType = CartItemsComponent.#isNavigationTiming(navigationEntry) ? navigationEntry.type : undefined;
    if (!event.persisted && navigationType !== 'back_forward') return;
    // `section_id` is optional in `snippets/cart-items-component.liquid` and the `sectionId`
    // getter throws without it. Every other caller reads it inside a promise chain that
    // already has a catch; this one runs straight off a window listener, so it would escape.
    if (!this.dataset.sectionId) return;

    // `cache: false` on both paths. A bfcache restore never fires `load`, so the renderer's cache
    // still holds the pre-navigation copy. A disk-cache Back does fire `load` and seeds the cache
    // from the stale document it just rebuilt. Either way the cached copy is the same stale HTML
    // the DOM already shows.
    sectionRenderer
      .renderSection(this.sectionId, {
        cache: false,
        mode: this.isDrawer ? 'hydration' : 'full',
        // Empty → non-empty adds the cart summary markup, which carries its own stylesheet.
        injectStylesheet: this.isDrawer && this.querySelector('[data-cart-drawer-empty]') !== null,
      })
      .then(() => {
        // Morph swaps the quantity selectors in place, so they never reconnect and their
        // min/max button states stay bound to the pre-restore quantities. A line restored to its
        // minimum would otherwise keep minus enabled: a wrong affordance and a wasted cart mutation.
        this.#updateCartQuantitySelectorButtonStates();
        // No drawer-open event fires on a restore, so the sticky summary measurement has to
        // be driven from here. `cart-drawer-component` listens for this.
        this.dispatchEvent(new CartSectionRestoredEvent());
      })
      .catch((error) => {
        if (error?.name !== 'AbortError') console.warn('[cart-items] bfcache restore render failed:', error);
      });
  };

  /**
   * Handles QuantitySelectorUpdateEvent change event.
   * @param {QuantitySelectorUpdateEvent} event - The event.
   */
  #handleRemoveClick = (event) => {
    if (!(event.target instanceof Element)) return;
    const button = event.target.closest('.cart-items__remove');
    if (!button || !this.contains(button) || button.hidden || button.disabled) return;
    const row = button.closest('.cart-items__table-row');
    const lineKey = button.dataset.lineKey || row?.dataset.key || '';
    if (!lineKey) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    this.removeLineByKey(lineKey);
  };

  #onQuantityChange(event) {
    if (!(event.target instanceof Node) || !this.contains(event.target)) return;

    const { quantity, cartLine: line } = event.detail;
    const rowFromTarget = event.target instanceof Element ? event.target.closest('tr[data-key]') : null;
    const row = rowFromTarget || (line ? this.#getCartRow(line) : undefined);
    const lineKey = row?.dataset.key || '';
    if (!lineKey) return;

    if (quantity === 0) {
      return this.removeLineByKey(lineKey);
    }

    this.updateQuantity({
      line: Number(row.dataset.lineIndex) || line,
      lineKey,
      quantity,
      action: 'change',
    });

  }

  /**
   * Handles the line item removal.
   * @param {number} line - The line item index.
   */
  async onLineItemRemove(line) {
    const row = this.#getCartRow(line);
    const lineKey = row?.dataset.key || '';
    if (!lineKey) return;
    return this.removeLineByKey(lineKey);
  }

  /**
   * Removes one Shopify line by its stable key, after any quantity save already in flight.
   * @param {string} lineKey
   */
  removeLineByKey(lineKey) {
    if (!lineKey) return;
    const row = this.refs.cartItemRows?.find((itemRow) => itemRow.dataset.key === lineKey);
    return this.updateQuantity({
      line: Number(row?.dataset.lineIndex) || 0,
      lineKey,
      quantity: 0,
      action: 'change',
    });
  }

  /**
   * Updates the quantity.
   * @param {Object} config - The config.
   * @param {number} config.line - The line.
   * @param {number} config.quantity - The quantity.
   * @param {string} config.action - The action.
   */
  updateQuantity(config) {
    if (this.classList.contains('cart-items-disabled')) return;
    this.#disableCartItems();
    const rowData = this.#getCartRow(config.line)?.dataset;
    const lineSnapshot = rowData && { ...rowData };
    let finish = (_value) => {};
    /** @type {Promise<boolean>} */
    const gate = new Promise((resolve) => {
      finish = resolve;
    });
    CartItemsComponent.#pendingQuantityUpdates.add(gate);

    return enqueueCartMutation(async () => {
      let rejected = false;
      try {
        this._lastQuantityRejected = false;
        await this.#applyQuantityUpdate(config, lineSnapshot);
        rejected = this._lastQuantityRejected === true;
      } catch (error) {
        console.error('[cart-items] queued update failed:', error);
        rejected = true;
      } finally {
        CartItemsComponent.#pendingQuantityUpdates.delete(gate);
        finish(rejected);
      }
      return rejected;
    });
  }

  /**
   * @param {Object} config
   * @param {number} config.line
   * @param {number} config.quantity
   * @param {string} config.action
   * @param {string} [config.lineKey]
   * @returns {Promise<void>}
   */
  async #changeLine(snapshot, lineId, quantity, sectionFields) {
    const change = (id) => requestCart('cart/change.js', { id, quantity, ...sectionFields });
    try {
      return await change(lineId);
    } catch (error) {
      if (!snapshot || ![400, 404].includes(error.status) || !/valid id|line.*(not found|does not exist)/i.test(error.message)) {
        throw error;
      }

      // Automatic discounts can replace a Shopify line key between renders.
      const latest = await requestCart('cart.js');
      const fingerprint = (properties) => JSON.stringify(
        (Array.isArray(properties) ? [...properties] : Object.entries(properties || {})).sort()
      );
      const originalProperties = fingerprint(JSON.parse(snapshot.cartProperties || 'null'));
      const matches = latest.items.filter((item) =>
        String(item.variant_id) === snapshot.cartVariant &&
        String(item.selling_plan_allocation?.selling_plan?.id ?? '') === snapshot.cartPlan &&
        fingerprint(item.properties) === originalProperties
      );
      const exactMatches = matches.filter((item) =>
        item.quantity === Number(snapshot.cartQuantity) &&
        item.final_line_price === Number(snapshot.cartLineTotal)
      );
      const replacement = matches.length === 1 ? matches[0] : exactMatches.length === 1 ? exactMatches[0] : null;
      if (!replacement || replacement.key === lineId) throw error;
      return change(replacement.key);
    }
  }

  async #applyQuantityUpdate(config, lineSnapshot) {
    const cartPerformaceUpdateMarker = cartPerformance.createStartingMarker(`${config.action}:user-action`);
    const deferredUpdatePromise = CartLinesUpdateEvent.createPromise();
    let rejected = false;
    let line;
    try {
      line = config.line;
      const { quantity } = config;
      const row = this.#getCartRow(line);
      const lineId = config.lineKey || row?.dataset.key;
      if (!lineId) throw new Error('That cart item is no longer available.');

      const sections = [...new Set(Array.from(document.querySelectorAll('cart-items-component[data-section-id]'),
        (component) => component.dataset.sectionId))].filter(Boolean).slice(0, 5);
      sections.forEach((sectionId) => sectionRenderer.abortRender(sectionId));
      const sectionFields = { sections, sections_url: location.pathname };

      this.refs.cartTotal?.shimmer();
      this.dispatchEvent(new CartLinesUpdateEvent({
        action: quantity > 0 ? 'update' : 'remove',
        context: 'cart',
        lines: [{ id: lineId, quantity }],
        promise: deferredUpdatePromise.promise,
      }));

      let cart = await this.#changeLine(lineSnapshot, lineId, quantity, sectionFields);
      if (!Array.isArray(cart.items)) throw new Error('Shopify returned an invalid cart.');
      const ratFeeUpdates = getOrphanedRatFeeUpdates(cart);
      if (ratFeeUpdates) {
        cart = await requestCart('cart/update.js', { updates: ratFeeUpdates, ...sectionFields });
      }
      const protectionUpdates = getOrphanedProtectionUpdates(cart);
      if (protectionUpdates) {
        cart = await requestCart('cart/update.js', { updates: protectionUpdates, ...sectionFields });
      }

      resetShimmer(this);
      this.#updateQuantitySelectors(cart);
      await this.#renderCartUpdate(cart.sections?.[this.sectionId], cart);
      deferredUpdatePromise.resolve({
        cart: CartLinesUpdateEvent.createCartFromAjaxResponse(cart),
        detail: {
          items: cart.items,
          itemCount: cart.item_count,
          absoluteItemCount: cart.item_count,
          cartTotal: cart.total_price,
          sections: cart.sections,
          source: 'cart-items-component',
          didError: false,
        },
      });
    } catch (error) {
      rejected = true;
      resetShimmer(this);
      await this.#refreshCartSection();
      const message = error?.message || 'Failed to update cart';
      deferredUpdatePromise.reject(error);
      if (line && this.#getCartRow(line)) this.#handleCartError(line, { errors: message });
      this.dispatchEvent(new CartErrorEvent({ error: message, code: 'SERVICE_UNAVAILABLE' }));
    } finally {
      this.#enableCartItems();
      cartPerformance.measureFromMarker(cartPerformaceUpdateMarker);
      this._lastQuantityRejected = rejected;
    }
  }

  /**
   * Wait for any pending quantity saves before submitting checkout.
   * @param {SubmitEvent} event - The submit event on the cart form.
   */
  holdCheckoutForQuantitySave = async (event) => {
    const { submitter } = event;
    if (!(event.target instanceof HTMLFormElement) || !(submitter instanceof HTMLElement)) return;
    if (event.defaultPrevented) return;
    // The wait in progress resumes the post. Cancel this submit, so that only one post goes out.
    if (CartItemsComponent.#checkoutHolds) {
      event.preventDefault();
      return;
    }

    let edited = 0;
    for (const input of event.target.querySelectorAll('input[name="updates[]"]')) {
      if (input instanceof HTMLInputElement && input.value !== input.defaultValue) edited++;
    }
    if (edited > 1) return;

    // A keyboard submit leaves the focus in an edited field. The blur queues its save.
    const active = document.activeElement;
    const blurred =
      active instanceof HTMLInputElement && event.target.contains(active) && active.value !== active.defaultValue
        ? active
        : null;
    blurred?.blur();

    let pending = CartItemsComponent.pendingQuantityUpdates;
    if (!pending.length) return;
    event.preventDefault();

    let rejected = false;
    CartItemsComponent.#checkoutHolds++;
    try {
      while (pending.length) {
        rejected = (await Promise.all(pending)).some(Boolean) || rejected;
        pending = CartItemsComponent.pendingQuantityUpdates;
      }
    } finally {
      CartItemsComponent.#checkoutHolds--;
    }
    if (rejected) {
      // The blur moved the focus to the page. Put it back in the field, unless the buyer moved it during the wait.
      if (document.activeElement === document.body) blurred?.focus();
      return;
    }

    // The save re-rendered the section, so the submitter can be a detached element.
    const button = submitter.isConnected ? submitter : document.getElementById(submitter.id);
    button?.click();
  };

  /**
   * Handles the cart error.
   * @param {number} line - The line.
   * @param {Object} parsedResponseText - The parsed response text.
   * @param {string} parsedResponseText.errors - The errors.
   */
  #handleCartError = (line, parsedResponseText) => {
    const quantitySelector = this.#getCartRow(line)?.querySelector('[ref="quantitySelectors[]"]');
    const quantityInput = quantitySelector?.querySelector('input');

    if (quantityInput) quantityInput.value = quantityInput.defaultValue;

    const cartItemError = this.refs[`cartItemError-${line}`];
    const cartItemErrorContainer = this.refs[`cartItemErrorContainer-${line}`];

    if (cartItemError instanceof HTMLElement) cartItemError.textContent = parsedResponseText.errors;
    if (cartItemErrorContainer instanceof HTMLElement) cartItemErrorContainer.classList.remove('hidden');

    this.dispatchEvent(
      new CartErrorEvent({
        error: parsedResponseText.errors || 'Cart update failed',
        code: 'INVALID',
      })
    );
  };

  /**
   * Handles the cart update.
   *
   * @param {CartLinesUpdateEvent} event
   */
  #handleCartUpdate = (event) => {
    if (event.target === this) return;

    const render = event.promise?.then(({ detail }) => this.#renderCartUpdate(detail?.sections?.[this.sectionId], {
      items: detail?.items,
      item_count: detail?.absoluteItemCount,
      total_price: detail?.cartTotal,
    }));
    if (this.isDrawer && render) trackDrawerRender(event, render);
    render?.catch((error) => {
      if (error?.name !== 'AbortError') console.warn('[cart-items] Cart render failed:', error);
    });
  };

  async #renderCartUpdate(html, cart) {
    const options = {
      mode: this.isDrawer ? 'hydration' : 'full',
      injectStylesheet: this.isDrawer && Boolean(this.querySelector('[data-cart-drawer-empty]')),
    };
    sectionRenderer.abortRender(this.sectionId);
    if (html && this.isDrawer && Array.isArray(cart?.items)) {
      const fragment = new DOMParser().parseFromString(html, 'text/html');
      const snapshot = fragment.querySelector('[data-hydration-key="cart-drawer-inner"]')?.dataset;
      const currentKeys = cart.items.map((item) => item.key).sort().join(' ');
      const renderedKeys = snapshot?.cartKeys?.split(' ').sort().join(' ');
      if (!snapshot || renderedKeys !== currentKeys ||
          (Number.isInteger(cart.item_count) && Number(snapshot.cartCount) !== cart.item_count) ||
          (Number.isInteger(cart.total_price) && Number(snapshot.cartTotal) !== cart.total_price)) {
        html = undefined;
      }
    }
    if (!html) {
      await this.#refreshCartSection(options);
      return;
    }
    await morphSection(this.sectionId, html, options);
    this.#updateCartQuantitySelectorButtonStates();
  }

  /**
   * Disables the cart items.
   */
  #disableCartItems() {
    this.classList.add('cart-items-disabled');
    this.setAttribute('aria-busy', 'true');
  }

  /**
   * Enables the cart items.
   */
  #enableCartItems() {
    this.classList.remove('cart-items-disabled');
    this.removeAttribute('aria-busy');
  }

  /**
   * Updates quantity selectors for all matching variants in the cart.
   * @param {Object} updatedCart - The updated cart object.
   * @param {Array<{variant_id: number, quantity: number}>} [updatedCart.items] - The cart items.
   */
  #updateQuantitySelectors(updatedCart) {
    if (!updatedCart.items) return;

    // Discounts such as Buy X Get Y can split one variant across several cart lines.
    /** @type {Map<string, number>} */
    const quantitiesByVariant = new Map();
    for (const item of updatedCart.items) {
      const variantId = item.variant_id.toString();
      quantitiesByVariant.set(variantId, (quantitiesByVariant.get(variantId) ?? 0) + item.quantity);
    }

    for (const [variantId, quantity] of quantitiesByVariant) {
      const selectors = document.querySelectorAll(`quantity-selector-component[data-variant-id="${variantId}"]`);

      for (const selector of selectors) {
        const input = selector.querySelector('input[data-cart-quantity]');
        if (!input) continue;

        input.setAttribute('data-cart-quantity', quantity.toString());

        // Update the quantity selector's internal state
        if ('updateCartQuantity' in selector && typeof selector.updateCartQuantity === 'function') {
          selector.updateCartQuantity();
        }
      }
    }
  }

  /**
   * Updates button states for all cart quantity selector components.
   */
  #updateCartQuantitySelectorButtonStates() {
    for (const selector of document.querySelectorAll('cart-quantity-selector-component')) {
      /** @type {any} */ (selector).updateButtonStates?.();
    }
  }

  async fetchCartData() {
    if (this.#pendingCartFetch) return this.#pendingCartFetch;

    this.#pendingCartFetch = (async () => {
      const response = await fetch(`${Theme.routes.cart_url}.json`, {
        headers: { Accept: 'application/json' },
        credentials: 'same-origin',
        cache: 'no-store',
      });
      if (!response.ok) throw new Error(`Failed to fetch cart: ${response.status} ${response.statusText}`);
      const data = await response.json();
      return data;
    })().finally(() => {
      this.#pendingCartFetch = null;
    });

    return this.#pendingCartFetch;
  }

  /**
   * Gets the section id.
   * @returns {string} The section id.
   */
  get sectionId() {
    const { sectionId } = this.dataset;

    if (!sectionId) throw new Error('Section id missing');

    return sectionId;
  }

  /**
   * @returns {boolean} Whether the component is a drawer.
   */
  get isDrawer() {
    return this.dataset.drawer !== undefined;
  }

  /**
   * `getEntriesByType` is typed as the `PerformanceEntry` base, which has no `type`, and the DOM
   * lib has no per-string overload for `'navigation'`. `entryType` is the spec's discriminant and
   * lives on the base, so this narrows at runtime instead of asserting the way a cast would.
   *
   * @param {PerformanceEntry | undefined} entry
   * @returns {entry is PerformanceNavigationTiming}
   */
  static #isNavigationTiming(entry) {
    return entry?.entryType === 'navigation';
  }
}

if (!customElements.get('cart-items-component')) {
  customElements.define('cart-items-component', CartItemsComponent);
}
