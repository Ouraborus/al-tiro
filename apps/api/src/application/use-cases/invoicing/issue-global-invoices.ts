import {
  GLOBAL_CONCEPT_DESCRIPTION,
  GLOBAL_CONCEPT_PRODUCT_KEY,
  GLOBAL_CONCEPT_UNIT_KEY,
  GLOBAL_PERIODICITY_CODES,
  Money,
  buildGlobalInvoice,
  globalInvoiceDeadline,
  globalPeriodContaining,
  globalPeriodMonthsKey,
  invoicingState,
  lastClosedGlobalPeriod,
  invoicingTimeZone,
  DEFAULT_TIME_ZONE,
  previousGlobalPeriod,
  productsWithoutTaxData,
  type Clock,
  type GlobalInvoiceDraft,
  type GlobalPeriod,
  type GlobalPeriodicity,
  type ProductId,
  type Receipt,
  type ReceiptId,
  type Store,
  type StoreId,
  type TaxProfile,
} from '@al-tiro/domain';
import type { CfdiDraft, InvoicingGateway, IssueError } from '../../ports/invoicing-gateway.js';
import type { JobLease } from '../../ports/job-lease.js';
import type { Logger } from '../../ports/logger.js';
import type { CatalogRepository } from '../../ports/repositories/catalog-repository.js';
import type {
  GlobalInvoiceBlockReason,
  GlobalInvoiceRecord,
  GlobalInvoiceRepository,
} from '../../ports/repositories/global-invoice-repository.js';
import type { ReceiptRepository } from '../../ports/repositories/receipt-repository.js';
import type { StoreRepository } from '../../ports/repositories/store-repository.js';

/** Alert when a period is still not stamped this long before its deadline (#125). */
export const GLOBAL_INVOICE_ALERT_BEFORE_MS = 6 * 60 * 60 * 1_000;
/** How long one instance may hold a period before another may take over. */
export const GLOBAL_INVOICE_LEASE_MS = 5 * 60 * 1_000;
/**
 * Closed periods looked at on every run, newest first. Covers an API that was down for several
 * days: a period nobody tried yet has no record, so it would otherwise never be looked at.
 */
export const GLOBAL_INVOICE_LOOKBACK_PERIODS = 7;
/**
 * Consecutive outage answers (`provider-unavailable`, `timeout`) after which a run stops calling
 * the PAC. The remaining periods are retried next run; their alerts still fire.
 */
export const GLOBAL_INVOICE_CIRCUIT_BREAKER = 3;
/** Every store invoices daily until the periodicity setting exists (#139). */
export const DEFAULT_GLOBAL_PERIODICITY: GlobalPeriodicity = 'daily';
/** Series of global CFDI, so their folios never collide with nominative ones. */
export const GLOBAL_INVOICE_SERIES = 'G';
/** CoDi settles over SPEI: `c_FormaPago 03`, transferencia electrónica de fondos. */
const PAYMENT_FORM_TRANSFER = '03';

export interface IssueGlobalInvoicesDependencies {
  readonly stores: StoreRepository;
  readonly receipts: ReceiptRepository;
  readonly catalog: CatalogRepository;
  readonly globalInvoices: GlobalInvoiceRepository;
  readonly leases: JobLease;
  readonly invoicing: InvoicingGateway;
  readonly clock: Clock;
  /** Identifies this API instance in leases. */
  readonly instanceId: string;
  /**
   * Receipts already covered by a nominative CFDI. Nominative invoices arrive with #124; until then
   * no receipt has one. #124 must refuse a nominative CFDI for a receipt in the `frozenReceiptIds`
   * of an unfinished global invoice (see `IssueGlobalInvoices`).
   */
  readonly nominativelyInvoiced?: (
    storeId: StoreId,
    receiptIds: readonly ReceiptId[],
  ) => Promise<ReadonlySet<ReceiptId>>;
  readonly logger?: Logger;
}

