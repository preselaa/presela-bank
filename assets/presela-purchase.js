import { ThemeEvents } from '@theme/events';
import { CartLinesUpdateEvent, StandardEvents } from '@shopify/events';

class PreselaPurchase extends HTMLElement {
  connectedCallback() {
    this.abort?.abort();
    this.abort = new AbortController();
    const { signal } = this.abort;
    const form = this.closest('form');
    if (!form) return;
    this.addEventListener('click', event => {
      const card = event.target.closest('[data-ps-qty]');
      if (!card || card.disabled) return;
      const selector = form.querySelector('quantity-selector-component');
      const input = form.querySelector('input[name="quantity"]');
      if (!input || !selector?.setValue) return;
      this.bundleInitialized = true;
      const qty = Number(card.dataset.psQty);
      selector.setValue(String(qty));
      selector.onQuantityChange?.();
      selector.updateButtonStates?.();
      this.refresh();
    }, { signal });
    form.addEventListener('change', () => this.refresh(), { signal });
    form.addEventListener(ThemeEvents.quantitySelectorUpdate, () => this.refresh(), { signal });
    customElements.whenDefined('quantity-selector-component').then(() => {
      if (!this.isConnected) return;
      this.refresh();
      const selector = form.querySelector('quantity-selector-component');
      const input = form.querySelector('input[name="quantity"]');
      const featured = this.querySelector('[data-ps-default]') || this.querySelectorAll('[data-ps-qty]')[1];
      if (!this.bundleInitialized && selector?.setValue && input && !input.disabled && featured && !featured.disabled) {
        this.bundleInitialized = true;
        selector.setValue(featured.dataset.psQty);
        selector.onQuantityChange?.();
        selector.updateButtonStates?.();
        this.refresh();
      }
      this.bundleInitialized = true;
    });
  }
  disconnectedCallback() { this.abort?.abort(); }
  refresh() {
    const form = this.closest('form');
    const selector = form?.querySelector('quantity-selector-component');
    const input = form?.querySelector('input[name="quantity"]');
    if (!input) return;
    const min = Number(input.min || 1);
    const step = Number(input.step || 1);
    const max = selector?.getEffectiveMax?.() ?? (input.max ? Number(input.max) : Infinity);
    const plan = this.querySelector('[data-ps-plan]');
    const planId = plan && !plan.disabled ? plan.value : '';
    for (const card of this.querySelectorAll('[data-ps-qty]')) {
      for (const item of card.querySelectorAll('[data-ps-price-plan]')) {
        item.hidden = item.dataset.psPricePlan !== planId;
      }
      const prices = card.querySelector('.ps-bundle-prices');
      if (prices) prices.hidden = !Array.from(prices.querySelectorAll('[data-ps-price-plan]')).some(item => !item.hidden);
      const qty = Number(card.dataset.psQty);
      card.disabled = qty < min || qty > max || (qty - min) % step !== 0;
      card.setAttribute('aria-pressed', String(!card.disabled && qty === Number(input.value)));
    }
    this.updateSelectedPrice();
  }

  updateSelectedPrice() {
    const selected = this.querySelector('[data-ps-qty][aria-pressed="true"]');
    const preview = selected?.querySelector('[data-ps-price-preview]')?.content.querySelector('[ref="priceContainer"]');
    if (!preview) return;

    const section = this.closest('.shopify-section');
    const main = section?.querySelector('.presela-main-product-price [ref="priceContainer"]');
    if (main && main.innerHTML !== preview.innerHTML) {
      main.replaceChildren(...preview.cloneNode(true).childNodes);
    }

    const sticky = section?.querySelector('[data-testid="sticky-price-display"]');
    if (!sticky) return;

    for (const selector of ['.price bdi', '.compare-at-price bdi']) {
      const source = preview.querySelector(selector);
      const target = sticky.querySelector(selector);
      if (source && target && source.textContent !== target.textContent) {
        target.textContent = source.textContent;
      }
    }
  }

