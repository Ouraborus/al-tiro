/**
 * `<at-quantity-stepper value="2" min="0" max="10" label="Cantidad de leche"
 *    decrement-label="Quitar uno" increment-label="Agregar uno">`
 *
 * Emits `change` with `detail.value`. Copy comes from attributes (UI never owns strings).
 * The value is shown in an <output>, which assistive technology announces politely.
 */
export class AtQuantityStepper extends HTMLElement {
  static readonly observedAttributes = ['value', 'min', 'max', 'label', 'decrement-label', 'increment-label'];

  private readonly decrement = this.button('minus', -1);
  private readonly increment = this.button('plus', 1);
  private readonly output = document.createElement('output');

  connectedCallback(): void {
    if (!this.contains(this.output)) {
      const group = document.createElement('div');
      group.className = 'at-stepper';
      group.setAttribute('role', 'group');
      group.append(this.decrement, this.output, this.increment);
      this.replaceChildren(group);
    }
    this.sync();
  }

  attributeChangedCallback(): void {
    this.sync();
  }

  get value(): number {
    return this.clamp(Number(this.getAttribute('value') ?? 0));
  }

  set value(next: number) {
    this.setAttribute('value', String(this.clamp(next)));
  }

  private get min(): number {
    return Number(this.getAttribute('min') ?? 0);
  }

  private get max(): number {
    return Number(this.getAttribute('max') ?? 99);
  }

  private clamp(n: number): number {
    if (!Number.isFinite(n)) return this.min;
    return Math.min(this.max, Math.max(this.min, Math.trunc(n)));
  }

  private button(icon: string, step: number): HTMLButtonElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'at-icon-button';
    const glyph = document.createElement('span');
    glyph.className = 'at-icon';
    glyph.style.setProperty('--icon', `var(--icon-${icon})`);
    glyph.setAttribute('aria-hidden', 'true');
    button.append(glyph);
    button.addEventListener('click', () => {
      const before = this.value;
      this.value = before + step;
      if (this.value !== before) {
        this.dispatchEvent(new CustomEvent('change', { bubbles: true, detail: { value: this.value } }));
      }
    });
    return button;
  }

  private sync(): void {
    const value = this.value;
    this.output.value = String(value);
    this.output.textContent = String(value);
    this.decrement.disabled = value <= this.min;
    this.increment.disabled = value >= this.max;
    this.decrement.setAttribute('aria-label', this.getAttribute('decrement-label') ?? '−');
    this.increment.setAttribute('aria-label', this.getAttribute('increment-label') ?? '+');
    this.querySelector('[role="group"]')?.setAttribute('aria-label', this.getAttribute('label') ?? '');
  }
}
