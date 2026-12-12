import type {
  AuditDecision,
  AuditPolicy,
  CartLine,
  Clock,
  Discount,
  Money,
  Receipt,
  ReceiptId,
  StoreId,
} from '@al-tiro/domain';
import type { EventPublisher } from '../../ports/event-publisher.js';
import type { AuditCheckRepository } from '../../ports/repositories/audit-check-repository.js';
import type { CatalogRepository } from '../../ports/repositories/catalog-repository.js';
import type { CheckoutRepository } from '../../ports/repositories/checkout-repository.js';
import type { ReceiptRepository, ReceiptSaveResult } from '../../ports/repositories/receipt-repository.js';
import type { ReceiptQrService } from '../../services/receipt-qr-service.js';
import { auditWindowStart } from '../../services/audit-window.js';

/**
 * What staff see after scanning a receipt QR.
 * - `valid`: genuine, paid (confirmed by the provider), this store, first scan → let them go.
 * - `already-verified`: genuine but scanned before (e.g. a shared screenshot) → check the basket.
 * - `expired`: genuine but past its exit window.
 * - `other-store`: issued by another store; no purchase details are disclosed.
 * - `not-paid`: no confirmed payment behind it.
 * - `forged`: not issued by Al Tiro, or tampered with.
 * - `stale-qr`: genuine but an old rotating QR (likely a screenshot).
 * - `not-found`: genuine format but no such receipt.
 */
export type VerificationVerdict =
  'valid' | 'already-verified' | 'expired' | 'other-store' | 'not-paid' | 'forged' | 'stale-qr' | 'not-found';

export interface VerifiedReceiptView {
  readonly receiptId: ReceiptId;
  /** The store that issued the receipt, so the screen can name it (#339). */
  readonly storeId: StoreId;
  readonly lines: readonly CartLine[];
  /** What was paid: `subtotal − Σ discounts`. */
  readonly total: Money;
  /** What the goods are worth, before discounts (#330); equals `total` on a normal purchase. */
  readonly subtotal: Money;
  /** Why the total differs from the subtotal (#330). Empty on a normal purchase. */
  readonly discounts: readonly Discount[];
  readonly paidAt: Date;
  readonly paymentReference: string | null;
  readonly verificationCount: number;
  readonly firstVerifiedAt: Date | null;
  /** True when the purchase behind the pass was simulated (#397): valid, but no money moved. */
  readonly simulated: boolean;
}

export interface VerifyReceiptInput {
  readonly qrToken: string;
  /**
   * The stores the signed-in reviewer is assigned to (#336). The store of the scan comes from the
   * receipt's claims; the verdict is `other-store` unless that store is in this list.
   */
  readonly staffStoreIds: readonly StoreId[];
  /**
   * The client-generated id of one physical scan (#298). A retry after a lost response sends the
   * same id and answers the same verdict instead of looking like a second scan of the pass.
   */
  readonly scanId: string;
}

export interface VerifyReceiptOutput {
  readonly verdict: VerificationVerdict;
  /** Purchase details, only for receipts of the staff member's own store with a confirmed payment. */
  readonly receipt: VerifiedReceiptView | null;
  /** The exit decision for a `valid` receipt; `null` for every other verdict. */
  readonly check: AuditDecision | null;
}

export interface VerifyReceiptDependencies {
  readonly qr: ReceiptQrService;
  readonly receipts: ReceiptRepository;
  readonly checkouts: CheckoutRepository;
  readonly catalog: CatalogRepository;
  /** What recent checks found, so the policy can tune the spot-check rate. */
  readonly auditChecks: AuditCheckRepository;
  /** The exit policy: the server decides, so a tampered client cannot skip a check. */
  readonly audit: AuditPolicy;
  readonly clock: Clock;
  readonly events: EventPublisher;
}

/** One pass over a freshly loaded receipt: the verdict, its decision and how the write went. */
interface VerificationAttempt {
  readonly scan: ReturnType<Receipt['verify']>;
  readonly check: AuditDecision | null;
  /** `null` for a replay: the first scan is already stored, so nothing was written again. */
  readonly save: ReceiptSaveResult | null;
  /** The same physical scan was retried within its replay window (#298). */
  readonly replayed: boolean;
}

const verdictOnly = (verdict: VerificationVerdict): VerifyReceiptOutput => ({
  verdict,
  receipt: null,
  check: null,
});

