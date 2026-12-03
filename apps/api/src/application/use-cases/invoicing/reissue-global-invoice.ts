import {
  buildGlobalInvoice,
  err,
  globalCancellationBlock,
  globalPeriodContaining,
  invoicingState,
  ok,
  DEFAULT_TIME_ZONE,
  type Clock,
  type ProductId,
  type ReceiptId,
  type Result,
  type StoreId,
} from '@al-tiro/domain';
import type { InvoicingGateway } from '../../ports/invoicing-gateway.js';
import type { JobLease } from '../../ports/job-lease.js';
import type { Logger } from '../../ports/logger.js';
import type { CatalogRepository } from '../../ports/repositories/catalog-repository.js';
import type {
  GlobalInvoiceRecord,
  GlobalInvoiceRepository,
} from '../../ports/repositories/global-invoice-repository.js';
import type { ReceiptRepository } from '../../ports/repositories/receipt-repository.js';
import type { StoreRepository } from '../../ports/repositories/store-repository.js';
import { GLOBAL_INVOICE_LEASE_MS, storeTaxData, toCfdiDraft } from './issue-global-invoices.js';

export interface ReissueGlobalInvoiceDependencies {
  readonly stores: StoreRepository;
  readonly receipts: ReceiptRepository;
  readonly catalog: CatalogRepository;
  readonly globalInvoices: GlobalInvoiceRepository;
  readonly leases: JobLease;
  readonly invoicing: InvoicingGateway;
  readonly clock: Clock;
  /** Identifies this API instance in leases. */
  readonly instanceId: string;
  readonly logger?: Logger;
}

export interface ReissueGlobalInvoiceInput {
  readonly storeId: StoreId;
  /** Receipts that leave the global invoice because they get their own nominative CFDI. */
  readonly receiptIds: readonly ReceiptId[];
}

/** What happened to each global invoice that covered the receipts. */
export interface ReissuedGlobal {
  readonly cancelledUuid: string;
  readonly replacementUuid: string;
  readonly replacementKey: string;
}

export interface ReissueGlobalInvoiceResult {
  readonly reissued: readonly ReissuedGlobal[];
  /**
   * The store's receipts that no global invoice covers yet (their period is not stamped): the
   * nominative CFDI can be issued directly, and the global will leave them out (#124).
   */
  readonly notInGlobal: readonly ReceiptId[];
}

/**
 * - `invoicing-not-active`: the store has no active CSD with Al Tiro; the replacement cannot be stamped.
 * - `receipt-not-found`: a receipt is not the store's.
 * - `global-pending`: a receipt is in a global invoice the PAC may already have stamped (sent, no
 *   answer yet, #125). Issuing anything for it now could declare the sale twice; retry after the
 *   maintenance job settles that period.
 * - `reissue-in-progress`: another reissue of the same global invoice, for other receipts, has not
 *   finished; retry it first (same request) or wait.
 * - `global-would-be-empty`: every receipt of the global would leave it. SAT's procedure for that case
 *   is an open question for the advisor (#128), so we refuse rather than guess.
 * - `receipts-unavailable`: some receipts of the global are no longer stored (retention, #105).
 * - `deadline-passed`, `resico-month-closed`: `globalCancellationBlock`.
 * - `missing-tax-data`: a line of the remaining receipts has no tax data anymore.
 * - `busy`: the job or another request holds the period; retry shortly.
 * - `cancellation-pending`: the PAC accepted the request but has not cancelled yet; retry later.
 * - `provider-rejected`, `provider-unavailable`: from the PAC. The latter is safe to retry.
 */
export type ReissueGlobalInvoiceError =
  | 'store-not-found'
  | 'invoicing-not-active'
  | 'receipt-not-found'
  | 'global-pending'
  | 'reissue-in-progress'
  | 'global-would-be-empty'
  | 'receipts-unavailable'
  | 'deadline-passed'
  | 'resico-month-closed'
  | 'missing-tax-data'
  | 'busy'
  | 'cancellation-pending'
  | 'provider-rejected'
  | 'provider-unavailable';