  updateVariant(incoming) {
    const current = this.querySelector('[data-ps-plan]');
    const next = incoming?.querySelector('[data-ps-plan]');
    if (current && next) {
      const previous = current.value;
      const hadPlan = previous !== '' && previous !== '__choose__';
      current.replaceChildren(...Array.from(next.options, option => option.cloneNode(true)));
      current.disabled = next.disabled;
      this.querySelector('[data-ps-plan-fieldset]').hidden = next.disabled;
      current.setCustomValidity('');
      if (Array.from(current.options).some(option => option.value === previous)) {
        current.value = previous;
      } else if (hadPlan && !current.disabled) {
        const choose = new Option('Choose your purchase option', '__choose__', true, true);
        choose.disabled = true;
        current.prepend(choose);
        current.setCustomValidity('Choose a purchase option for this variant.');
        current.addEventListener('change', () => current.setCustomValidity(''), { once: true });
      }
    }
    for (const card of this.querySelectorAll('[data-ps-qty]')) {
      const nextCard = Array.from(incoming?.querySelectorAll('[data-ps-qty]') ?? []).find(item => item.dataset.psQty === card.dataset.psQty);
      if (!nextCard) continue;
      for (const part of ['.ps-bundle-copy', '.ps-bundle-prices', '[data-ps-price-preview]']) {
        const currentPart = card.querySelector(part);
        const nextPart = nextCard.querySelector(part);
        if (currentPart && nextPart) currentPart.replaceWith(nextPart.cloneNode(true));
        else if (currentPart) currentPart.remove();
        else if (nextPart) card.append(nextPart.cloneNode(true));
      }
    }
    requestAnimationFrame(() => this.refresh());
  }
}
if (!customElements.get('presela-purchase')) customElements.define('presela-purchase', PreselaPurchase);

class PreselaJacketBundle extends HTMLElement {
  connectedCallback() {
    this.abort?.abort();
    this.abort = new AbortController();
    this.variants = JSON.parse(this.querySelector('[data-jacket-variants]').textContent);
    this.addEventListener('change', () => this.refresh(), {signal:this.abort.signal});
    this.refresh();
  }
  disconnectedCallback(){this.abort?.abort();}
  selectedOffer(){return this.querySelector('input[type=radio]:checked')?.closest('[data-offer]');}
  refresh(){
    const active = this.selectedOffer();
    for(const offer of this.querySelectorAll('[data-offer]')){
      offer.toggleAttribute('data-selected',offer===active);
      offer.querySelector('.ps-jacket-picks').hidden = offer!==active;
      for(const row of offer.querySelectorAll('[data-jacket-pick]')){
        const color=row.querySelector('[data-jacket-color]').value;
        const size=row.querySelector('[data-jacket-size]').value;
        const variant=this.variants.find(v=>v.color===color&&v.size===size);
        const img=row.querySelector('img');
        if(img){img.hidden=!variant?.image;if(variant?.image){img.removeAttribute('srcset');img.src=variant.image;}}
      }
    }
    this.querySelector('[data-jacket-error]').hidden=true;
  }
  getItems(){
    const active=this.selectedOffer();
    if(!active)return null;
    const map=new Map();
    for(const row of active.querySelectorAll('[data-jacket-pick]')){
      const color=row.querySelector('[data-jacket-color]').value;
      const size=row.querySelector('[data-jacket-size]').value;
      const variant=this.variants.find(v=>v.color===color&&v.size===size&&v.available);
      if(!variant){this.querySelector('[data-jacket-error]').hidden=false;return null;}
      map.set(variant.id,(map.get(variant.id)||0)+1);
    }
    return Array.from(map,([id,quantity])=>({id,quantity}));
  }
}
if(!customElements.get('presela-jacket-bundle'))customElements.define('presela-jacket-bundle',PreselaJacketBundle);

