import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { defineElements } from '../index';

beforeAll(() => defineElements());
afterEach(() => {
  document.body.replaceChildren();
  vi.useRealTimers();
});

const mount = <T extends HTMLElement>(html: string): T => {
  document.body.innerHTML = html;
  return document.body.firstElementChild as T;
};

describe('<at-price>', () => {
  it('shows the split amount visually and the full amount to screen readers', () => {
    const price = mount('<at-price centavos="18640"></at-price>');
    expect(price.querySelector('[aria-hidden="true"]')?.textContent).toBe('$186.40');
    expect(price.querySelector('.at-visually-hidden')?.textContent).toBe('$186.40');
    expect(price.querySelector('.at-price__separator')?.textContent).toBe('.');
    expect(price.querySelector('.at-price__fraction')?.textContent).toBe('40');
  });

  it('updates when the amount changes and treats invalid values as zero', () => {
    const price = mount<HTMLElementTagNameMap['at-price']>('<at-price centavos="100"></at-price>');
    price.centavos = 2650;
    expect(price.querySelector('.at-visually-hidden')?.textContent).toBe('$26.50');
    price.setAttribute('centavos', 'abc');
    expect(price.querySelector('.at-visually-hidden')?.textContent).toBe('$0.00');
  });
});

describe('<at-quantity-stepper>', () => {
  const stepper = () =>
    mount<HTMLElementTagNameMap['at-quantity-stepper']>(
      '<at-quantity-stepper value="1" min="0" max="2" label="Cantidad" decrement-label="Quitar uno" increment-label="Agregar uno"></at-quantity-stepper>',
    );

  it('labels its controls with the copy it receives', () => {
    const el = stepper();
    const [minus, plus] = el.querySelectorAll('button');
    expect(minus?.getAttribute('aria-label')).toBe('Quitar uno');
    expect(plus?.getAttribute('aria-label')).toBe('Agregar uno');
    expect(el.querySelector('[role="group"]')?.getAttribute('aria-label')).toBe('Cantidad');
    expect(el.querySelector('output')?.textContent).toBe('1');
  });

  it('steps within bounds, emits change and disables the button at each limit', () => {
    const el = stepper();
    const changes: number[] = [];
    el.addEventListener('change', (e) => changes.push((e as CustomEvent<{ value: number }>).detail.value));
    const [minus, plus] = el.querySelectorAll('button');

    plus?.click();
    expect(el.value).toBe(2);
    expect(plus?.disabled).toBe(true);
    plus?.click(); // at max: no change event
    minus?.click();
    minus?.click();
    expect(minus?.disabled).toBe(true);
    expect(changes).toEqual([2, 1, 0]);
  });

  it('clamps values set from outside', () => {
    const el = stepper();
    el.value = 7;
    expect(el.value).toBe(2);
    el.value = -3;
    expect(el.value).toBe(0);
  });
});

describe('<at-toast-region>', () => {
  it('is a polite live region; danger toasts are alerts', () => {
    const region = mount<HTMLElementTagNameMap['at-toast-region']>('<at-toast-region></at-toast-region>');
    expect(region.getAttribute('aria-live')).toBe('polite');
    expect(region.show('Leche agregada', { tone: 'success' }).getAttribute('role')).toBeNull();
    expect(region.show('No pudimos leer el código', { tone: 'danger' }).getAttribute('role')).toBe('alert');
  });

  it('keeps at most two toasts and removes them after their duration', () => {
    vi.useFakeTimers();
    const region = mount<HTMLElementTagNameMap['at-toast-region']>('<at-toast-region></at-toast-region>');
    region.show('uno');
    region.show('dos');
    region.show('tres', { durationMs: 1000 });
    expect([...region.children].map((t) => t.textContent)).toEqual(['dos', 'tres']);
    vi.advanceTimersByTime(1500);
    expect([...region.children].map((t) => t.textContent)).toEqual(['dos']);
  });
});

describe('<at-bottom-sheet>', () => {
  it('enables light dismiss on its dialog, even when the dialog arrives after upgrade', () => {
    const sheet = mount<HTMLElementTagNameMap['at-bottom-sheet']>('<at-bottom-sheet></at-bottom-sheet>');
    const dialog = document.createElement('dialog');
    sheet.append(dialog);
    try {
      sheet.show();
    } catch {
      // DOM shims without showModal: preparation is what we assert here.
    }
    expect(dialog.getAttribute('closedby')).toBe('any');
  });

  it('explains a missing dialog', () => {
    const sheet = mount<HTMLElementTagNameMap['at-bottom-sheet']>('<at-bottom-sheet></at-bottom-sheet>');
    expect(() => sheet.show()).toThrow(/needs a <dialog>/);
  });
});

describe('defineElements', () => {
  it('is idempotent', () => {
    expect(() => defineElements()).not.toThrow();
  });
});