export interface GlobalInvoiceRunCounts {
  readonly stamped: number;
  readonly pending: number;
  readonly blocked: number;
  /** Periods still not stamped within `GLOBAL_INVOICE_ALERT_BEFORE_MS` of their deadline. */
  readonly atRisk: number;
}

type Outcome = 'stamped' | 'pending' | 'blocked' | 'empty' | 'skipped';

interface Attempt {
  readonly store: Store;
  readonly period: GlobalPeriod;
  readonly existing: GlobalInvoiceRecord | null;
  readonly now: Date;
  /** The draft handed to the PAC, once one was; kept so a crash afterwards freezes its receipts. */
  sentDraft: GlobalInvoiceDraft | null;
}

type Built = GlobalInvoiceDraft | { readonly missingTaxData: number } | 'nothing-to-invoice';

/**
 * Stamps every store's global invoice to the general public (rule 2.7.1.21, #125, ADR-0013). Runs
 * from the hourly maintenance: for each store that Al Tiro invoices, it handles the last
 * `GLOBAL_INVOICE_LOOKBACK_PERIODS` closed periods plus every earlier one still `pending` or
 * `blocked`. A period already `stamped` or `empty` is skipped with one lookup.
 *
 * **Idempotent, and safe on several instances.** A lease per `(store, period)` keeps two instances
 * off the same period; the record is re-read under the lease; and the PAC call is idempotent per
 * `(storeId, invoiceId)` with `invoiceId = global:<periodKey>`, so a retry after a crash returns the
 * same CFDI instead of stamping a second one.
 *
 * **Frozen receipts after a call without a stamp.** Once a draft reached the PAC and no stamp came
 * back (outage, timeout, crash, or a rejection), the record keeps `frozenReceiptIds`, and every
 * later attempt sends exactly those receipts, even after the period went `blocked` in between: the
 * PAC may already hold a CFDI for them, and "first wins" would return it whatever we send. Such a
 * period is never turned `empty`.
 *
 * **Never silent.** A period owed and not stamped within 6 hours of its deadline logs one `error` per
 * run (stable fields, for log alerting), also after the deadline and also when the attempt crashed.
 * A run stops calling the PAC after `GLOBAL_INVOICE_CIRCUIT_BREAKER` consecutive outage answers so a
 * long outage cannot stall the maintenance run. Logs carry ids, counts and codes only.
 */
export class IssueGlobalInvoices {
  constructor(private readonly deps: IssueGlobalInvoicesDependencies) {}

  async execute(): Promise<GlobalInvoiceRunCounts> {
    const counts = { stamped: 0, pending: 0, blocked: 0, atRisk: 0 };
    let consecutiveOutages = 0;

    for (const { store, period } of await this.periodsToHandle(this.deps.clock.now())) {
      const circuitOpen = consecutiveOutages >= GLOBAL_INVOICE_CIRCUIT_BREAKER;
      const { outcome, atRisk, outage } = await this.handle(store, period, circuitOpen);
      if (outcome === 'stamped') counts.stamped += 1;
      if (outcome === 'pending') counts.pending += 1;
      if (outcome === 'blocked') counts.blocked += 1;
      if (atRisk) counts.atRisk += 1;
      if (outcome === 'stamped') consecutiveOutages = 0;
      if (outage) consecutiveOutages += 1;
    }
    return counts;
  }

