import {
  GLOBAL_PERIODICITY_CODES,
  Money,
  buildGlobalInvoice,
  globalInvoiceDeadline,
  globalPeriodContaining,
  globalPeriodMonthsKey,
  invoicingState,
  lastClosedGlobalPeriod,
  previousGlobalPeriod,
  productsWithoutTaxData,
  GLOBAL_CONCEPT_DESCRIPTION,
  GLOBAL_CONCEPT_PRODUCT_KEY,
  GLOBAL_CONCEPT_UNIT_KEY,
  type Clock,
  type GlobalInvoiceDraft,
  type GlobalPeriod,
  type GlobalPeriodicity,
  type ProductId,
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
   * no receipt has one.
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

/**
 * Stamps every store's global invoice to the general public (rule 2.7.1.21, #125, ADR-0013). Runs
 * from the hourly maintenance: for each store that Al Tiro invoices, it handles the last
 * `GLOBAL_INVOICE_LOOKBACK_PERIODS` closed periods plus every earlier one still `pending` or
 * `blocked`. Periods already stamped (or found empty) are skipped with one lookup; a period with
 * no sales leaves no record.
 *
 * Safe to run on several instances and to repeat: a lease per `(store, period)` keeps two instances
 * off the same period, a stamped record is never touched again, and the PAC call is idempotent per
 * `(storeId, invoiceId)` with `invoiceId = global:<periodKey>`, so a retry after a crash returns the
 * same CFDI instead of stamping a second one.
 *
 * It never fails silently: every period that is owed and not stamped within 6 hours of its deadline
 * logs one `error` per run (stable fields, for log alerting), and a missed deadline keeps alerting
 * until it is stamped. Logs carry ids, counts and codes only, never receipt contents.
 */
export class IssueGlobalInvoices {
  constructor(private readonly deps: IssueGlobalInvoicesDependencies) {}

  async execute(): Promise<GlobalInvoiceRunCounts> {
    const now = this.deps.clock.now();
    const counts = { stamped: 0, pending: 0, blocked: 0, atRisk: 0 };
    const work = await this.periodsToHandle(now);

    for (const { store, period } of work) {
      const outcome = await this.handle(store, period, now);
      if (outcome === 'stamped') counts.stamped += 1;
      if (outcome === 'pending') counts.pending += 1;
      if (outcome === 'blocked') counts.blocked += 1;
      if ((outcome === 'pending' || outcome === 'blocked') && this.isAtRisk(period, now)) {
        counts.atRisk += 1;
      }
    }
    return counts;
  }

  /** The last closed period of every store Al Tiro invoices, plus every unfinished earlier one. */
  private async periodsToHandle(now: Date): Promise<{ store: Store; period: GlobalPeriod }[]> {
    const stores = (await this.deps.stores.list()).filter((store) => store.invoicing?.mode === 'al-tiro');
    const byId = new Map(stores.map((store) => [store.id, store]));
    const work = new Map<string, { store: Store; period: GlobalPeriod }>();

    for (const record of await this.deps.globalInvoices.listUnfinished()) {
      const store = byId.get(record.storeId);
      if (!store) continue;
      const period = globalPeriodContaining(record.periodStart, record.periodicity);
      work.set(`${store.id}|${period.key}`, { store, period });
    }
    for (const store of stores) {
      let period = lastClosedGlobalPeriod(now, DEFAULT_GLOBAL_PERIODICITY);
      for (let i = 0; i < GLOBAL_INVOICE_LOOKBACK_PERIODS; i += 1) {
        work.set(`${store.id}|${period.key}`, { store, period });
        period = previousGlobalPeriod(period);
      }
    }
    return [...work.values()].sort((a, b) => a.period.start.getTime() - b.period.start.getTime());
  }

  private async handle(store: Store, period: GlobalPeriod, now: Date): Promise<Outcome> {
    const existing = await this.deps.globalInvoices.find(store.id, period.key);
    if (existing?.status === 'stamped' || existing?.status === 'empty') return 'skipped';

    const leaseName = `global-invoice:${store.id}:${period.key}`;
    if (!(await this.deps.leases.acquire(leaseName, this.deps.instanceId, now, GLOBAL_INVOICE_LEASE_MS))) {
      return 'skipped';
    }
    try {
      const outcome = await this.attempt(store, period, existing, now);
      return outcome;
    } catch (error) {
      this.deps.logger?.error('global invoice attempt failed; will retry', {
        storeId: store.id,
        periodKey: period.key,
        reason: error instanceof Error ? error.message : String(error),
      });
      return 'pending';
    } finally {
      await this.deps.leases.release(leaseName, this.deps.instanceId);
    }
  }

  private async attempt(
    store: Store,
    period: GlobalPeriod,
    existing: GlobalInvoiceRecord | null,
    now: Date,
  ): Promise<Outcome> {
    const receipts = await this.deps.receipts.listIssuedBetween(store.id, period.start, period.end);
    const invoiced = this.deps.nominativelyInvoiced
      ? await this.deps.nominativelyInvoiced(
          store.id,
          receipts.map((receipt) => receipt.id),
        )
      : new Set<ReceiptId>();
    const taxData = await this.taxData(
      store.id,
      receipts.flatMap((r) => r.lines.map((l) => l.productId)),
    );
    const taxFor = (productId: ProductId) => taxData.get(productId);
    const built = buildGlobalInvoice({
      storeId: store.id,
      period,
      receipts,
      isNominativelyInvoiced: (id) => invoiced.has(id),
      taxFor,
    });
    const base = { store, period, existing, now };

    if (!built.ok && built.error === 'nothing-to-invoice') {
      // Nothing owed. Only a period that was owed before needs a record saying so.
      if (existing) await this.save({ ...base, status: 'empty', reason: null, draft: null, error: null });
      return 'empty';
    }
    if (!built.ok) {
      const missing = productsWithoutTaxData(receipts, taxFor).length;
      return this.block({
        ...base,
        reason: 'missing-tax-data',
        draft: null,
        detail: { productsMissingTaxData: missing },
      });
    }

    const draft = built.value;
    const state = invoicingState(store.invoicing ?? null, now);
    const setup = store.invoicing;
    if (setup === null || setup === undefined || setup.mode !== 'al-tiro') return 'skipped';
    if (state === 'needs-certificate') return this.block({ ...base, reason: 'certificate-missing', draft });
    if (state === 'certificate-expired') return this.block({ ...base, reason: 'certificate-expired', draft });

    const stamped = await this.deps.invoicing.issue(toCfdiDraft(draft, setup.issuer, now));
    if (stamped.ok) {
      await this.save({
        ...base,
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
      return 'stamped';
    }

    const reason = blockingReason(stamped.error);
    if (reason) return this.block({ ...base, reason, draft, error: stamped.error });
    await this.save({ ...base, status: 'pending', reason: null, draft, error: stamped.error });
    this.alertIfAtRisk(store.id, period, now, stamped.error, draft.receiptIds.length);
    return 'pending';
  }

  private async block(input: {
    store: Store;
    period: GlobalPeriod;
    existing: GlobalInvoiceRecord | null;
    now: Date;
    reason: GlobalInvoiceBlockReason;
    draft: GlobalInvoiceDraft | null;
    error?: string;
    detail?: Record<string, number>;
  }): Promise<Outcome> {
    await this.save({ ...input, status: 'blocked', error: input.error ?? input.reason });
    this.deps.logger?.warn('global invoice blocked until the merchant acts', {
      storeId: input.store.id,
      periodKey: input.period.key,
      reason: input.reason,
      ...input.detail,
    });
    this.alertIfAtRisk(
      input.store.id,
      input.period,
      input.now,
      input.reason,
      input.draft?.receiptIds.length ?? null,
    );
    return 'blocked';
  }

  private isAtRisk(period: GlobalPeriod, now: Date): boolean {
    return now.getTime() >= globalInvoiceDeadline(period).getTime() - GLOBAL_INVOICE_ALERT_BEFORE_MS;
  }

  /** One stable `error` line per period and run, for log alerting. */
  private alertIfAtRisk(
    storeId: StoreId,
    period: GlobalPeriod,
    now: Date,
    reason: string,
    receipts: number | null,
  ): void {
    if (!this.isAtRisk(period, now)) return;
    const deadline = globalInvoiceDeadline(period);
    this.deps.logger?.error('global invoice at risk of missing its deadline', {
      storeId,
      periodKey: period.key,
      deadline: deadline.toISOString(),
      deadlinePassed: now.getTime() >= deadline.getTime(),
      reason,
      receipts,
    });
  }

  private async save(input: {
    store: Store;
    period: GlobalPeriod;
    existing: GlobalInvoiceRecord | null;
    now: Date;
    status: GlobalInvoiceRecord['status'];
    reason: GlobalInvoiceBlockReason | null;
    draft: GlobalInvoiceDraft | null;
    error: string | null;
    uuid?: string;
    total?: Money;
    stampedAt?: Date;
  }): Promise<void> {
    const { store, period, existing, now, draft } = input;
    await this.deps.globalInvoices.save({
      storeId: store.id,
      periodKey: period.key,
      periodicity: period.periodicity,
      periodStart: period.start,
      periodEnd: period.end,
      deadline: globalInvoiceDeadline(period),
      status: input.status,
      reason: input.reason,
      receiptIds: draft?.receiptIds ?? existing?.receiptIds ?? [],
      gross: draft?.gross ?? existing?.gross ?? Money.ZERO,
      total: input.total ?? null,
      roundingDifference: draft?.roundingDifference ?? 0,
      uuid: input.uuid ?? null,
      stampedAt: input.stampedAt ?? null,
      attempts: (existing?.attempts ?? 0) + 1,
      lastError: input.error,
      lastAttemptAt: now,
    });
  }

  private async taxData(
    storeId: StoreId,
    productIds: readonly ProductId[],
  ): Promise<Map<ProductId, TaxProfile>> {
    const result = new Map<ProductId, TaxProfile>();
    for (const productId of new Set(productIds)) {
      const product = await this.deps.catalog.findById(productId);
      // Store-scoped: another store's product with the same id never lends its tax data.
      if (product && product.storeId === storeId && product.tax) result.set(productId, product.tax);
    }
    return result;
  }
}

/** Errors the merchant must fix; anything else (outages, timeouts) is retried as `pending`. */
function blockingReason(error: IssueError): GlobalInvoiceBlockReason | null {
  if (error === 'issuer-not-registered') return 'issuer-not-registered';
  if (error === 'csd-expired') return 'certificate-expired';
  if (error === 'provider-rejected' || error === 'invalid-draft') return 'provider-rejected';
  return null;
}

/** The global CFDI for a draft, as SAT's filling guide asks (ADR-0013). */
export function toCfdiDraft(
  draft: GlobalInvoiceDraft,
  issuer: CfdiDraft['issuer'],
  issuedAt: Date,
): CfdiDraft {
  const { period } = draft;
  return {
    invoiceId: `global:${period.key}`,
    storeId: draft.storeId,
    issuer,
    receiver: {
      kind: 'public-general',
      periodicity: GLOBAL_PERIODICITY_CODES[period.periodicity],
      months: globalPeriodMonthsKey(period),
      year: period.year,
    },
    series: GLOBAL_INVOICE_SERIES,
    // `daily:2026-12-02` → `01-20261202`: periodicity code and first day, unique per store.
    folio: `${GLOBAL_PERIODICITY_CODES[period.periodicity]}-${period.key.slice(period.key.indexOf(':') + 1).replaceAll('-', '')}`,
    issuedAt,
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
    relation: null,
  };
}
