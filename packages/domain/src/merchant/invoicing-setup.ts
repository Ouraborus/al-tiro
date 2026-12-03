import { isGenericRfc, isValidPostalCode, isValidRfc, normalizeRfc } from '../invoicing/fiscal-identity.js';
import { DEFAULT_TIME_ZONE, type MexicanTimeZone } from '../shared/mexican-time-zone.js';
import { err, ok, type Result } from '../shared/result.js';

/** The merchant as CFDI issuer for one store (#122). `postalCode` is the store's `LugarExpedicion`. */
export interface InvoicingIssuer {
  readonly rfc: string;
  /** Name or razón social exactly as registered at SAT (CFDI 4.0 validates it). */
  readonly name: string;
  /** `c_RegimenFiscal` key, 3 digits. */
  readonly regime: string;
  readonly postalCode: string;
}

/**
 * Who issues the CFDI for the sales Al Tiro takes: Al Tiro (with the merchant's CSD) or the
 * merchant's other POS/ERP. Choosing explicitly prevents the same sale from appearing in two global
 * invoices (#120, risk 2).
 */
export type InvoicingMode = 'al-tiro' | 'external';

/** What Al Tiro keeps of the CSD after handing it to the PAC: never the key or its password. */
export interface InvoicingCertificate {
  readonly number: string;
  readonly rfc: string;
  readonly validFrom: Date;
  readonly validUntil: Date;
}

export interface InvoicingSetup {
  readonly issuer: InvoicingIssuer;
  readonly mode: InvoicingMode;
  readonly certificate: InvoicingCertificate | null;
  /**
   * Time zone of the place of issue (#146): global invoice periods and the CFDI's local time follow
   * it. Absent on setups saved before it existed, which means `DEFAULT_TIME_ZONE`.
   */
  readonly timeZone?: MexicanTimeZone;
  readonly updatedAt: Date;
}

/** The store's invoicing time zone, `America/Mexico_City` when none was chosen. */
export function invoicingTimeZone(setup: InvoicingSetup | null): MexicanTimeZone {
  return setup?.timeZone ?? DEFAULT_TIME_ZONE;
}

/**
 * - `not-configured`: no fiscal profile yet.
 * - `external`: another system invoices these sales; Al Tiro never calls the PAC for this store.
 * - `needs-certificate`: profile set, no CSD registered yet.
 * - `active`: Al Tiro can invoice.
 * - `certificate-not-yet-valid`: the CSD's validity starts later (rare: clock skew, or a CSD
 *   generated with a future start); invoicing starts on its own once it is valid.
 * - `certificate-expired`: the CSD expired; sales keep working, invoicing pauses.
 */
export type InvoicingState =
  | 'not-configured'
  | 'external'
  | 'needs-certificate'
  | 'active'
  | 'certificate-not-yet-valid'
  | 'certificate-expired';

export type InvoicingIssuerError =
  'invalid-rfc' | 'generic-rfc' | 'invalid-name' | 'invalid-regime' | 'invalid-postal-code';

export const MAX_ISSUER_NAME = 254;

/** Validates and normalises the issuer profile a merchant types. */
export function createInvoicingIssuer(input: InvoicingIssuer): Result<InvoicingIssuer, InvoicingIssuerError> {
  const rfc = normalizeRfc(input.rfc);
  if (!isValidRfc(rfc)) return err('invalid-rfc');
  if (isGenericRfc(rfc)) return err('generic-rfc');
  const name = input.name.trim().replace(/\s+/g, ' ');
  if (name.length === 0 || name.length > MAX_ISSUER_NAME) return err('invalid-name');
  const regime = input.regime.trim();
  if (!/^\d{3}$/.test(regime)) return err('invalid-regime');
  const postalCode = input.postalCode.trim();
  if (!isValidPostalCode(postalCode)) return err('invalid-postal-code');
  return ok({ rfc, name, regime, postalCode });
}

export function invoicingState(setup: InvoicingSetup | null, now: Date): InvoicingState {
  if (setup === null) return 'not-configured';
  if (setup.mode === 'external') return 'external';
  if (setup.certificate === null) return 'needs-certificate';
  if (setup.certificate.validUntil.getTime() <= now.getTime()) return 'certificate-expired';
  if (setup.certificate.validFrom.getTime() > now.getTime()) return 'certificate-not-yet-valid';
  return 'active';
}
