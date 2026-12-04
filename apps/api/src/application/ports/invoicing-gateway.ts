import {
  Money,
  isGenericRfc,
  isValidPostalCode,
  isValidRatePpm,
  isValidRfc,
  taxOn,
  type MexicanTimeZone,
  type RatePpm,
  type Result,
  type StoreId,
} from '@al-tiro/domain';

/**
 * Port: an authorized PAC (Proveedor Autorizado de Certificación) that seals CFDI 4.0 with the
 * merchant's CSD and stamps them (#121, ADR-0013). The merchant is always the issuer; Al Tiro never
 * stamps and never invoices in its own name. Implemented by `FakeInvoicingGateway` (in-memory) and,
 * once a provider is chosen, by a PAC adapter (#132).
 *
 * Contract (verified for every adapter by `apps/api/test/contracts/invoicing-gateway.contract.ts`):
 * - Adapters validate drafts with `checkCfdiDraft` before calling the provider and answer
 *   `invalid-draft` when it fails.
 * - Everything is scoped by store (AGENTS.md §2.10): a CSD is registered for one store, a draft is
 *   stamped only with the CSD its own store registered (same RFC), and `cancel`/`status` only see the
 *   CFDI of the store that asks; another store's UUID is `not-found`.
 * - `issue` is idempotent per `(draft.storeId, draft.invoiceId)`: retrying returns the same UUID and
 *   never stamps a second CFDI, even when the retried draft differs (the first one wins).
 * - Money is integer centavos everywhere on this port; adapters convert to the CFDI decimal format
 *   and apply the Anexo 20 rounding rules internally.
 * - A receiver that does not match the SAT registry is `receiver-mismatch`, with the field when the
 *   provider says which one.
 * - `cancel` follows SAT's rules: motive `01` needs the replacing UUID (sent to the PAC as
 *   `FolioSustitucion`); for motive `04` the port also requires the reissued global invoice, as our own
 *   check that the procedure ran in order, but a real adapter must **not** send it to the PAC (SAT only
 *   takes a substitution folio for `01`). A CFDI cannot replace itself. A CFDI whose cancellation needs
 *   the receiver's acceptance answers `pending-acceptance`; `status` reports the final outcome later.
 * - RFCs are compared normalised (`normalizeRfc`); real adapters send them normalised.
 * - Network failures map to `provider-unavailable` or `timeout`; they never throw.
 * - Nothing on this port is logged: drafts carry personal data (RFC, name, postal code).
 */
export interface InvoicingGateway {
  /** Hands the merchant's CSD to the PAC. Al Tiro keeps only what this returns, never the key. */
  registerIssuer(input: RegisterIssuer): Promise<Result<IssuerRegistration, RegisterIssuerError>>;
  issue(draft: CfdiDraft): Promise<Result<StampedCfdi, IssueError>>;
  cancel(input: CancelCfdi): Promise<Result<CancellationOutcome, CancelError>>;
  status(storeId: StoreId, uuid: string): Promise<Result<CfdiStatus, StatusError>>;
}

/** The merchant as issuer. `postalCode` is the CFDI `LugarExpedicion` of the store. */
export interface CfdiIssuer {
  readonly rfc: string;
  /** Name or razón social exactly as registered at SAT. */
  readonly name: string;
  /** `c_RegimenFiscal` key, e.g. `626` (RESICO), `601` (general de ley personas morales). */
  readonly regime: string;
  readonly postalCode: string;
}

export interface RegisterIssuer {
  readonly storeId: StoreId;
  readonly issuer: CfdiIssuer;
  /** DER bytes of the `.cer` file. */
  readonly certificate: Uint8Array;
  /** DER bytes of the encrypted `.key` file. */
  readonly privateKey: Uint8Array;
  readonly password: string;
}

export interface IssuerRegistration {
  /** The CSD's serial number (`NoCertificado`). */
  readonly certificateNumber: string;
  readonly rfc: string;
  readonly validFrom: Date;
  readonly validUntil: Date;
}

/**
 * - `csd-invalid`: the files are not a CSD, the password is wrong or the key does not match the
 *   certificate.
 * - `csd-rfc-mismatch`: the CSD belongs to another RFC than the issuer profile.
 * - `csd-expired` / `csd-revoked`: SAT will not accept seals made with it.
 */
export type RegisterIssuerError =
  | 'invalid-issuer'
  | 'csd-invalid'
  | 'csd-rfc-mismatch'
  | 'csd-expired'
  | 'csd-revoked'
  | 'provider-unavailable'
  | 'timeout';

