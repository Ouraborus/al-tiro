import {
  err,
  isGenericRfc,
  normalizeRfc,
  ok,
  type Clock,
  type IdGenerator,
  type Money,
  type Result,
  type StoreId,
} from '@al-tiro/domain';
import {
  CANCELLATION_WITHOUT_ACCEPTANCE_MAX,
  CANCELLATION_WITHOUT_ACCEPTANCE_WINDOW_MS,
  cfdiTotals,
  checkCfdiDraft,
  isValidCfdiIssuer,
  type CancelCfdi,
  type CancelError,
  type CancellationOutcome,
  type CfdiDraft,
  type CfdiStatus,
  type InvoicingGateway,
  type IssueError,
  type IssuerRegistration,
  type RegisterIssuer,
  type RegisterIssuerError,
  type StampedCfdi,
  type StatusError,
} from '../../application/ports/invoicing-gateway.js';

/** Password every fake CSD is created with. */
export const FAKE_CSD_PASSWORD = 'fake-csd-password';

/** What the fake SAT registry knows about a taxpayer, to simulate CFDI 4.0 receiver validation. */
export interface FakeTaxpayer {
  readonly name: string;
  readonly regime: string;
  readonly postalCode: string;
}

export interface FakeCsdFiles {
  readonly certificate: Uint8Array;
  readonly privateKey: Uint8Array;
  readonly password: string;
}

export interface FakeInvoicingGatewayOptions {
  readonly clock: Clock;
  readonly ids: IdGenerator;
}

type Operation = 'registerIssuer' | 'issue' | 'cancel' | 'status';
type TransientError = 'provider-unavailable' | 'timeout';

interface StampedRecord {
  readonly storeId: StoreId;
  readonly cfdi: StampedCfdi;
  readonly draft: CfdiDraft;
  state: CfdiStatus['state'];
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/**
 * In-memory PAC. First-class adapter (AGENTS.md §2.4): it enforces the same draft rules, CSD
 * checks, idempotency and SAT cancellation rules as a real provider, so use cases and the PWA can be
 * built and tested without credentials. It never contacts SAT.
 *
 * Fake CSDs are created with `FakeInvoicingGateway.csd(...)`. The fake SAT registry is empty by
 * default: receivers it does not know are accepted; `registerTaxpayer` makes it check one.
 */
export class FakeInvoicingGateway implements InvoicingGateway {
  /** CSD registrations by store: a store stamps only with the CSD it registered itself. */
  private readonly issuers = new Map<StoreId, IssuerRegistration>();
  private readonly taxpayers = new Map<string, FakeTaxpayer>();
  /** Idempotency, keyed by `storeId|invoiceId`. */
  private readonly byInvoiceId = new Map<string, StampedRecord>();
  private readonly byUuid = new Map<string, StampedRecord>();
  private readonly scriptedFailures = new Map<Operation, TransientError>();
  private stampCount = 0;

  constructor(private readonly options: FakeInvoicingGatewayOptions) {}

  /** Builds fake CSD files for an RFC, valid between the given dates. */
  static csd(rfc: string, validFrom: Date, validUntil: Date, serial = '30001000000500003416'): FakeCsdFiles {
    return {
      certificate: encoder.encode(
        ['FAKE-CSD', normalizeRfc(rfc), serial, validFrom.toISOString(), validUntil.toISOString()].join('|'),
      ),
      privateKey: encoder.encode(`FAKE-KEY|${serial}`),
      password: FAKE_CSD_PASSWORD,
    };
  }

  /** Scripts the fake SAT registry so receiver validation applies to this RFC. */
  registerTaxpayer(rfc: string, taxpayer: FakeTaxpayer): void {
    this.taxpayers.set(normalizeRfc(rfc), taxpayer);
  }

  /** Makes the next call of `operation` fail once with a transient error. */
  failNext(operation: Operation, error: TransientError): void {
    this.scriptedFailures.set(operation, error);
  }

  /** How many CFDI were actually stamped (idempotent retries do not count). */
  get stamped(): number {
    return this.stampCount;
  }

