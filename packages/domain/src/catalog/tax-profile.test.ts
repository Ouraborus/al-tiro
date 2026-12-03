import { describe, expect, it } from 'vitest';
import { Money } from '../money/money.js';
import { taxOn } from '../invoicing/fiscal-identity.js';
import { createTaxProfile, splitTaxIncluded, type TaxProfile } from './tax-profile.js';

const profile = (overrides: Partial<TaxProfile> = {}): TaxProfile => ({
  productKey: '50202306',
  unitKey: 'H87',
  iva: 'rate-16',
  iepsRatePpm: null,
  ...overrides,
});

describe('TaxProfile', () => {
  it('normalises and accepts a valid profile', () => {
    expect(createTaxProfile({ productKey: ' 50202306 ', unitKey: 'kgm', iva: 'rate-0' })).toEqual({
      ok: true,
      value: { productKey: '50202306', unitKey: 'KGM', iva: 'rate-0', iepsRatePpm: null },
    });
  });

  it('rejects bad keys and IEPS rates', () => {
    expect(createTaxProfile({ productKey: '5020230', unitKey: 'H87', iva: 'rate-16' })).toEqual({
      ok: false,
      error: 'invalid-product-key',
    });
    expect(createTaxProfile({ productKey: '50202306', unitKey: 'XYZ', iva: 'rate-16' })).toEqual({
      ok: false,
      error: 'invalid-unit-key',
    });
    for (const rate of [0, 0.08, -1, 4_000_000])
      expect(
        createTaxProfile({ productKey: '50202306', unitKey: 'H87', iva: 'rate-16', iepsRatePpm: rate }),
      ).toEqual({
        ok: false,
        error: 'invalid-ieps-rate',
      });
    expect(
      createTaxProfile({ productKey: '50202306', unitKey: 'H87', iva: 'none', iepsRatePpm: 80_000 }),
    ).toEqual({
      ok: false,
      error: 'ieps-without-iva',
    });
  });
});

describe('splitTaxIncluded', () => {
  it('splits a 16 % price exactly when a whole-centavo base exists', () => {
    // $116.00 = 100.00 + 16.00
    expect(splitTaxIncluded(Money.of(11_600), profile())).toMatchObject({
      base: Money.of(10_000),
      taxObject: '02',
      roundingDifference: 0,
    });
  });

  it('keeps 0 % and exempt goods at their full price, and goods outside IVA without taxes', () => {
    const zero = splitTaxIncluded(Money.of(2_500), profile({ iva: 'rate-0' }));
    expect(zero.base).toEqual(Money.of(2_500));
    expect(zero.taxes).toEqual([
      { tax: 'IVA', factor: 'Tasa', ratePpm: 0, base: Money.of(2_500), amount: Money.ZERO },
    ]);
    const exempt = splitTaxIncluded(Money.of(2_500), profile({ iva: 'exempt' }));
    expect(exempt.taxes).toEqual([
      { tax: 'IVA', factor: 'Exento', ratePpm: 0, base: Money.of(2_500), amount: Money.ZERO },
    ]);
    expect(splitTaxIncluded(Money.of(2_500), profile({ iva: 'none' }))).toEqual({
      base: Money.of(2_500),
      taxes: [],
      taxObject: '01',
      roundingDifference: 0,
    });
  });

  it('applies IEPS and IVA on the same base', () => {
    const split = splitTaxIncluded(Money.of(12_400), profile({ iepsRatePpm: 80_000 }));
    // 124.00 / 1.24 = 100.00; IEPS 8.00, IVA 16.00
    expect(split.base).toEqual(Money.of(10_000));
    expect(split.taxes.map((t) => [t.tax, t.amount.centavos])).toEqual([
      ['IEPS', 800],
      ['IVA', 1_600],
    ]);
  });

  it('is off by at most one centavo, and its taxes always follow the rounding rule', () => {
    const profiles = [
      profile(),
      profile({ iva: 'rate-0' }),
      profile({ iepsRatePpm: 80_000 }),
      profile({ iepsRatePpm: 265_000 }),
    ];
    for (const p of profiles) {
      let exact = 0;
      for (let gross = 1; gross <= 20_000; gross += 1) {
        const split = splitTaxIncluded(Money.of(gross), p);
        expect(Math.abs(split.roundingDifference)).toBeLessThanOrEqual(1);
        const rebuilt = split.base.centavos + split.taxes.reduce((sum, t) => sum + t.amount.centavos, 0);
        expect(rebuilt + split.roundingDifference).toBe(gross);
        for (const t of split.taxes) {
          expect(t.base).toEqual(split.base);
          if (t.factor === 'Tasa') expect(t.amount).toEqual(taxOn(split.base, t.ratePpm));
        }
        if (split.roundingDifference === 0) exact += 1;
      }
      // Most prices split exactly (86 % at IVA 16 %, 70 % with IEPS 26.5 % + IVA); #134 absorbs the rest.
      expect(exact / 20_000).toBeGreaterThan(0.7);
    }
  });
});
