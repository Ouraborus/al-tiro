import { describe, expect, it } from 'vitest';
import { splitTaxIncluded } from '../invoicing/tax-profile.js';
import { taxOn } from '../invoicing/fiscal-identity.js';
import { centavosToDecimalText } from './decimal-text.js';
import { MAX_GRAMS, Money } from './money.js';

/**
 * #151 / ADR-0014: exact decimals and explicit rounding. The references below use `bigint`, so
 * they are exact at any size: the production code must match them everywhere, including above
 * 2^53 intermediate products where plain `number` arithmetic stops being guaranteed.
 */
const MAX_CENTAVOS = 100_000_000_000;

/** `round_half_up(a × n / d)` for non-negative integers, exactly. */
const refScale = (a: bigint, n: bigint, d: bigint): bigint => (a * n * 2n + d) / (2n * d);

/** A deterministic sample spread over [0, max], with both ends. */
const sample = (max: number, count: number): number[] => {
  const top = Math.floor(max);
  let seed = 151;
  const values = [0, 1, top - 1, top];
  for (let i = 0; i < count; i += 1) {
    seed = (Math.imul(seed, 1_103_515_245) + 12_345) >>> 0;
    values.push(Math.floor((seed / 4_294_967_296) * top));
  }
  return values;
};

describe('Money.parseDecimal', () => {
  it.each([
    ['0', 0],
    ['86', 8_600],
    ['86.5', 8_650],
    ['86.50', 8_650],
    ['0.01', 1],
    ['1186.4', 118_640],
    ['1000000000.00', MAX_CENTAVOS],
  ])('reads %s as %i centavos', (text, centavos) => {
    expect(Money.parseDecimal(text)).toEqual({ ok: true, value: Money.of(centavos) });
  });

  it.each([
    '86.505',
    '1.005',
    '1e2',
    '-1',
    '+1',
    ' 86.50',
    '86.50 ',
    '86,50',
    '1,000.00',
    'NaN',
    '',
    '.5',
    '5.',
    '00.5',
    '0x10',
    'Infinity',
  ])('rejects %j', (text) => {
    expect(Money.parseDecimal(text)).toEqual({ ok: false, error: 'invalid-decimal' });
  });

  it('rejects amounts above the ceiling with the range error, however many digits', () => {
    expect(Money.parseDecimal('1000000000.01')).toEqual({ ok: false, error: 'amount-too-large' });
    expect(Money.parseDecimal('9'.repeat(400))).toEqual({ ok: false, error: 'amount-too-large' });
    expect(Money.parseDecimal(`1${'0'.repeat(10)}`)).toEqual({ ok: false, error: 'amount-too-large' });
  });
});

describe('Money.toDecimal and centavosToDecimalText', () => {
  it.each([
    [0, '0.00'],
    [1, '0.01'],
    [10, '0.10'],
    [8_650, '86.50'],
    [118_640, '1186.40'],
    [MAX_CENTAVOS, '1000000000.00'],
  ])('writes %i centavos as %s', (centavos, text) => {
    expect(Money.of(centavos).toDecimal()).toBe(text);
    expect(centavosToDecimalText(centavos)).toBe(text);
  });

  it('round-trips with parseDecimal across the whole range', () => {
    for (const centavos of sample(MAX_CENTAVOS, 20_000)) {
      expect(Money.parseDecimal(Money.of(centavos).toDecimal())).toEqual({
        ok: true,
        value: Money.of(centavos),
      });
    }
  });

  it('refuses what is not a safe, non-negative integer', () => {
    for (const bad of [-1, 1.5, Number.NaN, 2 ** 53]) expect(() => centavosToDecimalText(bad)).toThrow();
  });
});

describe('Money.scale', () => {
  it('names its rounding', () => {
    const tenCentavos = Money.of(10);
    // 10 × 1/4 = 2.5 centavos.
    expect(tenCentavos.scale(1, 4, 'half-up').centavos).toBe(3);
    expect(tenCentavos.scale(1, 4, 'half-even').centavos).toBe(2);
    expect(tenCentavos.scale(1, 4, 'down').centavos).toBe(2);
    expect(Money.of(10).scale(1, 3, 'up').centavos).toBe(4);
  });

  it('matches the exact reference above 2^53 intermediate products', () => {
    for (const centavos of sample(MAX_CENTAVOS, 5_000)) {
      for (const [n, d] of [
        [160_000, 1_000_000],
        [3_000_000, 1_000_000],
        [1_000_000, 1_160_000],
        [99_999, 1_000],
      ] as const) {
        const expected = refScale(BigInt(centavos), BigInt(n), BigInt(d));
        if (expected > BigInt(MAX_CENTAVOS)) continue;
        expect(BigInt(Money.of(centavos).scale(n, d, 'half-up').centavos)).toBe(expected);
      }
    }
  });

  it('rejects factors that are not non-negative integers', () => {
    expect(() => Money.of(1).scale(0.5, 1, 'half-up')).toThrow();
    expect(() => Money.of(1).scale(1, 0, 'half-up')).toThrow();
    expect(() => Money.of(1).scale(-1, 1, 'half-up')).toThrow();
  });
});