class PreselaArchiveBundle extends HTMLElement {
  connectedCallback(){
    this.abort?.abort(); this.abort=new AbortController();
    this.variants=JSON.parse(this.querySelector('[data-archive-variants]').textContent);
    this.addEventListener('change',e=>{if(e.target.name==='presela_archive_offer')this.refresh();},{signal:this.abort.signal});
    this.addEventListener('click',e=>{
      const b=e.target.closest('button[data-archive-color],button[data-archive-size]');if(!b||!this.contains(b))return;
      const row=b.closest('[data-archive-item]');
      if(b.dataset.archiveColor){row.dataset.color=b.dataset.archiveColor;const gallery=document.querySelector('media-gallery');const thumb=Array.from(gallery?.querySelectorAll('.slideshow-controls__thumbnail')||[]).find(t=>t.dataset.archiveMedia===b.dataset.mediaId);thumb?.click();}
      if(b.dataset.archiveSize)row.dataset.size=b.dataset.archiveSize;
      this.refresh();
    },{signal:this.abort.signal});
    this.refresh();
  }
  disconnectedCallback(){this.abort?.abort();}
  selectedOffer(){return this.querySelector('input[name="presela_archive_offer"]:checked')?.closest('[data-offer]');}
  refresh(){
    const active=this.selectedOffer();
    for(const offer of this.querySelectorAll('[data-offer]')){
      offer.toggleAttribute('data-selected',offer===active);offer.querySelector('.ps-archive-picks').hidden=offer!==active;
      for(const row of offer.querySelectorAll('[data-archive-item]')){
        row.querySelector('[data-archive-color-label]').textContent=row.dataset.color;
        for(const b of row.querySelectorAll('[data-archive-color]'))b.setAttribute('aria-pressed',String(b.dataset.archiveColor===row.dataset.color));
        for(const b of row.querySelectorAll('[data-archive-size]'))b.setAttribute('aria-pressed',String(b.dataset.archiveSize===row.dataset.size));
      }
    }
    this.querySelector('[data-archive-error]').hidden=true;
  }
  getItems(){
    const active=this.selectedOffer();if(!active)return null;
    const map=new Map();
    for(const row of active.querySelectorAll('[data-archive-item]')){
      const v=this.variants.find(v=>v.color===row.dataset.color&&v.size===row.dataset.size&&v.available);
      if(!v){this.querySelector('[data-archive-error]').hidden=false;return null;}
      map.set(v.id,(map.get(v.id)||0)+1);
    }
    return Array.from(map,([id,quantity])=>({id,quantity}));
  }
}
if(!customElements.get('presela-archive-bundle'))customElements.define('presela-archive-bundle',PreselaArchiveBundle);

class PreselaMonkeyBundle extends HTMLElement {
  connectedCallback(){
    this.abort?.abort();this.abort=new AbortController();
    this.variants=JSON.parse(this.querySelector('[data-monkey-variants]').textContent);
    this.images=JSON.parse(this.querySelector('[data-monkey-images]').textContent);
    this.addEventListener('change',()=>this.refresh(),{signal:this.abort.signal});
    this.refresh();
  }
  disconnectedCallback(){this.abort?.abort();}
  getSelected(){return this.querySelector('[name="presela_monkey_offer"]:checked')?.closest('[data-offer]');}
  getVariant(){const card=this.getSelected();if(!card)return null;const colors=Array.from(card.querySelectorAll('[data-monkey-color]'),s=>s.value);return this.variants.find(v=>v.option1==='Buy '+card.dataset.offer&&v.option2===colors[0]&&v.option3===(colors[1]||'None')&&v.available);}
  refresh(){
    const active=this.getSelected();if(!active)return;
    for(const card of this.querySelectorAll('[data-offer]')){
      card.toggleAttribute('data-selected',card===active);card.querySelector('.ps-monkey-picks').hidden=card!==active;
      for(const select of card.querySelectorAll('[data-monkey-color]')){const img=select.closest('label').querySelector('img');const url=this.images[select.value==='Pink'?1:2];if(img&&url){img.removeAttribute('srcset');img.removeAttribute('sizes');img.src=url;img.alt=select.value+' Smudge Monkey';}}
    }
    const addon=this.querySelector('[data-monkey-addon]');if(addon&&addon.parentNode!==active)active.append(addon);
    const v=this.getVariant();const form=this.closest('form');const input=form?.querySelector('input[name="id"]');if(input&&v)input.value=String(v.id);
    const section=this.closest('.shopify-section');if(v&&section){const preview=active.querySelector('[data-monkey-price-preview]')?.content.querySelector('[ref="priceContainer"]');const main=section.querySelector('.presela-main-product-price [ref="priceContainer"]');if(main&&preview)main.replaceChildren(...preview.cloneNode(true).childNodes);const sticky=section.querySelector('[data-testid="sticky-price-display"]');if(sticky&&preview){for(const selector of ['.price bdi','.compare-at-price bdi']){const source=preview.querySelector(selector),target=sticky.querySelector(selector);if(source&&target)target.textContent=source.textContent;}}}
    this.querySelector('[data-monkey-error]').hidden=Boolean(v);
  }
  getItems(){const v=this.getVariant();if(!v){this.querySelector('[data-monkey-error]').hidden=false;return null;}const items=[{id:v.id,quantity:1}];const addon=this.querySelector('[data-banana-id]');if(addon?.checked)items.push({id:Number(addon.dataset.bananaId),quantity:1});return items;}
}
if(!customElements.get('presela-monkey-bundle'))customElements.define('presela-monkey-bundle',PreselaMonkeyBundle);


