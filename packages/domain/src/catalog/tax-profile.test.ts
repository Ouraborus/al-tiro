import { describe, expect, it } from 'vitest';
import { taxOn } from '../invoicing/fiscal-identity.js';
import { Money } from '../money/money.js';
import { createTaxProfile, splitTaxIncluded, type TaxProfile } from './tax-profile.js';

const profile = (iva: TaxProfile['iva'] = 'rate-16'): TaxProfile => ({
  productKey: '50202306',
  unitKey: 'H87',
  iva,
});

describe('TaxProfile', () => {
  it('normalises and accepts a valid profile', () => {
    expect(createTaxProfile({ productKey: ' 50202306 ', unitKey: 'kgm', iva: 'rate-0' })).toEqual({
      ok: true,
      value: { productKey: '50202306', unitKey: 'KGM', iva: 'rate-0' },
    });
  });

  it('rejects bad keys and unknown IVA treatments', () => {
    expect(createTaxProfile({ productKey: '5020230', unitKey: 'H87', iva: 'rate-16' })).toEqual({
      ok: false,
      error: 'invalid-product-key',
    });
    expect(createTaxProfile({ productKey: '50202306', unitKey: 'E48', iva: 'rate-16' })).toEqual({
      ok: false,
      error: 'invalid-unit-key',
    });
    expect(createTaxProfile({ productKey: '50202306', unitKey: 'H87', iva: 'rate-8' })).toEqual({
      ok: false,
      error: 'invalid-iva',
    });
  });
});

describe('splitTaxIncluded', () => {
  it('splits a 16 % price exactly when a whole-centavo base exists', () => {
    // $116.00 = 100.00 + 16.00
    expect(splitTaxIncluded(Money.of(11_600), profile())).toEqual({
      base: Money.of(10_000),
      taxes: [
        { tax: 'IVA', factor: 'Tasa', ratePpm: 160_000, base: Money.of(10_000), amount: Money.of(1_600) },
      ],
      taxObject: '02',
      roundingDifference: 0,
    });
  });

  it('reports the one-centavo difference when no base rebuilds the price', () => {
    const gaps = [];
    for (let gross = 1; gross <= 200; gross += 1) {
      const split = splitTaxIncluded(Money.of(gross), profile());
      if (split.roundingDifference !== 0) gaps.push(gross);
    }
    expect(gaps.length).toBeGreaterThan(0);
    const first = splitTaxIncluded(Money.of(gaps[0] ?? 0), profile());
    expect(Math.abs(first.roundingDifference)).toBe(1);
  });

  it('keeps 0 % and exempt goods at their full price, and goods outside IVA without taxes', () => {
    const zero = splitTaxIncluded(Money.of(2_500), profile('rate-0'));
    expect(zero.base).toEqual(Money.of(2_500));
    expect(zero.taxes).toEqual([
      { tax: 'IVA', factor: 'Tasa', ratePpm: 0, base: Money.of(2_500), amount: Money.ZERO },
    ]);
    const exempt = splitTaxIncluded(Money.of(2_500), profile('exempt'));
    expect(exempt.taxes).toEqual([
      { tax: 'IVA', factor: 'Exento', ratePpm: 0, base: Money.of(2_500), amount: Money.ZERO },
    ]);
    expect(splitTaxIncluded(Money.of(2_500), profile('none'))).toEqual({
      base: Money.of(2_500),
      taxes: [],
      taxObject: '01',
      roundingDifference: 0,
    });
  });

  it('fails loudly on a stored profile with an unknown IVA treatment', () => {
    const corrupt = { ...profile(), iva: 'rate-8' } as unknown as TaxProfile;
    expect(() => splitTaxIncluded(Money.of(100), corrupt)).toThrow(/Unknown IVA treatment/);
  });

  it('at 16 %, is exact for 86 % of prices and never more than one centavo off', () => {
    let exact = 0;
    for (let gross = 0; gross <= 20_000; gross += 1) {
      const split = splitTaxIncluded(Money.of(gross), profile());
      expect(Math.abs(split.roundingDifference)).toBeLessThanOrEqual(1);
      const [iva] = split.taxes;
      expect(iva?.base).toEqual(split.base);
      expect(iva?.amount).toEqual(taxOn(split.base, 160_000));
      expect(split.base.centavos + (iva?.amount.centavos ?? 0) + split.roundingDifference).toBe(gross);
      if (split.roundingDifference === 0) exact += 1;
    }
    // Measured: 17,242 of 20,001 prices (86.2 %); #134 absorbs the rest.
    expect(exact).toBe(17_242);
  });
});
