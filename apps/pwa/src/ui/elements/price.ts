import { formatMoney, splitMoney } from '../format';

/**
 * `<at-price centavos="8650" size="lg">` — renders `$86.50` with tabular figures.
 * The large size sets the cents like a Mexican shelf tag: raised, underlined and clearly apart
 * from the separator. Screen readers get the full amount once; the visual parts are hidden.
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
    const { whole, separator, fraction } = splitMoney(this.centavos);
    const visual = document.createElement('span');
    visual.setAttribute('aria-hidden', 'true');
    visual.className = 'at-price__visual';
    const wholeEl = document.createElement('span');
    wholeEl.className = 'at-price__whole';
    wholeEl.textContent = whole;
    const centsEl = document.createElement('span');
    centsEl.className = 'at-price__cents';
    const separatorEl = document.createElement('span');
    separatorEl.className = 'at-price__separator';
    separatorEl.textContent = separator;
    const fractionEl = document.createElement('span');
    fractionEl.className = 'at-price__fraction';
    fractionEl.textContent = fraction;
    centsEl.append(separatorEl, fractionEl);
    visual.append(wholeEl, centsEl);

    const spoken = document.createElement('span');
    spoken.className = 'at-visually-hidden';
    spoken.textContent = formatMoney(this.centavos);

    this.replaceChildren(visual, spoken);
  }
}
