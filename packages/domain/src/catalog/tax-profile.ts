import { IVA_GENERAL_PPM, IVA_ZERO_PPM, taxOn, type RatePpm } from '../invoicing/fiscal-identity.js';
import { Money } from '../money/money.js';
import { err, ok, type Result } from '../shared/result.js';

/**
 * Tax data a product needs to appear on a CFDI 4.0 (#123, ADR-0013). Missing until the merchant
 * confirms it: Al Tiro may suggest defaults, but never invoices a product with unconfirmed data,
 * because a wrong rate becomes a wrong CFDI under the merchant's RFC (#120, risk 3).
 *
 * **IVA only.** IEPS is not modelled yet: the IVA base includes IEPS (art. 12 LIVA), rates of 100 %
 * or more break the one-centavo rounding bound, and whether a reseller breaks IEPS out at all is an
 * open question (#137, #128). Border-region IVA (8 %) is not modelled either.
 */
export interface TaxProfile {
  /**
   * `c_ClaveProdServ`, 8 digits. Only the shape is checked here; whether the key exists in SAT's
   * catalog is checked by the PAC at stamp time (full catalog validation: #135).
   */
  readonly productKey: string;
  /** `c_ClaveUnidad`, one of `RETAIL_UNIT_KEYS`. */
  readonly unitKey: RetailUnitKey;
  /**
   * IVA treatment. Many basic foods are 0 %, most other goods 16 %; some are exempt. `none` is for
   * goods not subject to IVA at all (`ObjetoImp 01`).
   */
  readonly iva: IvaTreatment;
}

export type IvaTreatment = 'rate-16' | 'rate-0' | 'exempt' | 'none';

const IVA_TREATMENTS: readonly IvaTreatment[] = ['rate-16', 'rate-0', 'exempt', 'none'];

/**
 * The `c_ClaveUnidad` keys a store selling packaged and weighed goods needs: piece, unit, kilogram,
 * gram, litre, millilitre, box and package. Pinned on purpose: the full SAT catalog has thousands
 * of keys and a short list prevents typos on a phone.
 */
export const RETAIL_UNIT_KEYS = ['H87', 'XUN', 'KGM', 'GRM', 'LTR', 'MLT', 'XBX', 'XPK'] as const;
export type RetailUnitKey = (typeof RETAIL_UNIT_KEYS)[number];

export type TaxProfileError = 'invalid-product-key' | 'invalid-unit-key' | 'invalid-iva';

export function createTaxProfile(input: {
  readonly productKey: string;
  readonly unitKey: string;
  readonly iva: string;
}): Result<TaxProfile, TaxProfileError> {
  const productKey = input.productKey.trim();
  if (!/^\d{8}$/.test(productKey)) return err('invalid-product-key');
  const unitKey = input.unitKey.trim().toUpperCase();
  if (!isRetailUnitKey(unitKey)) return err('invalid-unit-key');
  if (!isIvaTreatment(input.iva)) return err('invalid-iva');
  return ok({ productKey, unitKey, iva: input.iva });
}

function isRetailUnitKey(value: string): value is RetailUnitKey {
  return (RETAIL_UNIT_KEYS as readonly string[]).includes(value);
}

function isIvaTreatment(value: string): value is IvaTreatment {
  return (IVA_TREATMENTS as readonly string[]).includes(value);
}

/** One tax of a line, in the shape the CFDI needs (`Traslado`). */
export interface LineTax {
  readonly tax: 'IVA';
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
   * `gross − (base + taxes)`: 0 for most prices, ±1 centavo when no whole-centavo base makes
   * `base + round(base × 16 %)` land exactly on the shelf price (about 14 % of prices). The CFDI
   * adapter absorbs it with more decimals (#134); the domain reports it instead of hiding it.
   */
  readonly roundingDifference: number;
}

/**
 * Splits a shelf amount, which already includes IVA, into the CFDI base and its IVA. Chooses the
 * whole-centavo base whose rebuilt gross is closest to the shelf amount, preferring an exact match.
 * With one rate below 100 % the rebuilt gross moves by one or two centavos per base centavo, so the
 * best of the three candidates around `gross / (1 + rate)` is never more than one centavo off.
 */
export function splitTaxIncluded(gross: Money, profile: TaxProfile): TaxSplit {
  switch (profile.iva) {
    case 'none':
      return { base: gross, taxes: [], taxObject: '01', roundingDifference: 0 };
    case 'exempt':
      return {
        base: gross,
        taxes: [{ tax: 'IVA', factor: 'Exento', ratePpm: 0, base: gross, amount: Money.ZERO }],
        taxObject: '02',
        roundingDifference: 0,
      };
    case 'rate-0':
      return {
        base: gross,
        taxes: [{ tax: 'IVA', factor: 'Tasa', ratePpm: IVA_ZERO_PPM, base: gross, amount: Money.ZERO }],
        taxObject: '02',
        roundingDifference: 0,
      };
    case 'rate-16':
      return splitAtRate(gross, IVA_GENERAL_PPM);
    default:
      // Stored snapshots are not re-validated on load: an unknown value must fail loudly, never be
      // invoiced at some default rate.
      throw new Error(`Unknown IVA treatment: ${String(profile.iva satisfies never)}`);
  }
}

function splitAtRate(gross: Money, ratePpm: RatePpm): TaxSplit {
  const estimate = Math.round((gross.centavos * 1_000_000) / (1_000_000 + ratePpm));
  let best: { base: Money; amount: Money; difference: number } | null = null;
  for (const candidate of [estimate, estimate - 1, estimate + 1]) {
    if (candidate < 0 || candidate > gross.centavos) continue;
    const base = Money.of(candidate);
    const amount = taxOn(base, ratePpm);
    const difference = gross.centavos - base.centavos - amount.centavos;
    if (best === null || Math.abs(difference) < Math.abs(best.difference))
      best = { base, amount, difference };
    if (difference === 0) break;
  }
  if (best === null) throw new Error('unreachable: the estimate is always a valid candidate');
  return {
    base: best.base,
    taxes: [{ tax: 'IVA', factor: 'Tasa', ratePpm, base: best.base, amount: best.amount }],
    taxObject: '02',
    roundingDifference: best.difference,
  };
}