/**
 * Motive-04 procedure (#126, #120 section 4): when a shopper asks for a nominative CFDI for a sale
 * that is already in a stamped global invoice, that global is reissued without the sale and then
 * cancelled with motive 04. The nominative CFDI itself is #124's step, after this one succeeds.
 *
 * For each stamped global invoice that covers some of the receipts:
 *
 * 1. Record the intent on the original (`reissue`, step `replacement`).
 * 2. Stamp the replacement: the original's receipts minus the excluded ones, related to the original
 *    with `TipoRelacion 04`, idempotent per `global:<periodKey>#r<n>`. Save it as its own record.
 * 3. Cancel the original with motive 04, naming the replacement (step `cancel`, then `done`).
 *
 * **Resumable, never duplicated.** Each step is saved before the next starts. Repeating the same
 * request after a crash, timeout or outage resumes at the saved step, and the PAC returns the same
 * replacement UUID. A receipt already moved out of its global is skipped, so the request is
 * idempotent end to end. The original's receipts stay exactly as stamped: the replacement covers
 * `original − excluded`, not whatever the period holds today.
 *
 * No HTTP endpoint calls this yet: taking sales out of a global without stamping their nominative
 * CFDI would leave them uninvoiced, so #124's flow is the only caller.
 */
export class ReissueGlobalInvoice {
  constructor(private readonly deps: ReissueGlobalInvoiceDependencies) {}

  async execute(
    input: ReissueGlobalInvoiceInput,
  ): Promise<Result<ReissueGlobalInvoiceResult, ReissueGlobalInvoiceError>> {
    const store = await this.deps.stores.findById(input.storeId);
    if (!store) return err('store-not-found');
    const setup = store.invoicing;
    if (!setup || setup.mode !== 'al-tiro' || invoicingState(setup, this.deps.clock.now()) !== 'active') {
      return err('invoicing-not-active');
    }

    const records = await this.deps.globalInvoices.listByStore(input.storeId);
    const groups = new Map<string, { record: GlobalInvoiceRecord; receipts: ReceiptId[] }>();
    const notInGlobal: ReceiptId[] = [];
    for (const receiptId of new Set(input.receiptIds)) {
      const covering = records.find((r) => isActiveGlobal(r) && r.receiptIds.includes(receiptId));
      if (covering) {
        const group = groups.get(covering.periodKey) ?? { record: covering, receipts: [] };
        group.receipts.push(receiptId);
        groups.set(covering.periodKey, group);
        continue;
      }
      // In a global the PAC may already hold (sent, outcome unknown, #125): wait for the job to settle it.
      if (records.some((r) => !isActiveGlobal(r) && r.frozenReceiptIds?.includes(receiptId))) {
        return err('global-pending');
      }
      // Already moved out by an earlier run of this procedure: nothing left to do for it.
      if (records.some((r) => r.reissue?.excludedReceiptIds.includes(receiptId))) continue;
      // In no global invoice at all (not yet stamped, or not this store's): the caller decides.
      const owned = await this.ownsReceipt(input.storeId, receiptId, records);
      if (!owned) return err('receipt-not-found');
      notInGlobal.push(receiptId);
    }

    const done: ReissuedGlobal[] = [];
    for (const { record, receipts } of groups.values()) {
      const result = await this.reissue(record, receipts, setup.issuer);
      if (!result.ok) return result;
      done.push(result.value);
    }
    return ok({ reissued: done, notInGlobal });
  }

