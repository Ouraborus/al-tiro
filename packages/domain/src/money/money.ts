import { Decimal } from 'decimal.js';
import { err, ok, type Result } from '../shared/result.js';
import { centavosToDecimalText } from './decimal-text.js';

export type MoneyError = 'not-an-integer' | 'negative-amount' | 'amount-too-large';

/** Why `Money.parseDecimal` refused a text: not `123`, `123.4` or `123.45`, or out of range. */
export type MoneyParseError = 'invalid-decimal' | MoneyError;

/**
 * How an operation that cannot be exact picks the centavo. Every rounding call names one, so the
 * rule is visible where it is applied (ADR-0014). Amounts are never negative, so "half-up" rounds
 * half a centavo up.
 */
export type RoundingMode = 'half-up' | 'half-even' | 'down' | 'up';

/** Upper bound that keeps every amount far inside safe integer range. */
const MAX_CENTAVOS = 100_000_000_000; // MXN 1,000,000,000.00

/** Digits in the whole pesos of the largest amount (1,000,000,000). */
const MAX_WHOLE_PESO_DIGITS = String(MAX_CENTAVOS / 100).length;

/** Largest weighed line accepted (100 kg). */
export const MAX_GRAMS = 100_000;

/**
 * decimal.js with a private configuration: enough significant digits that no product of two
 * in-range amounts or factors is ever rounded, and no exponent notation in text output. A clone,
 * so nothing else in the process can change these settings (ADR-0014).
 */
const Exact = Decimal.clone({ precision: 64, rounding: Decimal.ROUND_HALF_UP, toExpNeg: -64, toExpPos: 64 });

const ROUNDING: Record<RoundingMode, Decimal.Rounding> = {
  'half-up': Decimal.ROUND_HALF_UP,
  'half-even': Decimal.ROUND_HALF_EVEN,
  down: Decimal.ROUND_DOWN,
  up: Decimal.ROUND_UP,
};

/** `86`, `86.5`, `86.50`: digits, an optional dot and at most two decimals. Nothing else. */
const DECIMAL_TEXT = /^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/;

/**
 * Amount of Mexican pesos stored as an integer number of centavos.
 * Immutable. Never uses floating point for amounts (AGENTS.md §2.6): every operation that
 * multiplies, divides or rounds goes through decimal.js with a named rounding mode (ADR-0014).
 * Formatting for display belongs to the PWA, not here.
 */
export class Money {
  static readonly ZERO = new Money(0);

  private constructor(readonly centavos: number) {}

  static fromCentavos(centavos: number): Result<Money, MoneyError> {
    if (!Number.isInteger(centavos)) return err('not-an-integer');
    if (centavos < 0) return err('negative-amount');
    if (centavos > MAX_CENTAVOS) return err('amount-too-large');
    return ok(new Money(centavos));
  }

  /** For trusted literals (seeds, tests). Throws on invalid input. */
  static of(centavos: number): Money {
    const result = Money.fromCentavos(centavos);
    if (!result.ok) throw new Error(`Invalid money amount ${centavos}: ${result.error}`);
    return result.value;
  }

  /**
   * Parses a peso amount written in decimal: `86`, `86.5` or `86.50`. Rejects anything else: more
   * than two decimals (`86.505` is not silently rounded), signs, exponents, spaces, commas, empty
   * text. For amounts that arrive from outside (payment providers, imports).
   */
  static parseDecimal(text: string): Result<Money, MoneyParseError> {
    if (!DECIMAL_TEXT.test(text)) return err('invalid-decimal');
    // More whole digits than the ceiling has: out of range, before any arithmetic.
    if ((text.split('.')[0] ?? '').length > MAX_WHOLE_PESO_DIGITS) return err('amount-too-large');
    return Money.fromCentavos(new Exact(text).times(100).toNumber());
  }

  /** `8650` → `"86.50"`: always two decimals, no grouping, no currency sign. Exact. */
  toDecimal(): string {
    return centavosToDecimalText(this.centavos);
  }