describe('tax math keeps its exact results (#151)', () => {
  const RATES = [0, 80_000, 160_000, 265_000, 1_600_000, 3_000_000];

  it(
    'taxOn equals the exact half-up reference: densely to 2,000,000 centavos at 16 %, sampled at other rates',
    { timeout: 30_000 },
    () => {
      // Every centavo up to MXN 2,000 (most sales), then a fine stride beyond the CoDi cap.
      const amounts = (step: number) =>
        Array.from({ length: 200_001 }, (_, i) => i).concat(
          Array.from({ length: Math.floor(1_800_000 / step) }, (_, i) => 200_001 + i * step),
        );
      for (const rate of RATES) {
        for (const centavos of rate === 160_000 ? amounts(11) : sample(2_000_000, 20_000)) {
          expect(taxOn(Money.of(centavos), rate).centavos).toBe(
            Number(refScale(BigInt(centavos), BigInt(rate), 1_000_000n)),
          );
        }
      }
    },
  );

  it('taxOn stays exact up to the Money ceiling at every rate (sampled)', () => {
    for (const centavos of sample(MAX_CENTAVOS, 20_000)) {
      for (const rate of RATES) {
        const expected = refScale(BigInt(centavos), BigInt(rate), 1_000_000n);
        // Above the ceiling the tax itself is not a valid amount, and Money refuses it.
        if (expected > BigInt(MAX_CENTAVOS)) {
          expect(() => taxOn(Money.of(centavos), rate)).toThrow(/amount-too-large/);
          continue;
        }
        expect(BigInt(taxOn(Money.of(centavos), rate).centavos)).toBe(expected);
      }
    }
  });

  it.each(['rate-16', 'rate-0', 'exempt', 'none'] as const)(
    'splitTaxIncluded (%s) always adds back to the shelf price within one centavo',
    (iva) => {
      const profile = { productKey: '50202306', unitKey: 'H87', iva } as const;
      const ratePpm = iva === 'rate-16' ? 160_000n : 0n;
      for (const centavos of [
        ...sample(MAX_CENTAVOS, 20_000),
        ...Array.from({ length: 50_000 }, (_, i) => i),
      ]) {
        const split = splitTaxIncluded(Money.of(centavos), profile);
        const tax = split.taxes[0]?.amount.centavos ?? 0;
        expect(split.base.centavos + tax + split.roundingDifference).toBe(centavos);
        expect(Math.abs(split.roundingDifference)).toBeLessThanOrEqual(1);
        expect(tax).toBe(Number(refScale(BigInt(split.base.centavos), ratePpm, 1_000_000n)));
        if (ratePpm === 0n) expect(split.roundingDifference).toBe(0);
      }
    },
  );
});

describe('Money.forGrams and gramsAt', () => {
  it('forGrams equals the exact reference up to the largest weighed line', () => {
    for (const pricePerKg of sample(MAX_CENTAVOS / MAX_GRAMS, 2_000)) {
      for (const grams of [1, 250, 999, 1_000, 1_001, 37_337, MAX_GRAMS]) {
        expect(BigInt(Money.of(pricePerKg).forGrams(grams).centavos)).toBe(
          refScale(BigInt(pricePerKg), BigInt(grams), 1_000n),
        );
      }
    }
  });

  it('gramsAt derives the weight a price label encodes, rounded half-up to the gram', () => {
    // $32.90/kg, label $16.45 → 500 g; label $16.46 → 500.30 g → 500.
    expect(Money.of(1_645).gramsAt(Money.of(3_290))).toBe(500);
    expect(Money.of(1_646).gramsAt(Money.of(3_290))).toBe(500);
    // 1 centavo at $2.00/kg = 5 g exactly; at $3.00/kg = 3.33 g → 3.
    expect(Money.of(1).gramsAt(Money.of(200))).toBe(5);
    expect(Money.of(1).gramsAt(Money.of(300))).toBe(3);
    expect(() => Money.of(1).gramsAt(Money.ZERO)).toThrow();
  });
});

describe('Money.allocate', () => {
  it('never loses or invents a centavo, and gives leftovers to the largest remainders', () => {
    expect(
      Money.of(100)
        .allocate([1, 1, 1])
        .map((m) => m.centavos),
    ).toEqual([34, 33, 33]);
    expect(
      Money.of(5)
        .allocate([3, 7])
        .map((m) => m.centavos),
    ).toEqual([2, 3]);
    expect(
      Money.of(10)
        .allocate([1, 0, 1])
        .map((m) => m.centavos),
    ).toEqual([5, 0, 5]);
    expect(Money.ZERO.allocate([2, 3]).map((m) => m.centavos)).toEqual([0, 0]);
  });

  it('adds up to the amount for any split', () => {
    for (const centavos of sample(1_000_000, 2_000)) {
      const weights = [centavos % 7, (centavos % 13) + 1, centavos % 3, 1_160_000];
      const parts = Money.of(centavos).allocate(weights);
      expect(Money.sum(parts).centavos).toBe(centavos);
      parts.forEach((part, i) => {
        const exact = (centavos * (weights[i] ?? 0)) / weights.reduce((a, b) => a + b, 0);
        expect(Math.abs(part.centavos - exact)).toBeLessThan(1);
      });
    }
  });

  it('rejects empty, negative, fractional or all-zero weights', () => {
    for (const weights of [[], [-1, 2], [0.5, 1], [0, 0]])
      expect(() => Money.of(1).allocate(weights)).toThrow();
  });
});
