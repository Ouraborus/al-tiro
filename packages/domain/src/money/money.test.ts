import { describe, expect, it } from 'vitest';
import { MAX_GRAMS, Money } from './money.js';

describe('Money', () => {
  it('stores integer centavos', () => {
    expect(Money.of(2_650).centavos).toBe(2_650);
  });

  it.each([
    [10.5, 'not-an-integer'],
    [-1, 'negative-amount'],
    [Number.NaN, 'not-an-integer'],
    [100_000_000_001, 'amount-too-large'],
  ])('rejects %s (%s)', (centavos, error) => {
    expect(Money.fromCentavos(centavos)).toEqual({ ok: false, error });
  });

  it('throws from `of` on invalid literals (programming error)', () => {
    expect(() => Money.of(-5)).toThrow(/negative-amount/);
  });

  it('adds, multiplies by units and sums without floating point drift', () => {
    expect(Money.of(10).add(Money.of(20)).centavos).toBe(30);
    expect(Money.of(1_999).times(3).centavos).toBe(5_997);
    expect(Money.sum([Money.of(1), Money.of(2), Money.of(3)]).centavos).toBe(6);
    expect(Money.sum([]).isZero()).toBe(true);
  });

  it('prices weight per kilogram rounding half-up to the centavo', () => {
    const perKg = Money.of(3_290); // $32.90/kg
    expect(perKg.forGrams(1_000).centavos).toBe(3_290);
    expect(perKg.forGrams(500).centavos).toBe(1_645);
    expect(perKg.forGrams(345).centavos).toBe(1_135); // 1135.05 → 1135
    expect(Money.of(1).forGrams(500).centavos).toBe(1); // 0.5 → 1 (half-up)
    expect(Money.of(1).forGrams(499).centavos).toBe(0);
  });

  it('rejects invalid unit counts and weights', () => {
    expect(() => Money.of(1).times(-1)).toThrow();
    expect(() => Money.of(1).times(1.5)).toThrow();
    expect(() => Money.of(1).forGrams(0)).toThrow();
    expect(() => Money.of(1).forGrams(MAX_GRAMS + 1)).toThrow();
  });

  it('compares by value', () => {
    expect(Money.of(5).equals(Money.of(5))).toBe(true);
    expect(Money.of(5).equals(Money.of(6))).toBe(false);
  });

  it('subtracts an amount, refusing to go negative', () => {
    expect(Money.of(5_300).minus(Money.of(2_300)).centavos).toBe(3_000);
    expect(Money.of(1).minus(Money.of(1)).isZero()).toBe(true);
    expect(Money.ZERO.minus(Money.ZERO).isZero()).toBe(true);
    expect(() => Money.of(100).minus(Money.of(101))).toThrow('Money cannot be negative');
  });
});