  add(other: Money): Money {
    return Money.of(this.centavos + other.centavos);
  }

  /**
   * Difference of two amounts. `other` must not be larger: a negative amount is a bug in the
   * caller's arithmetic, not an expected failure, so it throws.
   */
  minus(other: Money): Money {
    if (other.centavos > this.centavos) throw new Error('Money cannot be negative');
    return Money.of(this.centavos - other.centavos);
  }

  /** Price × whole units. */
  times(units: number): Money {
    if (!Number.isSafeInteger(units) || units < 0) throw new Error(`Invalid units ${units}`);
    return Money.of(new Exact(this.centavos).times(units).toNumber());
  }

  /**
   * `this × numerator / denominator`, rounded to the centavo with `rounding`. The one place where
   * a ratio is applied to an amount: tax rates in ppm, prices per kilogram, splits.
   */
  scale(numerator: number, denominator: number, rounding: RoundingMode): Money {
    if (!Number.isSafeInteger(numerator) || numerator < 0) throw new Error(`Invalid numerator ${numerator}`);
    if (!Number.isSafeInteger(denominator) || denominator <= 0)
      throw new Error(`Invalid denominator ${denominator}`);
    const exact = new Exact(this.centavos).times(numerator).dividedBy(denominator);
    return Money.of(exact.toDecimalPlaces(0, ROUNDING[rounding]).toNumber());
  }

  /** Price per kilogram × weight in grams, rounded half-up to the centavo. */
  forGrams(grams: number): Money {
    if (!Number.isInteger(grams) || grams <= 0 || grams > MAX_GRAMS)
      throw new Error(`Invalid grams ${grams}`);
    return this.scale(grams, 1_000, 'half-up');
  }

  /**
   * The grams a scale weighed for a price-embedded label: `this` is the label price and
   * `pricePerKg` the product's price, rounded half-up to the gram.
   */
  gramsAt(pricePerKg: Money): number {
    if (pricePerKg.isZero()) throw new Error('Price per kilogram must be positive');
    return new Exact(this.centavos)
      .times(1_000)
      .dividedBy(pricePerKg.centavos)
      .toDecimalPlaces(0, ROUNDING['half-up'])
      .toNumber();
  }

  /**
   * Splits this amount in proportion to `weights` without losing or inventing a centavo: each part
   * gets the floor of its exact share, and the centavos left over go one by one to the largest
   * remainders (ties to the earliest weight). The parts always add up to this amount.
   */
  allocate(weights: readonly number[]): Money[] {
    if (weights.length === 0) throw new Error('allocate needs at least one weight');
    if (weights.some((w) => !Number.isSafeInteger(w) || w < 0))
      throw new Error('Weights must be non-negative integers');
    const total = weights.reduce((sum, w) => sum + w, 0);
    if (total === 0) throw new Error('allocate needs a positive total weight');

    const shares = weights.map((weight, index) => {
      const exact = new Exact(this.centavos).times(weight).dividedBy(total);
      const floor = exact.toDecimalPlaces(0, Decimal.ROUND_DOWN);
      return { index, centavos: floor.toNumber(), remainder: exact.minus(floor) };
    });
    let left = this.centavos - shares.reduce((sum, share) => sum + share.centavos, 0);
    const byRemainder = [...shares].sort((a, b) => b.remainder.comparedTo(a.remainder) || a.index - b.index);
    for (const share of byRemainder) {
      if (left === 0) break;
      share.centavos += 1;
      left -= 1;
    }
    return shares.map((share) => Money.of(share.centavos));
  }

  equals(other: Money): boolean {
    return this.centavos === other.centavos;
  }

  isZero(): boolean {
    return this.centavos === 0;
  }

  static sum(amounts: readonly Money[]): Money {
    return amounts.reduce((total, amount) => total.add(amount), Money.ZERO);
  }
}
