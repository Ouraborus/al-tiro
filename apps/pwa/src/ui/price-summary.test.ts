import { beforeAll, describe, expect, it } from 'vitest';
import { defineElements } from './index';
import { createPriceSummary, MINUS_SIGN, type PriceSummaryCopy } from './price-summary';

beforeAll(() => defineElements());

const copy: PriceSummaryCopy = {
  subtotal: 'Subtotal',
  totalToPay: 'Total a pagar',
  paid: 'Pagado',
  discount: {
    demo: 'Descuento de demostración',
    demoHint: (amount) => `Precios reales de la tienda. En esta demostración solo cobramos ${amount}.`,
  },
};

const demoDiscount = { code: 'demo', amountCentavos: 8_649 } as const;

const rows = (summary: HTMLElement): HTMLElement[] => [
  ...summary.querySelectorAll<HTMLElement>('.at-price-summary__row'),
];

describe('createPriceSummary', () => {
  it('renders only the total row it is given when nothing was discounted', () => {
    const summary = createPriceSummary({
      subtotalCentavos: 1,
      discounts: [],
      totalCentavos: 1,
      totalLabel: 'toPay',
      copy,
    });

    expect(summary.tagName).toBe('DL');
    expect(summary.className).toBe('at-price-summary');
    const only = rows(summary);
    expect(only).toHaveLength(1);
    expect(only[0]?.className).toContain('at-price-summary__row--total');
    expect(only[0]?.querySelector('dt')?.textContent).toBe('Total a pagar');
    expect(only[0]?.querySelector('at-price')?.getAttribute('centavos')).toBe('1');
    // No empty subtotal, discount or hint rows on a production screen.
    expect(summary.querySelector('.at-price-summary__row--subtotal')).toBeNull();
    expect(summary.querySelector('.at-price-summary__row--discount')).toBeNull();
    expect(summary.querySelector('.at-price-summary__hint')).toBeNull();
  });

  it('shows the real subtotal, the demo discount with a real minus and the amount to pay', () => {
    const summary = createPriceSummary({
      subtotalCentavos: 8_650,
      discounts: [demoDiscount],
      totalCentavos: 1,
      totalLabel: 'toPay',
      copy,
    });

    const [subtotal, discount, total] = rows(summary);
    expect(subtotal?.querySelector('dt')?.textContent).toBe('Subtotal');
    expect(subtotal?.querySelector('at-price .at-visually-hidden')?.textContent).toBe('$86.50');
    expect(discount?.querySelector('dt')?.textContent).toBe('Descuento de demostración');
    // U+2212, not a hyphen: the amount is a real subtraction.
    expect(discount?.querySelector('.at-price-summary__discount')?.textContent).toBe(`${MINUS_SIGN}$86.49`);
    expect(discount?.querySelector('.at-price-summary__discount')?.textContent).not.toContain('-');
    expect(total?.querySelector('dt')?.textContent).toBe('Total a pagar');
    expect(total?.querySelector('at-price .at-visually-hidden')?.textContent).toBe('$0.01');
    // The subtotal is a real price and is never struck through as a fake "before" price.
    expect(summary.querySelector('s, del, [style*="line-through"]')).toBeNull();
  });

  it('labels the total as "Pagado" on a receipt and associates the hint to the discount row', () => {
    const summary = createPriceSummary({
      subtotalCentavos: 8_650,
      discounts: [demoDiscount],
      totalCentavos: 1,
      totalLabel: 'paid',
      copy,
    });

    expect(rows(summary).at(-1)?.querySelector('dt')?.textContent).toBe('Pagado');
    const hint = summary.querySelector<HTMLElement>('.at-price-summary__hint');
    expect(hint?.textContent).toBe('Precios reales de la tienda. En esta demostración solo cobramos $0.01.');
    document.body.append(summary);
    const described = summary.querySelector<HTMLElement>('[aria-describedby]');
    expect(described?.getAttribute('aria-describedby')).toBe(hint?.id);
    // The relationship resolves inside the summary, so a screen reader reads the amount and why.
    expect(document.getElementById(hint?.id ?? '')).toBe(hint);
    expect(described?.textContent).toBe(`${MINUS_SIGN}$86.49`);
  });

  it('gives every discount row its own hint id, so two discounts never share one', () => {
    const summary = createPriceSummary({
      subtotalCentavos: 10_000,
      discounts: [
        { code: 'demo', amountCentavos: 5_000 },
        { code: 'demo', amountCentavos: 4_999 },
      ],
      totalCentavos: 1,
      totalLabel: 'toPay',
      copy,
    });
    const rows = [...summary.querySelectorAll<HTMLElement>('.at-price-summary__row--discount')];
    expect(rows).toHaveLength(2);
    const describedBy = rows.map((row) =>
      row.querySelector<HTMLElement>('[aria-describedby]')?.getAttribute('aria-describedby'),
    );
    expect(new Set(describedBy).size).toBe(2);
    const hints = [...summary.querySelectorAll<HTMLElement>('.at-price-summary__hint')];
    expect(hints).toHaveLength(2);
    expect(new Set(hints.map((hint) => hint.id)).size).toBe(2);
    // Each amount points at the hint of its own row, never at its neighbour's.
    describedBy.forEach((id, index) => expect(id).toBe(hints[index]?.id));
  });

  it('never renders a zero-amount discount row or a −$0.00 (defensive)', () => {
    const summary = createPriceSummary({
      subtotalCentavos: 100,
      discounts: [{ code: 'demo', amountCentavos: 0 }],
      totalCentavos: 100,
      totalLabel: 'toPay',
      copy,
    });
    expect(summary.querySelector('.at-price-summary__row--subtotal')).toBeNull();
    expect(summary.querySelector('.at-price-summary__row--discount')).toBeNull();
    expect(summary.querySelector('.at-price-summary__hint')).toBeNull();
    expect(summary.textContent).not.toContain(MINUS_SIGN);

    // A zero next to a real discount is dropped from the rows, not shown as a second line.
    const mixed = createPriceSummary({
      subtotalCentavos: 100,
      discounts: [
        { code: 'demo', amountCentavos: 0 },
        { code: 'demo', amountCentavos: 50 },
      ],
      totalCentavos: 50,
      totalLabel: 'toPay',
      copy,
    });
    expect(mixed.querySelectorAll('.at-price-summary__row--discount')).toHaveLength(1);
    expect(mixed.textContent).not.toContain(`${MINUS_SIGN}$0.00`);
  });

  it('formats every amount from integer centavos, never from a float', () => {
    const summary = createPriceSummary({
      subtotalCentavos: 118_640,
      discounts: [{ code: 'demo', amountCentavos: 118_639 }],
      totalCentavos: 1,
      totalLabel: 'toPay',
      copy,
    });
    const amounts = [...summary.querySelectorAll('.at-visually-hidden')].map((node) => node.textContent);
    expect(amounts).toEqual(['$1,186.40', '$0.01']);
    expect(summary.querySelector('.at-price-summary__discount')?.textContent).toBe(`${MINUS_SIGN}$1,186.39`);
  });
});