  /** Plays the receiver's answer to a cancellation that needed acceptance. */
  resolvePendingCancellation(uuid: string, accepted: boolean): void {
    // Test scripting: plays SAT and the receiver, so it is not scoped by store.
    const record = this.byUuid.get(uuid);
    if (!record || record.state !== 'cancellation-pending')
      throw new Error(`No pending cancellation for ${uuid}`);
    record.state = accepted ? 'cancelled' : 'cancellation-rejected';
  }

  async registerIssuer(input: RegisterIssuer): Promise<Result<IssuerRegistration, RegisterIssuerError>> {
    const failure = this.takeFailure('registerIssuer');
    if (failure) return err(failure);
    if (!isValidCfdiIssuer(input.issuer)) return err('invalid-issuer');

    const parts = decoder.decode(input.certificate).split('|');
    const keyParts = decoder.decode(input.privateKey).split('|');
    if (parts.length !== 5 || parts[0] !== 'FAKE-CSD' || keyParts[0] !== 'FAKE-KEY')
      return err('csd-invalid');
    const [, rfc = '', serial = '', from = '', until = ''] = parts;
    if (keyParts[1] !== serial || input.password !== FAKE_CSD_PASSWORD) return err('csd-invalid');
    if (rfc !== normalizeRfc(input.issuer.rfc)) return err('csd-rfc-mismatch');

    const validFrom = new Date(from);
    const validUntil = new Date(until);
    if (Number.isNaN(validFrom.getTime()) || Number.isNaN(validUntil.getTime())) return err('csd-invalid');
    if (validUntil.getTime() <= this.options.clock.now().getTime()) return err('csd-expired');

    const registration: IssuerRegistration = { certificateNumber: serial, rfc, validFrom, validUntil };
    this.issuers.set(input.storeId, registration);
    return ok(registration);
  }

  async issue(draft: CfdiDraft): Promise<Result<StampedCfdi, IssueError>> {
    const failure = this.takeFailure('issue');
    if (failure) return err(failure);

    const key = `${draft.storeId}|${draft.invoiceId}`;
    const existing = this.byInvoiceId.get(key);
    if (existing) return ok(existing.cfdi);

    if (checkCfdiDraft(draft) !== null) return err('invalid-draft');
    const registration = this.issuers.get(draft.storeId);
    if (!registration || registration.rfc !== normalizeRfc(draft.issuer.rfc))
      return err('issuer-not-registered');
    if (registration.validUntil.getTime() <= draft.issuedAt.getTime()) return err('csd-expired');

    const mismatch = this.receiverMismatch(draft);
    if (mismatch) return err(mismatch);
    if (
      draft.relation &&
      draft.relation.uuids.some((uuid) => this.byUuid.get(uuid)?.storeId !== draft.storeId)
    )
      return err('provider-rejected');

    this.stampCount += 1;
    const uuid = fakeUuid(this.options.ids.next(), this.stampCount);
    const { subtotal, total } = cfdiTotals(draft);
    const cfdi: StampedCfdi = {
      uuid,
      stampedAt: this.options.clock.now(),
      subtotal,
      total,
      xml: fakeXml(draft, uuid, subtotal, total),
      pdf: null,
    };
    const record: StampedRecord = { storeId: draft.storeId, cfdi, draft, state: 'active' };
    this.byInvoiceId.set(key, record);
    this.byUuid.set(uuid, record);
    return ok(cfdi);
  }

  async cancel(input: CancelCfdi): Promise<Result<CancellationOutcome, CancelError>> {
    const failure = this.takeFailure('cancel');
    if (failure) return err(failure);

    const record = this.byUuid.get(input.uuid);
    if (!record || record.storeId !== input.storeId) return err('not-found');
    if (record.state === 'cancelled' || record.state === 'cancellation-pending')
      return err('already-cancelled');

    const needsReplacement = input.motive === '01' || input.motive === '04';
    const replacement = input.replacementUuid === null ? undefined : this.byUuid.get(input.replacementUuid);
    if (
      needsReplacement &&
      (replacement === undefined || replacement === record || replacement.storeId !== input.storeId)
    )
      return err('replacement-required');

    const now = this.options.clock.now();
    if (now.getTime() > cancellationDeadline(record.draft).getTime()) return err('deadline-passed');

    const withoutAcceptance =
      record.draft.receiver.kind === 'public-general' ||
      isGenericRfc(record.draft.receiver.rfc) ||
      record.cfdi.total.centavos <= CANCELLATION_WITHOUT_ACCEPTANCE_MAX.centavos ||
      now.getTime() - record.cfdi.stampedAt.getTime() <= CANCELLATION_WITHOUT_ACCEPTANCE_WINDOW_MS;
    record.state = withoutAcceptance ? 'cancelled' : 'cancellation-pending';
    return ok(withoutAcceptance ? 'cancelled' : 'pending-acceptance');
  }

