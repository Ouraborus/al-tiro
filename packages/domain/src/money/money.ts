import { err, ok, type Result } from '../shared/result.js';

export type MoneyError = 'not-an-integer' | 'negative-amount' | 'amount-too-large';

/** Upper bound that keeps every arithmetic operation inside safe integer range. */
const MAX_CENTAVOS = 100_000_000_000; // MXN 1,000,000,000.00

/** Largest weighed line accepted (100 kg); keeps price × grams inside safe integer range. */
export const MAX_GRAMS = 100_000;

/**
 * Amount of Mexican pesos stored as an integer number of centavos.
 * Immutable. Never uses floating point for amounts (AGENTS.md §2.6).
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

  add(other: Money): Money {
    return Money.of(this.centavos + other.centavos);
  }

  /** Price × whole units. */
  times(units: number): Money {
    if (!Number.isInteger(units) || units < 0) throw new Error(`Invalid units ${units}`);
    return Money.of(this.centavos * units);
  }

  /** Price per kilogram × weight in grams, rounded half-up to the centavo. */
  forGrams(grams: number): Money {
    if (!Number.isInteger(grams) || grams <= 0 || grams > MAX_GRAMS)
      throw new Error(`Invalid grams ${grams}`);
    return Money.of(Math.floor((this.centavos * grams + 500) / 1000));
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