  /** The last closed periods of every store Al Tiro invoices, plus every unfinished earlier one. */
  private async periodsToHandle(now: Date): Promise<{ store: Store; period: GlobalPeriod }[]> {
    const stores = (await this.deps.stores.list()).filter((store) => store.invoicing?.mode === 'al-tiro');
    const byId = new Map(stores.map((store) => [store.id, store]));
    const work = new Map<string, { store: Store; period: GlobalPeriod }>();

    for (const record of await this.deps.globalInvoices.listUnfinished()) {
      const store = byId.get(record.storeId);
      if (!store) continue;
      // The record's own zone: a store that changed zone keeps finishing its old periods as they were.
      const period = globalPeriodContaining(
        record.periodStart,
        record.periodicity,
        record.timeZone ?? DEFAULT_TIME_ZONE,
      );
      work.set(`${store.id}|${period.key}`, { store, period });
    }
    for (const store of stores) {
      let period = lastClosedGlobalPeriod(
        now,
        DEFAULT_GLOBAL_PERIODICITY,
        invoicingTimeZone(store.invoicing),
      );
      for (let i = 0; i < GLOBAL_INVOICE_LOOKBACK_PERIODS; i += 1) {
        // An unfinished record wins: its period keeps the zone and window it started with.
        const key = `${store.id}|${period.key}`;
        if (!work.has(key)) work.set(key, { store, period });
        period = previousGlobalPeriod(period);
      }
    }
    return [...work.values()].sort((a, b) => a.period.start.getTime() - b.period.start.getTime());
  }

  private async handle(
    store: Store,
    period: GlobalPeriod,
    circuitOpen: boolean,
  ): Promise<{ outcome: Outcome; atRisk: boolean; outage: boolean }> {
    const skipped = { outcome: 'skipped' as const, atRisk: false, outage: false };
    const before = await this.deps.globalInvoices.find(store.id, period.key);
    if (isDone(before)) return skipped;

    // Read the clock per period: a run may take long, and leases and alerts need the current time.
    const now = this.deps.clock.now();
    const leaseName = `global-invoice:${store.id}:${period.key}`;
    if (!(await this.deps.leases.acquire(leaseName, this.deps.instanceId, now, GLOBAL_INVOICE_LEASE_MS))) {
      return skipped;
    }
    const attempt: Attempt = { store, period, existing: before, now, sentDraft: null };
    try {
      // Another instance may have finished the period between the first read and the lease.
      const existing = await this.deps.globalInvoices.find(store.id, period.key);
      if (isDone(existing)) return skipped;
      // A new period follows the store's zone as it is now: if the merchant changed it since this
      // run listed the stores, skip and let the next run cut the period in the new zone (#146).
      if (existing === null) {
        const fresh = await this.deps.stores.findById(store.id);
        if (!fresh || invoicingTimeZone(fresh.invoicing) !== period.timeZone) return skipped;
      }
      const result = await this.attempt(Object.assign(attempt, { existing }), circuitOpen);
      const unfinished = result.outcome === 'pending' || result.outcome === 'blocked';
      return { ...result, atRisk: unfinished && this.isAtRisk(period, now) };
    } catch (error) {
      return { outcome: 'pending', atRisk: await this.recordCrash(attempt, error), outage: false };
    } finally {
      await this.deps.leases.release(leaseName, this.deps.instanceId);
    }
  }

