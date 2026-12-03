import {
  buildGlobalInvoice,
  err,
  globalCancellationBlock,
  globalPeriodContaining,
  invoicingState,
  ok,
  DEFAULT_TIME_ZONE,
  type Clock,
  type GlobalCancellationBlock,
  type GlobalInvoiceDraft,
  type IdGenerator,
  type ProductId,
  type ReceiptId,
  type Result,
  type StoreId,
} from '@al-tiro/domain';
import { cfdiTotals, type CfdiDraft, type InvoicingGateway } from '../../ports/invoicing-gateway.js';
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
  /** Makes each request's lease owner unique, across objects and instances. */
  readonly ids: IdGenerator;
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
 * - `replacement-mismatch`: the PAC returned a CFDI that does not match the replacement draft
 *   (stamped earlier from other receipts). Never expected; an operator must look (logged).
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
  | 'provider-unavailable'
  | 'replacement-mismatch';

/**
 * Motive-04 procedure (#126, #120 section 4): when a shopper asks for a nominative CFDI for a sale
 * that is already in a stamped global invoice, that global is reissued without the sale and then
 * cancelled with motive 04. The nominative CFDI itself is #124's step, after this one succeeds.
 *
 * For each stamped global invoice that covers some of the receipts:
 *
 * 1. Record the intent on the original (`reissue`, step `replacement`).
 * 2. Stamp the replacement: the original's receipts minus the excluded ones, related to the original
 *    with `TipoRelacion 04`, idempotent per `global:<periodKey>-r<n>-<digest>`. Save it as its own record.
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
    // One owner per call, never per instance: two requests in the same process must exclude each
    // other too (leases are re-entrant for their owner).
    const owner = `${this.deps.instanceId}:reissue:${this.deps.ids.next()}`;
    if (!(await this.deps.leases.acquire(leaseName, owner, this.deps.clock.now(), GLOBAL_INVOICE_LEASE_MS))) {
      return err('busy');
    }
    try {
      // Re-read under the lease: another request may have moved it on.
      const current = await this.deps.globalInvoices.find(original.storeId, original.periodKey);
      if (!current || current.uuid === null || current.stampedAt === null) return err('receipt-not-found');

      const requested = sorted(excluded);
      let record = current;
      if (record.reissue && !sameIds(record.reissue.excludedReceiptIds, requested)) {
        return err('reissue-in-progress');
      }
      if (!record.reissue) {
        // Validate everything before recording any intent, so a refusal leaves nothing behind.
        const remaining = record.receiptIds.filter((id) => !requested.includes(id));
        if (remaining.length === 0) return err('global-would-be-empty');
        const block = this.cancellationBlock(record, issuer);
        if (block) return err(block);
        const replacementKey = replacementKeyFor(record.periodKey, remaining);
        const draft = await this.replacementDraft(record, requested, replacementKey, issuer);
        if (!draft.ok) return draft;
        record = {
          ...record,
          reissue: {
            excludedReceiptIds: requested,
            replacementKey,
            step: 'replacement',
            sent: false,
            requestedAt: this.deps.clock.now(),
          },
        };
        await this.deps.globalInvoices.save(record);
      }
      const reissue = record.reissue;
      if (!reissue) throw new Error('unreachable: reissue recorded above');

      // Step 2: the replacement.
      let replacement = await this.deps.globalInvoices.find(record.storeId, reissue.replacementKey);
      if (!replacement || replacement.status !== 'stamped') {
        const stamped = await this.stampReplacement(record);
        if (!stamped.ok) return stamped;
        replacement = stamped.value;
        record = { ...record, reissue: { ...reissue, step: 'cancel', sent: true } };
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
      await this.deps.leases.release(leaseName, owner);
    }
  }

  /**
   * The deadline and RESICO checks, with a margin: the replacement is stamped and the original
   * cancelled a moment later, and the cancellation must still be allowed by then.
   */
  private cancellationBlock(
    record: GlobalInvoiceRecord,
    issuer: Parameters<typeof toCfdiDraft>[1],
  ): GlobalCancellationBlock | null {
    return globalCancellationBlock({
      stampedAt: record.stampedAt ?? this.deps.clock.now(),
      issuer,
      timeZone: record.timeZone ?? DEFAULT_TIME_ZONE,
      now: new Date(this.deps.clock.now().getTime() + REISSUE_SAFETY_MARGIN_MS),
    });
  }

  /** The replacement CFDI: exactly the original's receipts minus the excluded ones. */
  private async replacementDraft(
    original: GlobalInvoiceRecord,
    excluded: readonly ReceiptId[],
    replacementKey: string,
    issuer: Parameters<typeof toCfdiDraft>[1],
  ): Promise<Result<{ draft: CfdiDraft; built: GlobalInvoiceDraft }, ReissueGlobalInvoiceError>> {
    if (original.uuid === null) throw new Error('unreachable: reissue of a stamped record');
    const period = globalPeriodContaining(
      original.periodStart,
      original.periodicity,
      original.timeZone ?? DEFAULT_TIME_ZONE,
    );
    const keep = new Set(original.receiptIds.filter((id) => !excluded.includes(id)));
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
    const revision = revisionOf(replacementKey);
    const draft = toCfdiDraft(built.value, issuer, this.deps.clock.now(), {
      key: replacementKey,
      revision,
      replacesUuid: original.uuid,
    });
    return ok({ draft, built: built.value });
  }

  /**
   * Stamps the replacement and saves it as its own record. `reissue.sent` is written before the PAC
   * call: once a call may have reached the PAC, the intent is never dropped, because the PAC may
   * hold a replacement we have not seen (it answers the same one on retry, "first wins").
   */
  private async stampReplacement(
    original: GlobalInvoiceRecord,
  ): Promise<Result<GlobalInvoiceRecord, ReissueGlobalInvoiceError>> {
    const reissue = original.reissue;
    const store = await this.deps.stores.findById(original.storeId);
    const issuer = store?.invoicing?.issuer;
    if (!reissue || !issuer) throw new Error('unreachable: reissue of a configured store');

    // Re-check before every stamp: a retry may come after the deadline or the RESICO month.
    // Read once: whether an earlier call may have reached the PAC with this key.
    const sentBefore = reissue.sent;
    const block = this.cancellationBlock(original, issuer);
    const prepared = block
      ? null
      : await this.replacementDraft(original, reissue.excludedReceiptIds, reissue.replacementKey, issuer);
    const refusal = block ?? (prepared && !prepared.ok ? prepared.error : null);
    if (refusal) {
      if (!sentBefore) {
        // Nothing reached the PAC: drop the intent so the global stays as it was.
        await this.deps.globalInvoices.save({ ...original, reissue: null });
        return err(refusal);
      }
      this.deps.logger?.error(
        'global reissue cannot finish after its replacement was sent; needs an operator',
        {
          storeId: original.storeId,
          periodKey: original.periodKey,
          reason: refusal,
        },
      );
      return err(refusal);
    }
    if (!prepared?.ok) throw new Error('unreachable: prepared above');
    const { draft, built } = prepared.value;

    if (!sentBefore) {
      await this.deps.globalInvoices.save({ ...original, reissue: { ...reissue, sent: true } });
    }
    const stamped = await this.deps.invoicing.issue(draft);
    if (!stamped.ok) {
      if (stamped.error === 'provider-unavailable' || stamped.error === 'timeout')
        return err('provider-unavailable');
      if (sentBefore) {
        // An earlier call may have stamped this key before timing out; a refusal now (our draft
        // changed, the issuer changed) does not prove the PAC holds nothing. Keep the intent.
        this.deps.logger?.error(
          'global reissue rejected after its replacement may have been stamped; needs an operator',
          {
            storeId: original.storeId,
            periodKey: original.periodKey,
            replacementKey: reissue.replacementKey,
          },
        );
        return err('provider-rejected');
      }
      // Nothing was sent with this key before: the PAC holds nothing for it. Drop the intent.
      await this.deps.globalInvoices.save({ ...original, reissue: null });
      return err('provider-rejected');
    }
    // "First wins": a CFDI that does not match this draft was stamped from another draft.
    if (stamped.value.total.centavos !== cfdiTotals(draft).total.centavos) {
      this.deps.logger?.error(
        'global reissue: the PAC returned a CFDI for another draft; needs an operator',
        {
          storeId: original.storeId,
          periodKey: original.periodKey,
          replacementKey: reissue.replacementKey,
        },
      );
      return err('replacement-mismatch');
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
      receiptIds: built.receiptIds,
      gross: built.gross,
      total: stamped.value.total,
      roundingDifference: built.roundingDifference,
      uuid: stamped.value.uuid,
      stampedAt: stamped.value.stampedAt,
      attempts: 1,
      lastError: null,
      lastAttemptAt: this.deps.clock.now(),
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
    if (cancelled.error === 'deadline-passed') {
      // The replacement is already stamped: the period now has two active CFDI.
      this.deps.logger?.error(
        'global reissue: the PAC refused to cancel the original after the replacement; needs an operator',
        { storeId: original.storeId, periodKey: original.periodKey, replacementUuid },
      );
      return err('deadline-passed');
    }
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

/**
 * The replacement key for a record and the receipts the replacement keeps:
 * `daily:2026-12-02` → `daily:2026-12-02-r1-<digest>`, `…-r1-<a>` → `…-r2-<b>`.
 *
 * The key is the PAC idempotency key (`global:<key>`, "first wins"), so two different drafts must
 * never share it: the digest of the kept receipts makes the key name the draft's content, not just
 * its revision. Only URL-safe characters, because a real adapter may put it in a URL or header (#132).
 */
export function replacementKeyFor(periodKey: string, keptReceiptIds: readonly ReceiptId[]): string {
  const match = REPLACEMENT_SUFFIX.exec(periodKey);
  const base = match ? periodKey.slice(0, match.index) : periodKey;
  const revision = match ? Number(match[1]) + 1 : 1;
  return `${base}-r${revision}-${digest(sorted(keptReceiptIds).join('\n'))}`;
}

const REPLACEMENT_SUFFIX = /-r(\d+)-[0-9a-f]{8}$/;

function revisionOf(replacementKey: string): number {
  const match = REPLACEMENT_SUFFIX.exec(replacementKey);
  if (!match) throw new Error(`unreachable: not a replacement key: ${replacementKey}`);
  return Number(match[1]);
}

/** FNV-1a, 32 bits, as 8 hex digits. Identifies a set of receipt ids; not a security measure. */
function digest(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/** Room left before a deadline or month end, for the replacement and the cancellation to both land. */
const REISSUE_SAFETY_MARGIN_MS = 60 * 60 * 1_000;

function sorted(ids: readonly ReceiptId[]): ReceiptId[] {
  return [...new Set(ids)].sort();
}

function sameIds(a: readonly ReceiptId[], b: readonly ReceiptId[]): boolean {
  return a.length === b.length && a.every((id, i) => id === b[i]);
}