  private async reissue(
    original: GlobalInvoiceRecord,
    excluded: readonly ReceiptId[],
    issuer: Parameters<typeof toCfdiDraft>[1],
  ): Promise<Result<ReissuedGlobal, ReissueGlobalInvoiceError>> {
    const leaseName = `global-invoice:${original.storeId}:${original.periodKey}`;
    const now = this.deps.clock.now();
    if (!(await this.deps.leases.acquire(leaseName, this.deps.instanceId, now, GLOBAL_INVOICE_LEASE_MS))) {
      return err('busy');
    }
    try {
      // Re-read under the lease: another request may have moved it on.
      const current = await this.deps.globalInvoices.find(original.storeId, original.periodKey);
      if (!current || current.uuid === null || current.stampedAt === null) return err('receipt-not-found');

      const requested = sorted(excluded);
      let record = current;
      if (record.reissue) {
        if (!sameIds(record.reissue.excludedReceiptIds, requested)) return err('reissue-in-progress');
      } else {
        const block = globalCancellationBlock({
          stampedAt: record.stampedAt ?? now,
          issuer,
          timeZone: record.timeZone ?? DEFAULT_TIME_ZONE,
          now,
        });
        if (block) return err(block);
        const remaining = record.receiptIds.filter((id) => !requested.includes(id));
        if (remaining.length === 0) return err('global-would-be-empty');
        record = {
          ...record,
          reissue: {
            excludedReceiptIds: requested,
            replacementKey: nextKey(record.periodKey),
            step: 'replacement',
            requestedAt: now,
          },
        };
        await this.deps.globalInvoices.save(record);
      }
      const reissue = record.reissue;
      if (!reissue) throw new Error('unreachable: reissue recorded above');

      // Step 2: the replacement.
      let replacement = await this.deps.globalInvoices.find(record.storeId, reissue.replacementKey);
      if (!replacement || replacement.status !== 'stamped') {
        const stamped = await this.stampReplacement(record, issuer, now);
        if (!stamped.ok) return stamped;
        replacement = stamped.value;
        record = { ...record, reissue: { ...reissue, step: 'cancel' } };
        await this.deps.globalInvoices.save(record);
      }
      const replacementUuid = replacement.uuid;
      if (replacementUuid === null) throw new Error('unreachable: a stamped record has a uuid');

      // Step 3: cancel the original, motive 04.
      if (record.status !== 'cancelled') {
        const cancelled = await this.cancelOriginal(record, replacementUuid);
        if (!cancelled.ok) return cancelled;
        record = {
          ...record,
          status: 'cancelled',
          cancelledAt: this.deps.clock.now(),
          reissue: { ...(record.reissue ?? reissue), step: 'done' },
        };
        await this.deps.globalInvoices.save(record);
        this.deps.logger?.info('global invoice reissued without receipts (motive 04)', {
          storeId: record.storeId,
          periodKey: record.periodKey,
          replacementKey: reissue.replacementKey,
          receiptsExcluded: reissue.excludedReceiptIds.length,
        });
      }
      return ok({
        cancelledUuid: record.uuid ?? '',
        replacementUuid,
        replacementKey: reissue.replacementKey,
      });
    } finally {
      await this.deps.leases.release(leaseName, this.deps.instanceId);
    }
  }

