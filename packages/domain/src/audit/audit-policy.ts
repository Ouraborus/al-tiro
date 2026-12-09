import type { Money } from '../money/money.js';
import type { Random } from '../shared/ports.js';

/** What the exit check may know about a basket. No personal data, no shopper identity. */
export interface AuditInput {
  readonly basketLines: number;
  /**
   * Value of the goods in the basket, not the amount paid: callers pass the receipt `subtotal`
   * (#329), so a MXN 0.01 receipt for MXN 900 of goods is still drawn as a high-value basket.
   */
  readonly total: Money;
  /** Lines whose product the store flagged as worth checking (alcohol, electronics…). */
  readonly highRiskLines?: number;
  /**
   * What recent checks found. The policy uses it to raise the spot-check rate when checks are
   * finding mismatches and to lower it when they are not: the store tunes itself with evidence.
   */
  readonly recent?: AuditSample;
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

/** Outcomes of recent checks at one store. */
export interface AuditSample {
  readonly checks: number;
  readonly mismatches: number;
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
  /** Below this many recent checks the sample is too small to move the rate. */
  readonly adaptationSample: number;
  /** The spot rate never leaves this range, however good or bad the sample looks. */
  readonly minSpotRate: number;
  readonly maxSpotRate: number;
  /** How many points the spot rate moves per point of observed mismatch rate. */
  readonly adaptationStrength: number;
  /** The mismatch rate the store accepts as normal; above it the rate rises, below it falls. */
  readonly targetMismatchRate: number;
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
  adaptationSample: 20,
  minSpotRate: 0.05,
  maxSpotRate: 0.5,
  adaptationStrength: 2.5,
  targetMismatchRate: 0.02,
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

  decide({ basketLines, total, previousVisits, highRiskLines = 0, recent }: AuditInput): AuditDecision {
    const { reason, rate } =
      previousVisits === 0
        ? { reason: 'new-shopper' as const, rate: this.thresholds.newShopperRate }
        : highRiskLines > 0
          ? { reason: 'high-risk-item' as const, rate: this.thresholds.highRiskRate }
          : total.centavos >= this.thresholds.highValueCentavos
            ? { reason: 'high-value' as const, rate: this.thresholds.highValueRate }
            : basketLines >= this.thresholds.largeBasketLines
              ? { reason: 'large-basket' as const, rate: this.thresholds.largeBasketRate }
              : {
                  reason: 'spot-check' as const,
                  rate: this.adaptiveSpotRate(recent),
                };

    // A rate of 1 must not depend on the draw; a rate above 0 must be able to trigger.
    const check = rate >= 1 || (rate > 0 && this.random.next() < rate);
    return { check, reason };
  }

  /**
   * The spot-check rate with the store's own evidence folded in: every point of observed mismatch
   * rate moves the rate `adaptationStrength` points, clamped so it never becomes a wall or a
   * formality. A store that finds nothing earns fewer checks; one that keeps finding differences
   * gets more, without anyone deciding it by hand.
   */
  private adaptiveSpotRate(recent: AuditSample | undefined): number {
    const t = this.thresholds;
    if (recent === undefined || recent.checks < t.adaptationSample) return t.spotCheckRate;
    const mismatchRate = recent.mismatches / recent.checks;
    const adapted = t.spotCheckRate + t.adaptationStrength * (mismatchRate - t.targetMismatchRate);
    return Math.min(t.maxSpotRate, Math.max(t.minSpotRate, adapted));
  }
}