  private async attempt(
    attempt: Attempt,
    circuitOpen: boolean,
  ): Promise<{ outcome: Outcome; outage: boolean }> {
    const { store, period, existing, now } = attempt;
    const frozen = existing?.frozenReceiptIds?.length ? existing.frozenReceiptIds : null;
    const built = await this.build(store, period, frozen);

    if (built === 'nothing-to-invoice') {
      // Saved too, so the next runs skip the period with one lookup.
      await this.save(attempt, { status: 'empty', reason: null, draft: null, error: null });
      return { outcome: 'empty', outage: false };
    }
    if ('missingTaxData' in built) {
      const outcome = await this.block(attempt, 'missing-tax-data', null, undefined, {
        productsMissingTaxData: built.missingTaxData,
      });
      return { outcome, outage: false };
    }

    const draft = built;
    const setup = store.invoicing;
    if (!setup || setup.mode !== 'al-tiro') return { outcome: 'skipped', outage: false };
    const state = invoicingState(setup, now);
    if (state !== 'active') {
      const reason: GlobalInvoiceBlockReason =
        state === 'certificate-expired'
          ? 'certificate-expired'
          : state === 'needs-certificate'
            ? 'certificate-missing'
            : 'certificate-not-yet-valid';
      return { outcome: await this.block(attempt, reason, draft), outage: false };
    }

    if (circuitOpen) {
      // The PAC is down this run: record the period as owed (not frozen: nothing was sent) so it
      // stays on the retry list however long the outage lasts, and alert as usual.
      await this.save(attempt, { status: 'pending', reason: null, draft: null, error: 'circuit-open' });
      this.alertIfAtRisk(store.id, period, now, 'circuit-open', draft.receiptIds.length);
      return { outcome: 'pending', outage: false };
    }

    attempt.sentDraft = draft;
    const stamped = await this.deps.invoicing.issue(toCfdiDraft(draft, setup.issuer, now));
    if (stamped.ok) {
      await this.save(attempt, {
        status: 'stamped',
        reason: null,
        draft,
        error: null,
        uuid: stamped.value.uuid,
        total: stamped.value.total,
        stampedAt: stamped.value.stampedAt,
      });
      this.deps.logger?.info('global invoice stamped', {
        storeId: store.id,
        periodKey: period.key,
        receipts: draft.receiptIds.length,
        concepts: draft.concepts.length,
      });
      return { outcome: 'stamped', outage: false };
    }

    const reason = blockingReason(stamped.error);
    if (reason) return { outcome: await this.block(attempt, reason, draft, stamped.error), outage: false };
    // Outage or timeout: the PAC may have stamped it. Keep these receipts for every retry.
    await this.save(attempt, { status: 'pending', reason: null, draft, error: stamped.error });
    this.alertIfAtRisk(store.id, period, now, stamped.error, draft.receiptIds.length);
    return { outcome: 'pending', outage: true };
  }

  /**
   * Builds the period's draft: from the receipts still owed, or, after an ambiguous PAC failure,
   * from exactly the receipts that call carried.
   */
  private async build(
    store: Store,
    period: GlobalPeriod,
    frozen: readonly ReceiptId[] | null,
  ): Promise<Built> {
    const inPeriod = await this.deps.receipts.listIssuedBetween(store.id, period.start, period.end);
    // A simulated purchase never charged the merchant's account, so it is not invoiced: a CFDI
    // must match what pey actually collected (#397).
    const invoicedReceipts = inPeriod.filter((receipt) => !receipt.simulated);
    let receipts: readonly Receipt[] = invoicedReceipts;
    let invoiced: ReadonlySet<ReceiptId> = new Set();
    if (frozen) {
      const keep = new Set(frozen);
      receipts = invoicedReceipts.filter((receipt) => keep.has(receipt.id));
      await this.warnIfInvoicedTwice(store.id, period, frozen);
    } else if (this.deps.nominativelyInvoiced) {
      invoiced = await this.deps.nominativelyInvoiced(
        store.id,
        invoicedReceipts.map((receipt) => receipt.id),
      );
    }

    const taxData = await this.taxData(store.id);
    const taxFor = (productId: ProductId) => taxData.get(productId);
    const built = buildGlobalInvoice({
      storeId: store.id,
      period,
      receipts,
      isNominativelyInvoiced: (id) => invoiced.has(id),
      taxFor,
    });
    if (built.ok) return built.value;
    if (built.error === 'missing-tax-data') {
      return { missingTaxData: productsWithoutTaxData(receipts, taxFor).length };
    }
    return built.error;
  }

  /** A frozen receipt that also got a nominative CFDI would be income declared twice (#124 guards). */
  private async warnIfInvoicedTwice(
    storeId: StoreId,
    period: GlobalPeriod,
    frozen: readonly ReceiptId[],
  ): Promise<void> {
    if (!this.deps.nominativelyInvoiced) return;
    const both = await this.deps.nominativelyInvoiced(storeId, frozen);
    if (both.size === 0) return;
    this.deps.logger?.error('receipts in a pending global invoice also have a nominative CFDI', {
      storeId,
      periodKey: period.key,
      receipts: both.size,
    });
  }