class PreselaCupBundle extends HTMLElement {
  connectedCallback() {
    this.abort?.abort();
    this.abort = new AbortController();
    this.updateVariant(this);
    const dialog = this.querySelector('[data-cup-picker]');
    if (typeof dialog?.showModal === 'function') {
      this.toggleAttribute('data-cup-picker-ready', true);
      this.addEventListener('click', event => this.handlePickerClick(event, dialog), { signal: this.abort.signal });

      const observer = new IntersectionObserver(entries => {
        if (!entries.some(entry => entry.isIntersecting)) return;
        dialog.querySelectorAll('img').forEach(img => { img.loading = 'eager'; });
        observer.disconnect();
      });
      observer.observe(this);
      this.abort.signal.addEventListener('abort', () => observer.disconnect(), { once: true });
    }
    this.addEventListener('change', event => {
      this.refresh();
      if (!event.target.matches('[data-cup-design="1"]')) return;

      const picker = this.closest('.shopify-section')?.querySelector('variant-picker[data-product-handle="holiday-bearista-collection"][data-template-product-match="true"]');
      const option = Array.from(picker?.querySelectorAll('input[data-variant-id]') ?? [])
        .find(input => input.dataset.variantId === event.target.value);
      if (!option || option.checked || option.dataset.optionAvailable === 'false') return;

      option.checked = true;
      option.dispatchEvent(new Event('change', { bubbles: true }));
    }, { signal: this.abort.signal });
  }

  disconnectedCallback() {
    this.abort?.abort();
  }

  handlePickerClick(event, dialog) {
    const trigger = event.target.closest('[data-cup-picker-trigger]');
    if (trigger) {
      this.pickerSelect = trigger.parentElement.querySelector('[data-cup-design]');
      const count = trigger.closest('[data-cup-offer]').dataset.cupOffer;
      const slot = this.pickerSelect.dataset.cupDesign;
      dialog.querySelector('[data-cup-picker-title]').textContent = count === '1' ? 'Choose a design' : `Choose cup ${slot}`;

      for (const choice of dialog.querySelectorAll('[data-cup-picker-choice]')) {
        choice.setAttribute('aria-pressed', String(choice.dataset.cupPickerChoice === this.pickerSelect.value));
      }

      dialog.showModal();
      return;
    }

    if (event.target === dialog || event.target.closest('[data-cup-picker-close]')) {
      dialog.close();
      return;
    }

    const choice = event.target.closest('[data-cup-picker-choice]');
    if (!choice || choice.disabled || !this.pickerSelect) return;

    const value = choice.dataset.cupPickerChoice;
    dialog.close();
    if (value === this.pickerSelect.value) return;

    this.pickerSelect.value = value;
    this.pickerSelect.dispatchEvent(new Event('change', { bubbles: true }));
  }

  getOffer(card) {
    if (!card || !this.catalog) return null;

    const picks = Array.from(card.querySelectorAll('[data-cup-design]'), select => this.catalog.designs[select.value]);
    if (!picks.length || picks.some(pick => !pick)) return null;

    const count = card.dataset.cupOffer;
    const sameDesign = picks.every(pick => pick === picks[0]);
    if (sameDesign) return picks[0]?.[count];

    const title = picks.sort((a, b) => a.order - b.order).map(pick => pick.title).join(' + ');
    return this.catalog.mixed[count]?.[title];
  }

  refresh() {
    for (const select of this.querySelectorAll('[data-cup-design]')) {
      const value = select.parentElement.querySelector('[data-cup-picker-value]');
      if (value) value.textContent = select.selectedOptions[0]?.textContent ?? 'Choose a design';
    }

    for (const card of this.querySelectorAll('[data-cup-offer]')) {
      const firstDesign = card.querySelector('[data-cup-design="1"]');
      const image = card.querySelector('[data-cup-thumb]');
      const imageUrl = this.catalog?.designs[firstDesign.value]?.image;
      if (image && imageUrl && image.getAttribute('src') !== imageUrl) image.src = imageUrl;

      const offer = this.getOffer(card);
      if (offer) card.querySelector('[data-cup-price]').textContent = offer.price;
    }
    const activeCard = this.querySelector('[data-cup-offer] > input:checked')?.parentElement;
    this.querySelector('[data-cup-error]').hidden = !!this.getOffer(activeCard)?.available;
    this.updateDisplayedPrice(activeCard);
  }

