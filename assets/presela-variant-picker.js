document.addEventListener('DOMContentLoaded', () => {
  const picker = document.querySelector('[data-variant-picker]');
  if (!picker) return;
  const variantsJson = document.querySelector('[data-product-variants]');
  const variants = variantsJson ? JSON.parse(variantsJson.textContent) : [];
  const colors = [...new Set(variants.map(v => v.option1).filter(Boolean))];
  const colorModal = document.querySelector('[data-color-modal]');
  const sizeModal = document.querySelector('[data-size-modal]');
  const colorList = document.querySelector('[data-color-list]');
  const colorLabel = document.querySelector('[data-color-label]');
  const sizeLabel = document.querySelector('[data-size-label]');
  const colorThumb = document.querySelector('[data-color-thumb]');
  let selectedColor = colors[0] || '';
  let selectedSize = 'S';

  colors.forEach(color => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.innerHTML = `<span style="width:36px;height:36px;border-radius:6px;background:#f3f4f6;border:1px solid #e5e7eb"></span><span>${color}</span>`;
    btn.addEventListener('click', () => {
      selectedColor = color;
      colorLabel.textContent = color;
      colorModal.hidden = true;
      updateForm();
    });
    colorList.appendChild(btn);
  });

  document.querySelector('[data-open-color]')?.addEventListener('click', () => { colorModal.hidden = false; });
  document.querySelector('[data-open-size]')?.addEventListener('click', () => { sizeModal.hidden = false; });
  document.querySelectorAll('[data-close]').forEach(el => el.addEventListener('click', () => {
    colorModal.hidden = true;
    sizeModal.hidden = true;
  }));
  document.querySelectorAll('[data-size]').forEach(btn => btn.addEventListener('click', () => {
    selectedSize = btn.dataset.size;
    sizeLabel.textContent = selectedSize;
    sizeModal.hidden = true;
    updateForm();
  }));

  function updateForm() {
    const match = variants.find(v => v.option1 === selectedColor && v.option2 === selectedSize);
    if (match) {
      const input = document.querySelector('form[action*="/cart/add"] input[name="id"]');
      if (input) input.value = match.id;
    }
  }
  if (selectedColor) colorLabel.textContent = selectedColor;
  sizeLabel.textContent = selectedSize;
});
