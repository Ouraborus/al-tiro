import type { Money } from '../money/money.js';
import type { Random } from '../shared/ports.js';

/** What the exit check may know about a basket. No personal data, no shopper identity. */
export interface AuditInput {
  readonly basketLines: number;
  readonly total: Money;
  /** Lines whose product the store flagged as worth checking (alcohol, electronics…). */
  readonly highRiskLines?: number;
  /**
   * Receipts this shopper has completed at this store. Omitted when the store keeps no history for
   * them (v1 always omits it); the policy then falls back to the base rate.
   */
  readonly previousVisits?: number;
}

/** Why the policy asked for a check. Staff copy is written per reason, so it never feels random. */
export type AuditReason = 'new-shopper' | 'high-risk-item' | 'high-value' | 'large-basket' | 'spot-check';

export interface AuditDecision {
  readonly check: boolean;
  readonly reason: AuditReason;
}

export interface AuditThresholds {
  /** Rate for a shopper with no history at the store. 1 checks everyone. */
  readonly newShopperRate: number;
  /** Baskets at or above this amount get `highValueRate`. */
  readonly highValueCentavos: number;
  readonly highValueRate: number;
  /** Baskets with at least this many lines get `largeBasketRate`. */
  readonly largeBasketLines: number;
  readonly largeBasketRate: number;
  /** Baskets carrying a flagged product get `highRiskRate`. */
  readonly highRiskRate: number;
  /** Rate for everything else. Never 0: an unpredictable check is what deters. */
  readonly spotCheckRate: number;
}

/**
 * The default thresholds. One in ten ordinary baskets is checked, so the exit is quick without
 * being predictable; value and size raise the odds, because that is where a mismatch is expensive.
 */
export const DEFAULT_AUDIT_THRESHOLDS: AuditThresholds = {
  newShopperRate: 1,
  highValueCentavos: 50_000,
  highValueRate: 0.35,
  largeBasketLines: 12,
  largeBasketRate: 0.25,
  highRiskRate: 0.8,
  spotCheckRate: 0.1,
};

/**
 * Port: decides whether a basket gets a quick check at the exit, replacing "check every basket".
 * The randomness is injected, so the policy is deterministic in tests and the rate can be tuned
 * per store later.
 */
export interface AuditPolicy {
  decide(input: AuditInput): AuditDecision;
}

/** Risk-based strategy: history, value and basket size set the odds, a random draw decides. */
export class RiskBasedAuditPolicy implements AuditPolicy {
  constructor(
    private readonly random: Random,
    private readonly thresholds: AuditThresholds = DEFAULT_AUDIT_THRESHOLDS,
  ) {
    for (const [name, rate] of Object.entries(thresholds)) {
      if (name.endsWith('Rate') && (rate < 0 || rate > 1)) {
        throw new Error(`Audit rate ${name} must be within [0, 1]: ${rate}`);
      }
    }
  }

  decide({ basketLines, total, previousVisits, highRiskLines = 0 }: AuditInput): AuditDecision {
    const { reason, rate } =
      previousVisits === 0
        ? { reason: 'new-shopper' as const, rate: this.thresholds.newShopperRate }
        : highRiskLines > 0
          ? { reason: 'high-risk-item' as const, rate: this.thresholds.highRiskRate }
          : total.centavos >= this.thresholds.highValueCentavos
            ? { reason: 'high-value' as const, rate: this.thresholds.highValueRate }
            : basketLines >= this.thresholds.largeBasketLines
              ? { reason: 'large-basket' as const, rate: this.thresholds.largeBasketRate }
              : { reason: 'spot-check' as const, rate: this.thresholds.spotCheckRate };

    // A rate of 1 must not depend on the draw; a rate above 0 must be able to trigger.
    const check = rate >= 1 || (rate > 0 && this.random.next() < rate);
    return { check, reason };
  }
}
