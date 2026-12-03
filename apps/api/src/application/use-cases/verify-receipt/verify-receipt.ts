import type { AuditDecision, AuditPolicy, CartLine, Clock, Money, ReceiptId, StoreId } from '@al-tiro/domain';
import type { EventPublisher } from '../../ports/event-publisher.js';
import type { AuditCheckRepository } from '../../ports/repositories/audit-check-repository.js';
import type { CatalogRepository } from '../../ports/repositories/catalog-repository.js';
import type { CheckoutRepository } from '../../ports/repositories/checkout-repository.js';
import type { ReceiptRepository } from '../../ports/repositories/receipt-repository.js';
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
  readonly lines: readonly CartLine[];
  readonly total: Money;
  readonly paidAt: Date;
  readonly paymentReference: string | null;
  readonly verificationCount: number;
  readonly firstVerifiedAt: Date | null;
}

export interface VerifyReceiptInput {
  readonly qrToken: string;
  /** The store of the staff member scanning, taken from their authenticated session. */
  readonly staffStoreId: StoreId;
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

const verdictOnly = (verdict: VerificationVerdict): VerifyReceiptOutput => ({
  verdict,
  receipt: null,
  check: null,
});

export class VerifyReceipt {
  constructor(private readonly deps: VerifyReceiptDependencies) {}

  async execute({ qrToken, staffStoreId }: VerifyReceiptInput): Promise<VerifyReceiptOutput> {
    const now = this.deps.clock.now();

    const claims = this.deps.qr.read(qrToken, now);
    if (!claims.ok) return verdictOnly(claims.error);
    if (claims.value.storeId !== staffStoreId) return verdictOnly('other-store');

    const receipt = await this.deps.receipts.findById(claims.value.receiptId);
    if (!receipt) return verdictOnly('not-found');
    if (receipt.storeId !== claims.value.storeId) return verdictOnly('forged');

    // The payment state comes from our records, set only by the provider's webhook.
    const checkout = await this.deps.checkouts.findById(receipt.checkoutId);
    if (checkout?.status !== 'paid' || checkout.payment === null) return verdictOnly('not-paid');

    const scan = receipt.verify({ storeId: staffStoreId, now });
    // Versioned write (#175). A concurrent second scan could race this counter; the count is a
    // loss-prevention signal, not money, so this path reports the stored state and moves on.
    if (scan.receipt !== receipt) await this.deps.receipts.save(scan.receipt, receipt.version);
    this.deps.events.publish(scan.event);

    const check =
      scan.verdict === 'valid'
        ? this.deps.audit.decide({
            basketLines: scan.receipt.lines.length,
            total: scan.receipt.total,
            highRiskLines: await this.highRiskLines(scan.receipt.lines),
            recent: await this.deps.auditChecks.summary(
              scan.receipt.storeId,
              auditWindowStart(this.deps.clock),
            ),
          })
        : null;

    return {
      verdict: scan.verdict,
      receipt: {
        receiptId: scan.receipt.id,
        lines: scan.receipt.lines,
        total: scan.receipt.total,
        paidAt: checkout.payment.paidAt,
        paymentReference: scan.receipt.paymentReference,
        verificationCount: scan.receipt.verificationCount,
        firstVerifiedAt: scan.receipt.firstVerifiedAt,
      },
      check,
    };
  }

  /** How many lines carry a product the store flagged as worth checking. */
  private async highRiskLines(lines: readonly CartLine[]): Promise<number> {
    const products = await Promise.all(lines.map((line) => this.deps.catalog.findById(line.productId)));
    return products.filter((product) => product?.requiresCheck === true).length;
  }
}