  updateDisplayedPrice(card) {
    const preview = card?.querySelector('[data-cup-price-preview]')?.content.querySelector('[ref="priceContainer"]');
    if (!preview) return;

    const section = this.closest('.shopify-section');
    const main = section?.querySelector('.presela-main-product-price [ref="priceContainer"]');
    if (main && main.innerHTML !== preview.innerHTML) {
      main.replaceChildren(...preview.cloneNode(true).childNodes);
    }

    const sticky = section?.querySelector('[data-testid="sticky-price-display"] [ref="priceContainer"]');
    if (sticky) {
      const stickyPreview = preview.cloneNode(true);
      stickyPreview.querySelector('.presela-main-price-saving')?.remove();
      if (sticky.innerHTML !== stickyPreview.innerHTML) {
        sticky.replaceChildren(...stickyPreview.childNodes);
      }
    }
  }

  updateVariant(incoming) {
    const data = incoming?.querySelector('[data-cup-variants]');
    if (data) this.catalog = JSON.parse(data.textContent);

    if (incoming && incoming !== this) {
      for (const nextCard of incoming.querySelectorAll('[data-cup-offer]')) {
        const current = this.querySelector(`[data-cup-offer="${nextCard.dataset.cupOffer}"] [data-cup-price-preview]`);
        const next = nextCard.querySelector('[data-cup-price-preview]');
        if (current && next) current.replaceWith(next.cloneNode(true));
      }

      requestAnimationFrame(() => {
        if (this.isConnected) this.refresh();
      });
    }

    this.refresh();
  }

  getItems() {
    const card = this.querySelector('[data-cup-offer] > input:checked')?.parentElement;
    const offer = this.getOffer(card);
    return offer?.available ? [{ id: offer.id, quantity: 1 }] : null;
  }
}
if (!customElements.get('presela-cup-bundle')) customElements.define('presela-cup-bundle', PreselaCupBundle);

// Native fixed bundles carry their gift as a component; remove only separate gift lines.
// This is a storefront UX guard, not server-side checkout validation.
const psGiftId = 68715466096868;
let psGiftGuardRunning = false;
let psGiftGuardQueued = false;
const psCartRoot = () => window.Shopify?.routes?.root || '/';
const psIsStandaloneGift = item =>
  Number(item.variant_id || item.id) === psGiftId &&
  !item.parent_relationship && !item.parent_line_key && !item.line_item_group;
async function psGuardGiftCart() {
  if (psGiftGuardRunning) { psGiftGuardQueued = true; return; }
  psGiftGuardRunning = true;
  try {
    const root = psCartRoot();
    const response = await fetch(root+'cart.js',{cache:'no-store',headers:{Accept:'application/json'}});
    if (!response.ok) return;
    const cart = await response.json();
    const unwanted = cart.items?.filter(psIsStandaloneGift) || [];
    if (!unwanted.length) return;
    const sections = [...new Set([...document.querySelectorAll('cart-items-component[data-section-id]')].map(el=>el.dataset.sectionId))].slice(0,5);
    const changed = await fetch(root+'cart/update.js',{
      method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json'},
      body:JSON.stringify({updates:Object.fromEntries(unwanted.map(item=>[item.key,0])),sections:sections.join(','),sections_url:location.pathname})
    });
    if (!changed.ok) return;
    const result = await changed.json();
    if (result.status >= 400) return;
    const deferred = CartLinesUpdateEvent.createPromise();
    document.dispatchEvent(new CartLinesUpdateEvent({
      action:'remove',context:'cart',
      lines:unwanted.map(item=>({merchandiseId:String(psGiftId),quantity:0})),
      promise:deferred.promise
    }));
    deferred.resolve({cart:CartLinesUpdateEvent.createCartFromAjaxResponse(result),detail:{
      items:result.items,itemCount:result.item_count,sections:result.sections,source:'presela-cup-gift-guard',didError:false
    }});
  } catch (error) {
    console.warn('[presela-cup-gift-guard] Unable to refresh gift eligibility.',error);
  } finally {
    psGiftGuardRunning = false;
    if (psGiftGuardQueued) { psGiftGuardQueued = false; queueMicrotask(psGuardGiftCart); }
  }
}
document.addEventListener(StandardEvents.cartLinesUpdate,event=>{
  event.promise?.then(({detail})=>{
    if(detail?.source!=='presela-cup-gift-guard') psGuardGiftCart();
  }).catch(()=>{});
});
window.addEventListener('pageshow',psGuardGiftCart);
if (document.readyState === 'complete') psGuardGiftCart();

