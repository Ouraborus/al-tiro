import { describe, expect, it } from 'vitest';
import { Money } from '../money/money.js';
import { demoDiscount, netLineTotals, noDiscounts, priceBasket } from './discount.js';

const centavos = (amounts: readonly Money[]): number[] => amounts.map((amount) => amount.centavos);

describe('noDiscounts', () => {
  it('never discounts anything', () => {
    for (const subtotal of [Money.ZERO, Money.of(1), Money.of(8_650), Money.of(100_000)]) {
      expect(noDiscounts.discountsFor(subtotal)).toEqual([]);
    }
  });
});

describe('demoDiscount', () => {
  it('charges the configured amount and discounts the rest of an 8 650 basket', () => {
    const policy = demoDiscount(Money.of(1));
    const [discount] = policy.discountsFor(Money.of(8_650));
    expect(discount).toEqual({ code: 'demo', amount: Money.of(8_649) });
    expect(priceBasket(Money.of(8_650), policy).total).toEqual(Money.of(1));
  });

  it('never raises the price: a basket worth no more than the charge keeps its total', () => {
    expect(demoDiscount(Money.of(100)).discountsFor(Money.of(50))).toEqual([]);
    expect(demoDiscount(Money.of(50)).discountsFor(Money.of(50))).toEqual([]);
    expect(priceBasket(Money.of(50), demoDiscount(Money.of(100))).total).toEqual(Money.of(50));
  });

  it('refuses a zero charge: a CoDi request cannot be for zero', () => {
    expect(() => demoDiscount(Money.ZERO)).toThrow(/charge must be positive/i);
  });
});

describe('priceBasket', () => {
  it('prices a basket with no policy as the subtotal', () => {
    const priced = priceBasket(Money.of(8_650), noDiscounts);
    expect(priced).toEqual({ subtotal: Money.of(8_650), discounts: [], total: Money.of(8_650) });
  });

  it('subtracts every discount from the subtotal, without floats', () => {
    const policy = {
      discountsFor: () => [
        { code: 'demo' as const, amount: Money.of(49) },
        { code: 'demo' as const, amount: Money.of(1) },
      ],
    };
    const priced = priceBasket(Money.of(8_650), policy);
    expect(priced.discounts).toHaveLength(2);
    expect(priced.total).toEqual(Money.of(8_600));
  });
});

describe('netLineTotals', () => {
  it('returns the lines unchanged when there is no discount', () => {
    const lines = [Money.of(2_650), Money.of(1_645), Money.of(0)];
    expect(netLineTotals(lines, Money.ZERO)).toEqual(lines);
  });

  it.each([
    { name: 'one line', lines: [8_650], discount: 8_649, expected: [1] },
    { name: 'two lines', lines: [5_000, 3_650], discount: 8_649, expected: [1, 0] },
    {
      name: 'three equal lines with a one-centavo discount',
      lines: [1, 1, 1],
      discount: 1,
      expected: [0, 1, 1],
    },
    { name: 'a zero line shares nothing', lines: [0, 100], discount: 50, expected: [0, 50] },
    {
      name: 'weighed lines and a remainder',
      lines: [1_645, 1_135, 0],
      discount: 2_779,
      expected: [1, 0, 0],
    },
  ])('spreads the discount exactly: $name', ({ lines, discount, expected }) => {
    const totals = lines.map((centavos) => Money.of(centavos));
    const net = netLineTotals(totals, Money.of(discount));
    expect(centavos(net)).toEqual(expected);
    expect(Money.sum(net)).toEqual(Money.sum(totals).minus(Money.of(discount)));
    expect(net.every((amount) => amount.centavos >= 0)).toBe(true);
  });

  it('sums exactly to subtotal − discount for 7 lines, whatever the remainders', () => {
    const totals = [1, 2, 3, 4, 5, 6, 7].map((centavos) => Money.of(centavos * 137));
    const subtotal = Money.sum(totals);
    for (let discountCentavos = 0; discountCentavos <= subtotal.centavos; discountCentavos += 97) {
      const discount = Money.of(discountCentavos);
      const net = netLineTotals(totals, discount);
      expect(Money.sum(net)).toEqual(subtotal.minus(discount));
      expect(net.every((amount) => amount.centavos >= 0)).toBe(true);
    }
  });

  it('gives the whole discount to the only line', () => {
    expect(netLineTotals([Money.of(8_650)], Money.of(8_650))).toEqual([Money.ZERO]);
  });

  it('refuses a discount larger than the subtotal (a caller’s bug)', () => {
    expect(() => netLineTotals([Money.of(10)], Money.of(11))).toThrow(/cannot exceed the subtotal/i);
  });
});