export class VerifyReceipt {
  constructor(private readonly deps: VerifyReceiptDependencies) {}

  async execute({ qrToken, staffStoreIds, scanId }: VerifyReceiptInput): Promise<VerifyReceiptOutput> {
    const now = this.deps.clock.now();

    const claims = this.deps.qr.read(qrToken, now);
    if (!claims.ok) return verdictOnly(claims.error);
    // The store the scan is about comes from the signed receipt; the reviewer must be assigned it.
    const staffStoreId = claims.value.storeId;
    if (!staffStoreIds.includes(staffStoreId)) return verdictOnly('other-store');

    const receipt = await this.deps.receipts.findById(claims.value.receiptId);
    if (!receipt) return verdictOnly('not-found');
    if (receipt.storeId !== claims.value.storeId) return verdictOnly('forged');

    // The payment state comes from our records, set only by the provider's webhook.
    const checkout = await this.deps.checkouts.findById(receipt.checkoutId);
    if (checkout?.status !== 'paid' || checkout.payment === null) return verdictOnly('not-paid');

    let attempt = await this.verifyOnce(receipt, staffStoreId, scanId, now);
    if (attempt.save === 'stale') {
      // Another scan of the same pass committed first. Reload the stored receipt and verify
      // again so the loser of the race answers `already-verified` instead of claiming `valid`
      // (the old code ignored `stale` and still reported `valid`). One retry is enough: after it
      // the verdict is authoritative either way.
      const fresh = await this.deps.receipts.findById(receipt.id);
      if (fresh) attempt = await this.verifyOnce(fresh, staffStoreId, scanId, now);
    }

    // A replayed scan is not a new verification: it only re-delivers the answer of the first one.
    if (!attempt.replayed) this.deps.events.publish(attempt.scan.event);

    const viewed = attempt.scan.receipt;
    return {
      verdict: attempt.scan.verdict,
      receipt: {
        receiptId: viewed.id,
        storeId: viewed.storeId,
        lines: viewed.lines,
        total: viewed.total,
        subtotal: viewed.subtotal,
        discounts: viewed.discounts,
        paidAt: checkout.payment.paidAt,
        paymentReference: viewed.paymentReference,
        verificationCount: viewed.verificationCount,
        firstVerifiedAt: viewed.firstVerifiedAt,
        simulated: viewed.simulated,
      },
      check: attempt.check,
    };
  }

  /**
   * Verifies `receipt` and persists the outcome. The audit decision is written together with the
   * first scan in one versioned save, so a replay always sees the decision of that same scan and
   * a lost race never leaves a scan stored without its decision.
   */
  private async verifyOnce(
    receipt: Receipt,
    staffStoreId: StoreId,
    scanId: string,
    now: Date,
  ): Promise<VerificationAttempt> {
    const scan = receipt.verify({ storeId: staffStoreId, now, scanId });

    // Replay: the first scan is already stored (with its decision); nothing to write.
    if (scan.receipt === receipt) {
      return {
        scan,
        check: scan.verdict === 'valid' ? (receipt.firstScan?.decision ?? null) : null,
        save: null,
        replayed: scan.verdict === 'valid',
      };
    }

    let stored = scan.receipt;
    let check: AuditDecision | null = null;
    if (scan.verdict === 'valid') {
      check = this.deps.audit.decide({
        basketLines: scan.receipt.lines.length,
        // The audit weighs the value of the goods (#330): a MXN 0.01 charge for a MXN 900 bag is
        // still a high-value basket, not a small purchase the policy may wave through.
        total: scan.receipt.subtotal,
        highRiskLines: await this.highRiskLines(scan.receipt.lines),
        recent: await this.deps.auditChecks.summary(scan.receipt.storeId, auditWindowStart(this.deps.clock)),
      });
      stored = scan.receipt.recordFirstDecision(check);
    }

    const save = await this.deps.receipts.save(stored, receipt.version);
    return { scan: { ...scan, receipt: stored }, check, save, replayed: false };
  }

  /** How many lines carry a product the store flagged as worth checking. */
  private async highRiskLines(lines: readonly CartLine[]): Promise<number> {
    const products = await Promise.all(lines.map((line) => this.deps.catalog.findById(line.productId)));
    return products.filter((product) => product?.requiresCheck === true).length;
  }
}
