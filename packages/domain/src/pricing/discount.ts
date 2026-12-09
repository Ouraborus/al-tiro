import { Money } from '../money/money.js';

/** Why an amount was taken off. Closed list: add a code when a new policy exists. */
export type DiscountCode = 'demo';

export interface Discount {
  readonly code: DiscountCode;
  /** Always > 0. A policy that would discount nothing returns no Discount at all. */
  readonly amount: Money;
}

/** Strategy: decides the discounts of a basket from its subtotal. Pure, no I/O. */
export interface DiscountPolicy {
  discountsFor(subtotal: Money): readonly Discount[];
}

/** The default everywhere: nothing is discounted. */
export const noDiscounts: DiscountPolicy = {
  discountsFor: () => [],
};

/**
 * Demo discount (debug environment only, wired in the API): whatever the basket is worth, the
 * shopper is charged `charge`. Discount = subtotal − charge when subtotal > charge; when the
 * subtotal is already ≤ charge it returns [] (never raises the price).
 * `charge` must be > 0 (throw on zero: a CoDi request cannot be for 0).
 */
export function demoDiscount(charge: Money): DiscountPolicy {
  if (charge.isZero()) throw new Error('Demo discount charge must be positive');
  return {
    discountsFor: (subtotal) => {
      if (subtotal.centavos <= charge.centavos) return [];
      return [{ code: 'demo', amount: subtotal.minus(charge) }];
    },
  };
}

export interface PricedBasket {
  /** Σ line totals (real prices). */
  readonly subtotal: Money;
  readonly discounts: readonly Discount[];
  /** Subtotal − Σ discounts: what is charged. */
  readonly total: Money;
}

export function priceBasket(subtotal: Money, policy: DiscountPolicy): PricedBasket {
  const discounts = policy.discountsFor(subtotal);
  const total = subtotal.minus(Money.sum(discounts.map((discount) => discount.amount)));
  return { subtotal, discounts, total };
}

/**
 * Spreads a total discount over the lines in proportion to each line total, with
 * `Money.allocate` (no floats, ADR-0014). Returns the net amount of each line, in the same order;
 * Σ net === subtotal − discount exactly. With no discount it returns the line totals unchanged.
 */
export function netLineTotals(lineTotals: readonly Money[], discount: Money): Money[] {
  if (discount.isZero()) return [...lineTotals];
  const subtotal = Money.sum(lineTotals);
  if (discount.centavos > subtotal.centavos) throw new Error('Discount cannot exceed the subtotal');
  const shares = discount.allocate(lineTotals.map((lineTotal) => lineTotal.centavos));
  return lineTotals.map((lineTotal, index) => lineTotal.minus(shares[index] ?? Money.ZERO));
}