  async status(storeId: StoreId, uuid: string): Promise<Result<CfdiStatus, StatusError>> {
    const failure = this.takeFailure('status');
    if (failure) return err(failure);
    const record = this.byUuid.get(uuid);
    if (!record || record.storeId !== storeId) return err('not-found');
    return ok({ uuid, state: record.state, total: record.cfdi.total });
  }

  private receiverMismatch(draft: CfdiDraft): IssueError | null {
    const receiver = draft.receiver;
    if (receiver.kind !== 'named') return null;
    const known = this.taxpayers.get(normalizeRfc(receiver.rfc));
    if (!known) return null;
    if (normalizeName(known.name) !== normalizeName(receiver.name)) return 'receiver-mismatch:name';
    if (known.regime !== receiver.regime) return 'receiver-mismatch:regime';
    if (known.postalCode !== receiver.postalCode) return 'receiver-mismatch:postalCode';
    return null;
  }

  private takeFailure(operation: Operation): TransientError | null {
    const failure = this.scriptedFailures.get(operation) ?? null;
    this.scriptedFailures.delete(operation);
    return failure;
  }
}

/** Mexico City has no daylight saving time since 2022: UTC−6 all year. */
const MEXICO_CITY_OFFSET_MS = 6 * 60 * 60 * 1_000;

/**
 * Last instant a CFDI can be cancelled: the end of the month the annual ISR return of its fiscal
 * year is due (art. 29-A CFF), in Mexico City time. Personas morales (12-character RFC) file by
 * March 31, personas físicas by April 30. The fiscal year is the issue date in Mexico City time.
 */
export function cancellationDeadline(draft: CfdiDraft): Date {
  const localIssue = new Date(draft.issuedAt.getTime() - MEXICO_CITY_OFFSET_MS);
  const year = localIssue.getUTCFullYear() + 1;
  const isMoral = normalizeRfc(draft.issuer.rfc).length === 12;
  return new Date(Date.UTC(year, isMoral ? 3 : 4, 1) + MEXICO_CITY_OFFSET_MS - 1);
}

function normalizeName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toUpperCase();
}

/** A UUID-shaped folio fiscal, unique per stamp and stable in tests. */
function fakeUuid(seed: string, counter: number): string {
  const hex = Array.from(encoder.encode(seed), (byte) => byte.toString(16).padStart(2, '0'))
    .join('')
    .slice(0, 8)
    .padEnd(8, '0');
  return `${hex}-0000-4000-8000-${counter.toString(16).padStart(12, '0')}`;
}

/** A minimal, clearly fake XML: enough for downloads and tests, never valid before SAT. */
function fakeXml(draft: CfdiDraft, uuid: string, subtotal: Money, total: Money): string {
  const pesos = (money: Money) =>
    `${Math.trunc(money.centavos / 100)}.${String(money.centavos % 100).padStart(2, '0')}`;
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<!-- FAKE CFDI generated by FakeInvoicingGateway: no fiscal validity -->`,
    `<cfdi:Comprobante Version="4.0" Folio="${escapeXml(draft.folio)}" SubTotal="${pesos(subtotal)}" Total="${pesos(total)}">`,
    `  <tfd:TimbreFiscalDigital UUID="${uuid}"/>`,
    '</cfdi:Comprobante>',
  ].join('\n');
}

function escapeXml(value: string): string {
  return value.replace(/[<>&"']/g, (char) => `&#${char.charCodeAt(0)};`);
}