class PreselaNecklaceBundle extends HTMLElement {
  connectedCallback(){
    this.abort?.abort();this.abort=new AbortController();const signal=this.abort.signal;
    this.variants=JSON.parse(this.querySelector('[data-necklace-variants]')?.textContent||'[]');
    this.dialog=this.querySelector('[data-necklace-dialog]');
    this.addEventListener('click',e=>this.onClick(e),{signal});
    this.refresh();
  }
  disconnectedCallback(){this.abort?.abort()}
  activeOffer(){return this.querySelector('[data-necklace-offer]:has([data-necklace-qty][aria-pressed="true"])')}
  onClick(e){
    const qty=e.target.closest('[data-necklace-qty]');
    if(qty){this.querySelectorAll('[data-necklace-qty]').forEach(b=>b.setAttribute('aria-pressed',String(b===qty)));this.syncQuantity(Number(qty.dataset.necklaceQty));this.refresh();return}
    const trigger=e.target.closest('[data-necklace-picker-trigger]');
    if(trigger){this.activeTrigger=trigger;const input=trigger.parentElement.querySelector('[data-necklace-pick]');this.querySelectorAll('[data-necklace-choice]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.necklaceChoice===input.value)));this.dialog?.showModal();return}
    if(e.target===this.dialog||e.target.closest('[data-necklace-close]')){this.dialog?.close();return}
    const choice=e.target.closest('[data-necklace-choice]');
    if(!choice||choice.disabled||!this.activeTrigger)return;
    const row=this.activeTrigger.parentElement;row.querySelector('[data-necklace-pick]').value=choice.dataset.necklaceChoice;row.querySelector('[data-necklace-pick-value]').textContent=choice.dataset.necklaceTitle;
    if(this.activeTrigger.dataset.slot==='1')this.syncVariant(choice.dataset.necklaceChoice);
    this.dialog?.close();
  }
  getItems() {
    const offer = this.activeOffer();
    if (!offer) return null;

    const items = new Map();
    const error = this.querySelector('[data-necklace-error]');
    for (const pick of offer.querySelectorAll('[data-necklace-pick]')) {
      const variant = this.variants.find(({ id, available }) => String(id) === pick.value && available);
      if (!variant) {
        error.hidden = false;
        return null;
      }
      items.set(variant.id, (items.get(variant.id) || 0) + 1);
    }
    error.hidden = true;
    return Array.from(items, ([id, quantity]) => ({ id, quantity }));
  }

  syncQuantity(qty){const form=this.closest('form'),selector=form?.querySelector('quantity-selector-component'),input=form?.querySelector('input[name="quantity"]');if(selector?.setValue&&input){selector.setValue(String(qty));selector.onQuantityChange?.();selector.updateButtonStates?.()}else if(input){input.value=String(qty);input.dispatchEvent(new Event('change',{bubbles:true}))}}
  syncVariant(id){const picker=this.closest('.shopify-section')?.querySelector('variant-picker[data-product-handle="oval-pendant-necklace"][data-template-product-match="true"]');const input=[...(picker?.querySelectorAll('input[data-variant-id]')||[])].find(i=>i.dataset.variantId===id);if(input&&!input.checked){input.checked=true;input.dispatchEvent(new Event('change',{bubbles:true}))}}
  refresh(){const active=this.activeOffer();this.querySelectorAll('[data-necklace-offer]').forEach(o=>{const on=o===active;o.querySelector('.ps-necklace-picks').hidden=!on});}
}
if(!customElements.get('presela-necklace-bundle'))customElements.define('presela-necklace-bundle',PreselaNecklaceBundle);
