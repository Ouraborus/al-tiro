import { Money } from '../money/money.js';

/**
 * Fiscal identifiers used by CFDI 4.0 (#120, #121). Shape checks only: whether an RFC exists, and
 * whether its name, régimen and postal code match the SAT registry, is decided by the PAC at stamp
 * time. The domain never calls SAT.
 */

/**
 * RFC: 3 letters (persona moral) or 4 letters (persona física), a YYMMDD date (month 01–12, day
 * 01–31) and a homoclave of two alphanumerics plus a check character (digit or `A`). `Ñ` and `&` are
 * valid letters in the RFC alphabet. Uppercase only: callers normalise. The check digit itself is not
 * verified; SAT's registry is the authority at stamp time.
 */
const RFC_PATTERN = /^[A-ZÑ&]{3,4}\d{2}(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])[A-Z\d]{2}[\dA]$/;

/** Generic RFC of operations with the general public (global invoice, rule 2.7.1.21). */
export const PUBLIC_GENERAL_RFC = 'XAXX010101000';

/** Generic RFC of foreign residents without a Mexican RFC. */
export const FOREIGN_GENERIC_RFC = 'XEXX010101000';

/** Trims and uppercases an RFC as typed by a person ("abc010101 xy1" → "ABC010101XY1"). */
export function normalizeRfc(raw: string): string {
  return raw.replace(/\s+/g, '').toUpperCase();
}

export function isValidRfc(raw: string): boolean {
  return RFC_PATTERN.test(normalizeRfc(raw));
}

/** True for the two generic RFCs, which SAT does not validate against the registry. */
export function isGenericRfc(raw: string): boolean {
  const rfc = normalizeRfc(raw);
  return rfc === PUBLIC_GENERAL_RFC || rfc === FOREIGN_GENERIC_RFC;
}

/** A Mexican postal code: exactly five digits. */
export function isValidPostalCode(raw: string): boolean {
  return /^\d{5}$/.test(raw.trim());
}

/**
 * Tax rates are integer parts per million so no float ever represents money-related values
 * (AGENTS.md §2.6): IVA 16 % = 160_000, IVA 0 % = 0, IEPS 8 % = 80_000.
 */
export type RatePpm = number;

export const IVA_GENERAL_PPM: RatePpm = 160_000;
export const IVA_ZERO_PPM: RatePpm = 0;

/**
 * Rates up to 300 %: IEPS on some goods exceeds 100 % (tobacco is 160 %). IEPS charged per unit
 * (`Cuota`) is not modelled yet (ADR-0013).
 */
export function isValidRatePpm(rate: number): boolean {
  return Number.isInteger(rate) && rate >= 0 && rate <= 3_000_000;
}

/** `base × rate`, rounded half-up to the centavo. The one tax rounding rule of CFDI amounts. */
export function taxOn(base: Money, ratePpm: RatePpm): Money {
  return Money.of(Math.floor((base.centavos * ratePpm + 500_000) / 1_000_000));
}