/** A named receiver, or the general public of a global invoice (rule 2.7.1.21). */
export type CfdiReceiver =
  | {
      readonly kind: 'named';
      readonly rfc: string;
      readonly name: string;
      readonly regime: string;
      /** Postal code of the receiver's fiscal address. */
      readonly postalCode: string;
      /** `c_UsoCFDI` key, e.g. `G03` (gastos en general). */
      readonly cfdiUse: string;
    }
  | {
      readonly kind: 'public-general';
      /** `InformacionGlobal`: `01` daily, `02` weekly, `03` biweekly, `04` monthly, `05` bimonthly. */
      readonly periodicity: '01' | '02' | '03' | '04' | '05';
      /** `c_Meses` key of the period, `01`–`18`. */
      readonly months: string;
      readonly year: number;
    };

export interface CfdiTax {
  readonly tax: 'IVA' | 'IEPS';
  /** `Exento` carries no rate and no amount. */
  readonly factor: 'Tasa' | 'Exento';
  /** Parts per million (IVA 16 % = 160_000). Ignored when `Exento`. */
  readonly ratePpm: RatePpm;
  readonly base: Money;
  /** Tax amount; zero when `Exento`. */
  readonly amount: Money;
}

export interface CfdiLine {
  /** `c_ClaveProdServ`, 8 digits. */
  readonly productKey: string;
  /** `c_ClaveUnidad`, e.g. `H87` (pieza), `KGM` (kilogramo). */
  readonly unitKey: string;
  readonly description: string;
  /** Our own identifier (receipt line or product id), the `NoIdentificacion`. */
  readonly identifier: string | null;
  /** Quantity in thousandths, so 0.250 kg is 250 and 3 pieces is 3_000. */
  readonly quantityMilli: number;
  /** `Importe`: the line amount before taxes. */
  readonly base: Money;
  /** `ObjetoImp`: `01` not subject, `02` subject, `03` subject but not broken down. */
  readonly taxObject: '01' | '02' | '03';
  readonly taxes: readonly CfdiTax[];
}

/** `TipoRelacion` with the related UUIDs (e.g. `04` substitution of a previous CFDI). */
export interface CfdiRelation {
  readonly type: '01' | '04' | '07';
  readonly uuids: readonly string[];
}

export interface CfdiDraft {
  /** Our id for this invoice. The idempotency key of `issue`. */
  readonly invoiceId: string;
  readonly storeId: StoreId;
  readonly issuer: CfdiIssuer;
  readonly receiver: CfdiReceiver;
  readonly series: string | null;
  readonly folio: string;
  readonly issuedAt: Date;
  /**
   * The store's local time zone (#146, #153). CFDI `Fecha` is the local time of the place of
   * issue, so a real PAC (#132) sends it in this zone. Optional so drafts built before the zone
   * existed keep the previous behaviour (`America/Mexico_City`); new drafts set it from the
   * invoice's period.
   */
  readonly timeZone?: MexicanTimeZone;
  /** `c_FormaPago`: CoDi settles over SPEI, so `03` (transferencia electrónica de fondos). */
  readonly paymentForm: string;
  /** `PUE`: paid in a single payment, the only method a paid receipt can have. */
  readonly paymentMethod: 'PUE';
  readonly lines: readonly CfdiLine[];
  readonly relation: CfdiRelation | null;
}

export interface StampedCfdi {
  /** Folio fiscal assigned at stamping. */
  readonly uuid: string;
  readonly stampedAt: Date;
  readonly subtotal: Money;
  readonly total: Money;
  /** The stamped XML, as the receiver must get it (art. 29 CFF). */
  readonly xml: string;
  /** Printed representation; `null` when the provider does not render one. */
  readonly pdf: Uint8Array | null;
}

export type ReceiverField = 'rfc' | 'name' | 'regime' | 'postalCode' | 'cfdiUse';

export type IssueError =
  | 'invalid-draft'
  | `receiver-mismatch:${ReceiverField}`
  | 'receiver-mismatch'
  | 'issuer-not-registered'
  | 'csd-expired'
  | 'provider-rejected'
  | 'provider-unavailable'
  | 'timeout';

/** SAT cancellation motives (2022 onwards). */
export type CancellationMotive = '01' | '02' | '03' | '04';

export interface CancelCfdi {
  /** The store asking; only its own CFDI can be cancelled. */
  readonly storeId: StoreId;
  readonly uuid: string;
  readonly motive: CancellationMotive;
  /**
   * Required for `01` (the CFDI that replaces this one, sent to the PAC) and `04` (the reissued global
   * invoice, checked by the port only). Must be another CFDI of the same store.
   */
  readonly replacementUuid: string | null;
}

export type CancellationOutcome = 'cancelled' | 'pending-acceptance';

export type CancelError =
  | 'not-found'
  | 'already-cancelled'
  | 'replacement-required'
  | 'deadline-passed'
  | 'provider-rejected'
  | 'provider-unavailable'
  | 'timeout';

