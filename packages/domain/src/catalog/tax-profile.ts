import {
  IVA_GENERAL_PPM,
  IVA_ZERO_PPM,
  isValidRatePpm,
  taxOn,
  type RatePpm,
} from '../invoicing/fiscal-identity.js';
import { Money } from '../money/money.js';
import { err, ok, type Result } from '../shared/result.js';

/**
 * Tax data a product needs to appear on a CFDI 4.0 (#123, ADR-0013). Missing until the merchant
 * confirms it: Al Tiro may suggest defaults, but never invoices a product with unconfirmed data,
 * because a wrong rate becomes a wrong CFDI under the merchant's RFC (#120, risk 3).
 */
export interface TaxProfile {
  /** `c_ClaveProdServ`, 8 digits. Existence is checked by the PAC, not here. */
  readonly productKey: string;
  /** `c_ClaveUnidad`, one of `RETAIL_UNIT_KEYS`. */
  readonly unitKey: RetailUnitKey;
  /**
   * IVA treatment. Many basic foods are 0 %, most other goods 16 %; some are exempt. `none` is for
   * goods not subject to IVA at all (`ObjetoImp 01`).
   */
  readonly iva: 'rate-16' | 'rate-0' | 'exempt' | 'none';
  /** IEPS rate in parts per million (e.g. 80_000 for 8 %), or `null` when IEPS does not apply. */
  readonly iepsRatePpm: RatePpm | null;
}

/**
 * The `c_ClaveUnidad` keys a store selling packaged and weighed goods needs. Pinned on purpose: the
 * full SAT catalog has thousands of keys and a shorter list prevents typos on a phone.
 */
export const RETAIL_UNIT_KEYS = ['H87', 'KGM', 'GRM', 'LTR', 'MLT', 'XBX', 'XPK', 'E48'] as const;
export type RetailUnitKey = (typeof RETAIL_UNIT_KEYS)[number];

/** Generic product key SAT tolerates but asks not to use systematically. */
export const GENERIC_PRODUCT_KEY = '01010101';

export type TaxProfileError =
  'invalid-product-key' | 'invalid-unit-key' | 'invalid-ieps-rate' | 'ieps-without-iva';

export function createTaxProfile(input: {
  readonly productKey: string;
  readonly unitKey: string;
  readonly iva: TaxProfile['iva'];
  readonly iepsRatePpm?: RatePpm | null;
}): Result<TaxProfile, TaxProfileError> {
  const productKey = input.productKey.trim();
  if (!/^\d{8}$/.test(productKey)) return err('invalid-product-key');
  const unitKey = input.unitKey.trim().toUpperCase();
  if (!isRetailUnitKey(unitKey)) return err('invalid-unit-key');
  const ieps = input.iepsRatePpm ?? null;
  if (ieps !== null && (!isValidRatePpm(ieps) || ieps === 0)) return err('invalid-ieps-rate');
  // A good outside IVA (`ObjetoImp 01`) carries no taxes at all on the CFDI.
  if (ieps !== null && input.iva === 'none') return err('ieps-without-iva');
  return ok({ productKey, unitKey, iva: input.iva, iepsRatePpm: ieps });
}

function isRetailUnitKey(value: string): value is RetailUnitKey {
  return (RETAIL_UNIT_KEYS as readonly string[]).includes(value);
}

/** One tax of a line, in the shape the CFDI needs (`Traslado`). */
export interface LineTax {
  readonly tax: 'IVA' | 'IEPS';
  readonly factor: 'Tasa' | 'Exento';
  readonly ratePpm: RatePpm;
  readonly base: Money;
  readonly amount: Money;
}

export interface TaxSplit {
  /** Amount before taxes (`Importe`). */
  readonly base: Money;
  readonly taxes: readonly LineTax[];
  /** `ObjetoImp`: `01` not subject, `02` subject with taxes broken down. */
  readonly taxObject: '01' | '02';
  /**
   * `gross − (base + taxes)`: 0 almost always; ±1 centavo when no whole-centavo base makes
   * `base + round(base × rates)` land exactly on the shelf price. The CFDI adapter absorbs it with
   * more decimals (#134); the domain reports it instead of hiding it.
   */
  readonly roundingDifference: number;
}

/**
 * Splits a shelf amount, which already includes taxes, into the CFDI base and its taxes. Every tax
 * applies to the same base (ADR-0013 consequences). Chooses the whole-centavo base whose rebuilt
 * gross is closest to the shelf amount, preferring an exact match.
 */
export function splitTaxIncluded(gross: Money, profile: TaxProfile): TaxSplit {
  if (profile.iva === 'none') return { base: gross, taxes: [], taxObject: '01', roundingDifference: 0 };

  const ivaRate = profile.iva === 'rate-16' ? IVA_GENERAL_PPM : IVA_ZERO_PPM;
  const taxRate = (profile.iva === 'exempt' ? 0 : ivaRate) + (profile.iepsRatePpm ?? 0);
  const estimate = Math.round((gross.centavos * 1_000_000) / (1_000_000 + taxRate));

  let best: { base: Money; taxes: LineTax[]; difference: number } | null = null;
  for (const candidate of [estimate, estimate - 1, estimate + 1]) {
    if (candidate < 0 || candidate > gross.centavos) continue;
    const base = Money.of(candidate);
    const taxes = buildTaxes(base, profile, ivaRate);
    const rebuilt = Money.sum([base, ...taxes.map((tax) => tax.amount)]);
    const difference = gross.centavos - rebuilt.centavos;
    if (best === null || Math.abs(difference) < Math.abs(best.difference)) best = { base, taxes, difference };
    if (difference === 0) break;
  }
  if (best === null) throw new Error('unreachable: the estimate is always a valid candidate');
  return { base: best.base, taxes: best.taxes, taxObject: '02', roundingDifference: best.difference };
}

function buildTaxes(base: Money, profile: TaxProfile, ivaRate: RatePpm): LineTax[] {
  const taxes: LineTax[] = [];
  if (profile.iepsRatePpm !== null) {
    taxes.push({
      tax: 'IEPS',
      factor: 'Tasa',
      ratePpm: profile.iepsRatePpm,
      base,
      amount: taxOn(base, profile.iepsRatePpm),
    });
  }
  taxes.push(
    profile.iva === 'exempt'
      ? { tax: 'IVA', factor: 'Exento', ratePpm: 0, base, amount: Money.ZERO }
      : { tax: 'IVA', factor: 'Tasa', ratePpm: ivaRate, base, amount: taxOn(base, ivaRate) },
  );
  return taxes;
}
