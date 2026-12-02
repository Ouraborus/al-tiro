import { describe, expect, it } from 'vitest';
import { Money } from '../money/money.js';
import type { Random } from '../shared/ports.js';
import { DEFAULT_AUDIT_THRESHOLDS, RiskBasedAuditPolicy } from './audit-policy.js';

const total = (centavos: number): Money => Money.of(centavos);

/** Returns the scripted values in order; fails loudly if the policy draws more than expected. */
const draws = (...values: number[]): Random & { count: number } => {
  let index = 0;
  const random = {
    count: 0,
    next(): number {
      const value = values[index];
      if (value === undefined) throw new Error('unexpected draw');
      index += 1;
      random.count += 1;
      return value;
    },
  };
  return random;
};

describe('RiskBasedAuditPolicy', () => {
  it('always checks a shopper with no history, whatever the draw says', () => {
    const decision = new RiskBasedAuditPolicy(draws()).decide({
      basketLines: 2,
      total: total(3_000),
      previousVisits: 0,
    });

    expect(decision).toEqual({ check: true, reason: 'new-shopper' });
  });

  it('checks an ordinary basket only on a low draw', () => {
    const check = new RiskBasedAuditPolicy(draws(0.05)).decide({ basketLines: 3, total: total(5_000) });
    const pass = new RiskBasedAuditPolicy(draws(0.5)).decide({ basketLines: 3, total: total(5_000) });

    expect(check).toEqual({ check: true, reason: 'spot-check' });
    expect(pass).toEqual({ check: false, reason: 'spot-check' });
  });

  it('raises the odds for a high-value basket', () => {
    const policy = new RiskBasedAuditPolicy(draws(0.3, 0.9));

    expect(policy.decide({ basketLines: 3, total: total(50_000) })).toEqual({
      check: true,
      reason: 'high-value',
    });
    expect(policy.decide({ basketLines: 3, total: total(50_000) })).toEqual({
      check: false,
      reason: 'high-value',
    });
  });

  it('raises the odds for a large basket even when it is cheap', () => {
    const decision = new RiskBasedAuditPolicy(draws(0.2)).decide({ basketLines: 12, total: total(9_000) });

    expect(decision).toEqual({ check: true, reason: 'large-basket' });
  });

  it('checks a basket that carries a flagged product before anything else', () => {
    const check = new RiskBasedAuditPolicy(draws(0.5)).decide({
      basketLines: 2,
      total: total(3_000),
      highRiskLines: 1,
    });
    const pass = new RiskBasedAuditPolicy(draws(0.95)).decide({
      basketLines: 2,
      total: total(3_000),
      highRiskLines: 1,
    });

    expect(check).toEqual({ check: true, reason: 'high-risk-item' });
    expect(pass).toEqual({ check: false, reason: 'high-risk-item' });
  });

  it('prefers the first rule that applies', () => {
    const decision = new RiskBasedAuditPolicy(draws()).decide({
      basketLines: 20,
      total: total(90_000),
      previousVisits: 0,
    });

    expect(decision.reason).toBe('new-shopper');
  });

  it('raises the spot-check rate when recent checks keep finding differences', () => {
    // 20 checks, 4 mismatches: 20% observed against a 2% target → 10% + 2.5 × 18% = 55%, clamped
    // to 50%. A 0.45 draw still triggers; a 0.55 draw passes.
    const recent = { checks: 20, mismatches: 4 };
    const check = new RiskBasedAuditPolicy(draws(0.45)).decide({
      basketLines: 2,
      total: total(3_000),
      recent,
    });
    const pass = new RiskBasedAuditPolicy(draws(0.55)).decide({
      basketLines: 2,
      total: total(3_000),
      recent,
    });

    expect(check).toEqual({ check: true, reason: 'spot-check' });
    expect(pass).toEqual({ check: false, reason: 'spot-check' });
  });

  it('lowers the spot-check rate when checks find nothing, and ignores a small sample', () => {
    // 40 clean checks: 10% − 2.5 × 2% = 5%, so a 0.08 draw passes and a 0.04 draw triggers.
    const clean = new RiskBasedAuditPolicy(draws(0.08)).decide({
      basketLines: 2,
      total: total(3_000),
      recent: { checks: 40, mismatches: 0 },
    });
    expect(clean.check).toBe(false);
    const rare = new RiskBasedAuditPolicy(draws(0.04)).decide({
      basketLines: 2,
      total: total(3_000),
      recent: { checks: 40, mismatches: 0 },
    });
    expect(rare.check).toBe(true);

    // Ten checks is not evidence: the rate stays at the base 10%, so 0.08 triggers.
    const tiny = new RiskBasedAuditPolicy(draws(0.08)).decide({
      basketLines: 2,
      total: total(3_000),
      recent: { checks: 10, mismatches: 10 },
    });
    expect(tiny.check).toBe(true);
  });

  it('never lets the adapted rate become a wall or a formality', () => {
    // 100% mismatch would suggest 255%: clamped to 50%, so 0.55 still passes.
    const extreme = new RiskBasedAuditPolicy(draws(0.55)).decide({
      basketLines: 2,
      total: total(3_000),
      recent: { checks: 100, mismatches: 100 },
    });
    expect(extreme.check).toBe(false);
  });

  it('rejects a threshold that is not a rate', () => {
    expect(
      () =>
        new RiskBasedAuditPolicy(draws(), {
          ...DEFAULT_AUDIT_THRESHOLDS,
          spotCheckRate: 1.5,
        }),
    ).toThrow(/spotCheckRate/);
  });
});