export interface CfdiStatus {
  readonly uuid: string;
  readonly state: 'active' | 'cancellation-pending' | 'cancelled' | 'cancellation-rejected';
  readonly total: Money;
}

export type StatusError = 'not-found' | 'provider-unavailable' | 'timeout';

/** Above this total, cancelling after 24 h needs the receiver's acceptance (rule 2.7.1.35). */
export const CANCELLATION_WITHOUT_ACCEPTANCE_MAX = Money.of(100_000);
export const CANCELLATION_WITHOUT_ACCEPTANCE_WINDOW_MS = 24 * 60 * 60 * 1_000;

const KEY_PATTERNS = {
  productKey: /^\d{8}$/,
  unitKey: /^[A-Z0-9]{1,3}$/,
  regime: /^\d{3}$/,
  cfdiUse: /^[A-Z]\d{2}$/,
  paymentForm: /^\d{2}$/,
  months: /^(0[1-9]|1[0-8])$/,
} as const;

const DESCRIPTION_MAX = 1_000;

export type DraftProblem =
  | 'issuer'
  | 'receiver'
  | 'lines'
  | 'line-keys'
  | 'line-quantity'
  | 'line-taxes'
  | 'folio'
  | 'payment-form'
  | 'relation';

/** Subtotal (sum of line bases) and total (subtotal plus every tax amount) of a draft. */
export function cfdiTotals(draft: CfdiDraft): { subtotal: Money; total: Money } {
  const subtotal = Money.sum(draft.lines.map((line) => line.base));
  const taxes = Money.sum(draft.lines.flatMap((line) => line.taxes.map((tax) => tax.amount)));
  return { subtotal, total: subtotal.add(taxes) };
}

/** The issuer must be a real (non-generic) RFC with its name, régimen and place-of-issue CP. */
export function isValidCfdiIssuer(issuer: CfdiIssuer): boolean {
  return (
    isValidRfc(issuer.rfc) &&
    !isGenericRfc(issuer.rfc) &&
    issuer.name.trim().length > 0 &&
    KEY_PATTERNS.regime.test(issuer.regime) &&
    isValidPostalCode(issuer.postalCode)
  );
}

/**
 * Shared draft rules, so every adapter rejects the same drafts (part of the contract). Returns the
 * first problem found, or `null` when the draft is well-formed. Registry checks (does the RFC exist,
 * does the name match) are the PAC's job, not this function's.
 */
export function checkCfdiDraft(draft: CfdiDraft): DraftProblem | null {
  const { issuer, receiver } = draft;
  if (!isValidCfdiIssuer(issuer)) return 'issuer';

  if (receiver.kind === 'named') {
    if (
      !isValidRfc(receiver.rfc) ||
      receiver.name.trim().length === 0 ||
      !KEY_PATTERNS.regime.test(receiver.regime) ||
      !isValidPostalCode(receiver.postalCode) ||
      !KEY_PATTERNS.cfdiUse.test(receiver.cfdiUse)
    )
      return 'receiver';
  } else if (
    !KEY_PATTERNS.months.test(receiver.months) ||
    !Number.isInteger(receiver.year) ||
    receiver.year < 2022
  ) {
    return 'receiver';
  }

  if (draft.lines.length === 0) return 'lines';
  for (const line of draft.lines) {
    if (
      !KEY_PATTERNS.productKey.test(line.productKey) ||
      !KEY_PATTERNS.unitKey.test(line.unitKey) ||
      line.description.trim().length === 0 ||
      line.description.length > DESCRIPTION_MAX
    )
      return 'line-keys';
    if (!Number.isInteger(line.quantityMilli) || line.quantityMilli <= 0) return 'line-quantity';
    if (!lineTaxesAreConsistent(line)) return 'line-taxes';
  }

  if (draft.folio.trim().length === 0) return 'folio';
  if (!KEY_PATTERNS.paymentForm.test(draft.paymentForm)) return 'payment-form';
  if (draft.relation !== null && draft.relation.uuids.length === 0) return 'relation';
  return null;
}

/**
 * `ObjetoImp 02` needs at least one tax; `01` and `03` carry none. Every tax applies to the whole
 * line base, and its amount is the rounded product of base and rate (zero when exempt).
 */
function lineTaxesAreConsistent(line: CfdiLine): boolean {
  if (line.taxObject !== '02') return line.taxes.length === 0;
  if (line.taxes.length === 0) return false;
  return line.taxes.every((tax) => {
    if (!tax.base.equals(line.base)) return false;
    if (tax.factor === 'Exento') return tax.amount.isZero();
    return isValidRatePpm(tax.ratePpm) && tax.amount.equals(taxOn(tax.base, tax.ratePpm));
  });
}