  /** Stamps `original − excluded`, related to the original, and saves it as its own record. */
  private async stampReplacement(
    original: GlobalInvoiceRecord,
    issuer: Parameters<typeof toCfdiDraft>[1],
    now: Date,
  ): Promise<Result<GlobalInvoiceRecord, ReissueGlobalInvoiceError>> {
    const reissue = original.reissue;
    if (!reissue || original.uuid === null) throw new Error('unreachable: reissue of a stamped record');
    const period = globalPeriodContaining(
      original.periodStart,
      original.periodicity,
      original.timeZone ?? DEFAULT_TIME_ZONE,
    );
    const keep = new Set(original.receiptIds.filter((id) => !reissue.excludedReceiptIds.includes(id)));
    const receipts = (
      await this.deps.receipts.listIssuedBetween(original.storeId, original.periodStart, original.periodEnd)
    ).filter((receipt) => keep.has(receipt.id));
    if (receipts.length !== keep.size) return err('receipts-unavailable');

    const taxData = await storeTaxData(this.deps.catalog, original.storeId);
    const built = buildGlobalInvoice({
      storeId: original.storeId,
      period,
      receipts,
      isNominativelyInvoiced: () => false,
      taxFor: (productId: ProductId) => taxData.get(productId),
    });
    if (!built.ok)
      return err(built.error === 'missing-tax-data' ? 'missing-tax-data' : 'global-would-be-empty');

    const revision = Number(reissue.replacementKey.slice(reissue.replacementKey.lastIndexOf('#r') + 2));
    const draft = toCfdiDraft(built.value, issuer, now, {
      key: reissue.replacementKey,
      revision,
      replacesUuid: original.uuid,
    });
    const stamped = await this.deps.invoicing.issue(draft);
    if (!stamped.ok) {
      const transient = stamped.error === 'provider-unavailable' || stamped.error === 'timeout';
      return err(transient ? 'provider-unavailable' : 'provider-rejected');
    }
    const replacement: GlobalInvoiceRecord = {
      storeId: original.storeId,
      periodKey: reissue.replacementKey,
      periodicity: original.periodicity,
      timeZone: original.timeZone ?? DEFAULT_TIME_ZONE,
      periodStart: original.periodStart,
      periodEnd: original.periodEnd,
      deadline: original.deadline,
      status: 'stamped',
      reason: null,
      receiptIds: built.value.receiptIds,
      gross: built.value.gross,
      total: stamped.value.total,
      roundingDifference: built.value.roundingDifference,
      uuid: stamped.value.uuid,
      stampedAt: stamped.value.stampedAt,
      attempts: 1,
      lastError: null,
      lastAttemptAt: now,
      replaces: original.periodKey,
    };
    await this.deps.globalInvoices.save(replacement);
    return ok(replacement);
  }

  private async cancelOriginal(
    original: GlobalInvoiceRecord,
    replacementUuid: string,
  ): Promise<Result<void, ReissueGlobalInvoiceError>> {
    const uuid = original.uuid;
    if (uuid === null) throw new Error('unreachable: cancelling an unstamped record');
    const cancelled = await this.deps.invoicing.cancel({
      storeId: original.storeId,
      uuid,
      motive: '04',
      replacementUuid,
    });
    if (cancelled.ok) return cancelled.value === 'cancelled' ? ok(undefined) : err('cancellation-pending');
    if (cancelled.error === 'already-cancelled') {
      // A previous run's cancel reached the PAC; confirm it rather than assume.
      const status = await this.deps.invoicing.status(original.storeId, uuid);
      if (!status.ok) return err('provider-unavailable');
      if (status.value.state === 'cancelled') return ok(undefined);
      return err(
        status.value.state === 'cancellation-pending' ? 'cancellation-pending' : 'provider-rejected',
      );
    }
    if (cancelled.error === 'deadline-passed') return err('deadline-passed');
    if (cancelled.error === 'provider-unavailable' || cancelled.error === 'timeout')
      return err('provider-unavailable');
    return err('provider-rejected');
  }

  /** Whether the receipt is the store's (scoped lookup through the records' periods). */
  private async ownsReceipt(
    storeId: StoreId,
    receiptId: ReceiptId,
    records: readonly GlobalInvoiceRecord[],
  ): Promise<boolean> {
    if (records.some((r) => r.receiptIds.includes(receiptId))) return true;
    const receipt = await this.deps.receipts.findById(receiptId);
    return receipt !== null && receipt.storeId === storeId;
  }
}

/** A global invoice currently in force: stamped and not cancelled. */
function isActiveGlobal(record: GlobalInvoiceRecord): boolean {
  return record.status === 'stamped' && record.uuid !== null;
}

/** `daily:2026-12-02` → `daily:2026-12-02#r1`; `…#r1` → `…#r2`. */
function nextKey(periodKey: string): string {
  const at = periodKey.lastIndexOf('#r');
  if (at === -1) return `${periodKey}#r1`;
  return `${periodKey.slice(0, at)}#r${Number(periodKey.slice(at + 2)) + 1}`;
}

function sorted(ids: readonly ReceiptId[]): ReceiptId[] {
  return [...new Set(ids)].sort();
}

function sameIds(a: readonly ReceiptId[], b: readonly ReceiptId[]): boolean {
  return a.length === b.length && a.every((id, i) => id === b[i]);
}