  private async block(
    attempt: Attempt,
    reason: GlobalInvoiceBlockReason,
    draft: GlobalInvoiceDraft | null,
    error?: IssueError,
    detail: Record<string, number> = {},
  ): Promise<Outcome> {
    const { store, period, now } = attempt;
    await this.save(attempt, { status: 'blocked', reason, draft, error: error ?? reason });
    this.deps.logger?.warn('global invoice blocked until someone acts', {
      storeId: store.id,
      periodKey: period.key,
      reason,
      ...detail,
    });
    this.alertIfAtRisk(store.id, period, now, reason, draft?.receiptIds.length ?? null);
    return 'blocked';
  }

  /**
   * An unexpected failure (a repository throwing, a broken invariant). Records the period as
   * `pending` on a best-effort basis, so it stays on the retry list beyond the lookback, and alerts
   * like any other unfinished period. Returns whether it was at risk.
   */
  private async recordCrash(attempt: Attempt, error: unknown): Promise<boolean> {
    const { store, period, now } = attempt;
    this.deps.logger?.error('global invoice attempt failed; will retry', {
      storeId: store.id,
      periodKey: period.key,
      reason: error instanceof Error ? error.message : String(error),
    });
    try {
      const existing = await this.deps.globalInvoices.find(store.id, period.key);
      if (!isDone(existing)) {
        await this.save(
          { ...attempt, existing },
          { status: 'pending', reason: null, draft: attempt.sentDraft, error: 'internal' },
        );
      }
    } catch {
      // The repository itself is failing: the next run tries again, and the alert below still fires.
    }
    const receipts = attempt.sentDraft?.receiptIds.length ?? null;
    return this.alertIfAtRisk(store.id, period, now, 'internal', receipts);
  }

  private isAtRisk(period: GlobalPeriod, now: Date): boolean {
    return now.getTime() >= globalInvoiceDeadline(period).getTime() - GLOBAL_INVOICE_ALERT_BEFORE_MS;
  }

  /** One stable `error` line per period and run, for log alerting. Returns whether it fired. */
  private alertIfAtRisk(
    storeId: StoreId,
    period: GlobalPeriod,
    now: Date,
    reason: string,
    receipts: number | null,
  ): boolean {
    if (!this.isAtRisk(period, now)) return false;
    const deadline = globalInvoiceDeadline(period);
    this.deps.logger?.error('global invoice at risk of missing its deadline', {
      storeId,
      periodKey: period.key,
      deadline: deadline.toISOString(),
      deadlinePassed: now.getTime() >= deadline.getTime(),
      reason,
      receipts,
    });
    return true;
  }

  private async save(
    attempt: Attempt,
    input: {
      status: GlobalInvoiceRecord['status'];
      reason: GlobalInvoiceBlockReason | null;
      draft: GlobalInvoiceDraft | null;
      error: string | null;
      uuid?: string;
      total?: Money;
      stampedAt?: Date;
    },
  ): Promise<void> {
    const { store, period, existing, now } = attempt;
    const { draft } = input;
    await this.deps.globalInvoices.save({
      storeId: store.id,
      periodKey: period.key,
      periodicity: period.periodicity,
      timeZone: period.timeZone,
      periodStart: period.start,
      periodEnd: period.end,
      deadline: globalInvoiceDeadline(period),
      status: input.status,
      reason: input.reason,
      receiptIds: draft?.receiptIds ?? existing?.receiptIds ?? [],
      // Once a draft reached the PAC without a stamp, its receipts stay frozen through every
      // later status (blocked included) until the period is stamped.
      frozenReceiptIds:
        existing?.frozenReceiptIds ??
        (attempt.sentDraft && input.status !== 'stamped' ? attempt.sentDraft.receiptIds : null),
      gross: draft?.gross ?? existing?.gross ?? Money.ZERO,
      total: input.total ?? null,
      roundingDifference: draft?.roundingDifference ?? existing?.roundingDifference ?? 0,
      uuid: input.uuid ?? null,
      stampedAt: input.stampedAt ?? null,
      attempts: (existing?.attempts ?? 0) + 1,
      lastError: input.error,
      lastAttemptAt: now,
    });
  }

