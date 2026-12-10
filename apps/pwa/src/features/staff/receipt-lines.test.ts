import type { CartLineDto } from '@al-tiro/contracts';
import { beforeAll, describe, expect, it } from 'vitest';
import { esMX } from '../../i18n/es-MX';
import { defineElements } from '../../ui';
import { renderReceiptLines, type ReceiptLinesCopy } from './receipt-lines';

beforeAll(() => defineElements());

const lines: CartLineDto[] = [
  {
    kind: 'unit',
    key: 'p-leche',
    productId: 'p-leche',
    name: 'Leche entera 1 L',
    unitPriceCentavos: 2_650,
    quantity: 1,
    totalCentavos: 2_650,
  },
];
const copy: ReceiptLinesCopy = esMX.staff.receiptLines;
const pricing = esMX.pricing;

describe('renderReceiptLines', () => {
  it('renders exactly the old list when the deployment does not discount', () => {
    const rendered = renderReceiptLines(lines, copy);
    expect(rendered.tagName).toBe('UL');
    expect(rendered.className).toBe('at-receipt-lines');
    expect(rendered.querySelector('.at-price-summary')).toBeNull();
  });

  it('adds the price summary under the lines when the receipt was discounted', () => {
    const rendered = renderReceiptLines(lines, copy, {
      subtotalCentavos: 2_650,
      discounts: [{ code: 'demo', amountCentavos: 2_649 }],
      totalCentavos: 1,
      copy: pricing,
    });
    expect(rendered.querySelector('.at-receipt-lines')).not.toBeNull();
    const terms = [...rendered.querySelectorAll('.at-price-summary dt')].map((node) => node.textContent);
    expect(terms).toEqual(['Subtotal', 'Descuento de demostración', 'Pagado']);
    expect(rendered.querySelector('.at-price-summary__discount')?.textContent).toBe('−$26.49');
  });
});
