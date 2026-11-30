import { formatMoney, splitMoney } from '../format';

/**
 * `<at-price centavos="8650" size="lg">` — renders `$86.50` with tabular figures.
 * Screen readers get the full amount once; the split visual parts are hidden from them.
 */
export class AtPrice extends HTMLElement {
  static readonly observedAttributes = ['centavos'];

  connectedCallback(): void {
    this.render();
  }

  attributeChangedCallback(): void {
    this.render();
  }

  get centavos(): number {
    const value = Number(this.getAttribute('centavos'));
    return Number.isInteger(value) && value >= 0 ? value : 0;
  }

  set centavos(value: number) {
    this.setAttribute('centavos', String(value));
  }

  private render(): void {
    const { whole, cents } = splitMoney(this.centavos);
    const visual = document.createElement('span');
    visual.setAttribute('aria-hidden', 'true');
    visual.className = 'at-price__visual';
    const wholeEl = document.createElement('span');
    wholeEl.className = 'at-price__whole';
    wholeEl.textContent = whole;
    const centsEl = document.createElement('span');
    centsEl.className = 'at-price__cents';
    centsEl.textContent = cents;
    visual.append(wholeEl, centsEl);

    const spoken = document.createElement('span');
    spoken.className = 'at-visually-hidden';
    spoken.textContent = formatMoney(this.centavos);

    this.replaceChildren(visual, spoken);
  }
}