  /** The store's confirmed tax data, in one query (store-scoped by construction). */
  private taxData(storeId: StoreId): Promise<Map<ProductId, TaxProfile>> {
    return storeTaxData(this.deps.catalog, storeId);
  }
}

function isDone(record: GlobalInvoiceRecord | null): boolean {
  return record?.status === 'stamped' || record?.status === 'empty' || record?.status === 'cancelled';
}

/** Errors someone must fix; anything else (outages, timeouts) is retried as `pending`. */
function blockingReason(error: IssueError): GlobalInvoiceBlockReason | null {
  if (error === 'issuer-not-registered') return 'issuer-not-registered';
  if (error === 'csd-expired') return 'certificate-expired';
  // Our own draft failed the port's checks: a bug to fix on our side, not at the provider.
  if (error === 'invalid-draft') return 'invalid-draft';
  if (error === 'provider-unavailable' || error === 'timeout') return null;
  return 'provider-rejected';
}

/**
 * A reissue of a global invoice (#126): its record key (`<periodKey>-r<n>-<digest>`), revision number and
 * the UUID it replaces, related with `TipoRelacion 04` (sustitución de los CFDI previos).
 */
export interface GlobalReplacement {
  readonly key: string;
  readonly revision: number;
  readonly replacesUuid: string;
}

/** The global CFDI for a draft, as SAT's filling guide asks (ADR-0013). */
export function toCfdiDraft(
  draft: GlobalInvoiceDraft,
  issuer: CfdiDraft['issuer'],
  issuedAt: Date,
  replacement: GlobalReplacement | null = null,
): CfdiDraft {
  const { period } = draft;
  const firstDay = period.key.slice(period.key.indexOf(':') + 1).replaceAll('-', '');
  const revision = replacement ? `-R${replacement.revision}` : '';
  return {
    invoiceId: `global:${replacement?.key ?? period.key}`,
    storeId: draft.storeId,
    issuer,
    receiver: {
      kind: 'public-general',
      periodicity: GLOBAL_PERIODICITY_CODES[period.periodicity],
      months: globalPeriodMonthsKey(period),
      year: period.year,
    },
    series: GLOBAL_INVOICE_SERIES,
    // `daily:2026-12-02` → `01-20261202` (`01-20261202-R1` for its first reissue): periodicity
    // code, first day and revision, unique per store.
    folio: `${GLOBAL_PERIODICITY_CODES[period.periodicity]}-${firstDay}${revision}`,
    issuedAt,
    // The CFDI's local time (Fecha) and the cancellation deadline follow the store's zone (#153).
    timeZone: period.timeZone,
    paymentForm: PAYMENT_FORM_TRANSFER,
    paymentMethod: 'PUE',
    lines: draft.concepts.map((concept) => ({
      productKey: GLOBAL_CONCEPT_PRODUCT_KEY,
      unitKey: GLOBAL_CONCEPT_UNIT_KEY,
      description: GLOBAL_CONCEPT_DESCRIPTION,
      identifier: concept.receiptId,
      quantityMilli: 1_000,
      base: concept.split.base,
      taxObject: concept.split.taxObject,
      taxes: concept.split.taxes.map((tax) => ({ ...tax })),
    })),
    relation: replacement ? { type: '04', uuids: [replacement.replacesUuid] } : null,
  };
}

/** A store's merchant-confirmed tax data, in one query (store-scoped by construction). */
export async function storeTaxData(
  catalog: CatalogRepository,
  storeId: StoreId,
): Promise<Map<ProductId, TaxProfile>> {
  const result = new Map<ProductId, TaxProfile>();
  for (const product of await catalog.listByStore(storeId)) {
    if (product.storeId === storeId && product.tax) result.set(product.id, product.tax);
  }
  return result;
}
