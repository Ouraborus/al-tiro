import type { CartLine } from '../cart/cart.js';
import type { Checkout } from '../checkout/checkout.js';
import { Money } from '../money/money.js';
import { netLineTotals } from '../pricing/discount.js';
import type { Discount } from '../pricing/discount.js';
import type { DomainEvent } from '../events/events.js';
import type { AuditDecision } from '../audit/audit-policy.js';
import type { CheckoutId, ReceiptId, StoreId } from '../shared/ids.js';
import { err, ok, type Result } from '../shared/result.js';

/** How long a receipt can be used to leave the store. */
export const DEFAULT_RECEIPT_TTL_MS = 30 * 60 * 1000;

/**
 * How long a scan may be retried with the same `scanId` and still count as the same physical
 * scan (#298). A lost response is common on a weak connection; the retry must answer the same
 * verdict instead of looking like a second scan of the pass.
 */
export const RECEIPT_SCAN_REPLAY_WINDOW_MS = 120 * 1000;

export type ReceiptError = 'checkout-not-paid';

/**
 * Outcome of a staff member scanning the receipt.
 * Signature and payment-state checks happen in the application layer (issue #32) before this.
 */
export type ReceiptVerdict = 'valid' | 'already-verified' | 'expired' | 'other-store';

/**
 * The first scan that made this receipt `valid`, kept so a retried scan (#298) can answer the
 * same verdict and the same exit decision without counting the retry as a second scan.
 * `decision` is recorded by the application layer right after the audit policy decides.
 */
export interface ReceiptFirstScan {
  readonly scanId: string;
  readonly at: Date;
  readonly decision: AuditDecision | null;
}

export interface ReceiptSnapshot {
  readonly id: ReceiptId;
  readonly storeId: StoreId;
  readonly checkoutId: CheckoutId;
  readonly lines: readonly CartLine[];
  /** What the goods are worth (Σ line totals), before discounts. */
  readonly subtotal?: Money;
  /** The discounts applied to the checkout this receipt came from; absent before #329. */
  readonly discounts?: readonly Discount[];
  /** What was paid: `subtotal − Σ discounts`. */
  readonly total: Money;
  readonly paymentReference: string | null;
  readonly issuedAt: Date;
  readonly expiresAt: Date;
  readonly verificationCount: number;
  readonly firstVerifiedAt: Date | null;
  /** Absent on receipts written before #298; restored as `null` (never scanned twice). */
  readonly firstScan?: ReceiptFirstScan | null;
  /**
   * True when the purchase behind this receipt was created against the simulated bank (#397): no
   * money moved and staff/the buyer must see it marked. Copied from the checkout, never derived
   * from the store's current mode. Absent on receipts written before the flag existed; restored
   * as `false` (a real purchase).
   */
  readonly simulated?: boolean;
  /** Monotonic write version (#175): a save must state the version it loaded. */
  readonly version?: number;
}

/**
 * Digital receipt ("comprobante de compra"): proof of a paid purchase that staff verify at the
 * exit. Issued only from a paid checkout.
 */
export class Receipt {
  private constructor(
    readonly id: ReceiptId,
    readonly storeId: StoreId,
    readonly checkoutId: CheckoutId,
    readonly lines: readonly CartLine[],
    readonly subtotal: Money,
    readonly discounts: readonly Discount[],
    readonly total: Money,
    readonly paymentReference: string | null,
    readonly issuedAt: Date,
    readonly expiresAt: Date,
    readonly verificationCount: number,
    readonly firstVerifiedAt: Date | null,
    readonly firstScan: ReceiptFirstScan | null,
    /** The immutable simulated mark copied from the checkout (#397). */
    readonly simulated: boolean,
    private readonly versionState = 0,
  ) {}

  /** Rebuilds a receipt from persistence. Trusts the snapshot (written by `toSnapshot`). */
  static restore(s: ReceiptSnapshot): Receipt {
    return new Receipt(
      s.id,
      s.storeId,
      s.checkoutId,
      s.lines,
      // Snapshots written before #329 have no subtotal/discounts: default them; no data migration.
      s.subtotal ?? s.total,
      s.discounts ?? [],
      s.total,
      s.paymentReference,
      s.issuedAt,
      s.expiresAt,
      s.verificationCount,
      s.firstVerifiedAt,
      // Snapshots written before #298 have no `firstScan`: they were never replayed.
      s.firstScan ?? null,
      // Snapshots written before #397 have no flag: they are real purchases.
      s.simulated ?? false,
      s.version ?? 0,
    );
  }

  toSnapshot(): ReceiptSnapshot {
    return {
      id: this.id,
      storeId: this.storeId,
      checkoutId: this.checkoutId,
      lines: this.lines,
      subtotal: this.subtotal,
      discounts: this.discounts,
      total: this.total,
      paymentReference: this.paymentReference,
      issuedAt: this.issuedAt,
      expiresAt: this.expiresAt,
      verificationCount: this.verificationCount,
      firstVerifiedAt: this.firstVerifiedAt,
      firstScan: this.firstScan,
      simulated: this.simulated,
      version: this.versionState,
    };
  }

  /** The write version loaded with this snapshot; a versioned save must pass it back (#175). */
  get version(): number {
    return this.versionState;
  }

  /**
   * The receipt lines after spreading the total discount in proportion to their totals, so they add
   * up to `total` (what was paid) instead of `subtotal` (what the goods were worth, #329).
   */
  get netLineTotals(): Money[] {
    return netLineTotals(
      this.lines.map((line) => line.total),
      Money.sum(this.discounts.map((discount) => discount.amount)),
    );
  }

  static issue(props: {
    id: ReceiptId;
    checkout: Checkout;
    now: Date;
    ttlMs?: number;
  }): Result<{ receipt: Receipt; event: DomainEvent }, ReceiptError> {
    const { checkout, now } = props;
    if (checkout.status !== 'paid' || checkout.payment === null) return err('checkout-not-paid');

    const receipt = new Receipt(
      props.id,
      checkout.storeId,
      checkout.id,
      checkout.lines,
      checkout.subtotal,
      checkout.discounts,
      checkout.amount,
      checkout.payment.reference,
      now,
      new Date(now.getTime() + (props.ttlMs ?? DEFAULT_RECEIPT_TTL_MS)),
      0,
      null,
      null,
      // The receipt carries the checkout's mode end to end (#397); the store's current mode is
      // never consulted again.
      checkout.simulated,
      0,
    );
    return ok({
      receipt,
      event: {
        type: 'ReceiptIssued',
        storeId: receipt.storeId,
        receiptId: receipt.id,
        checkoutId: checkout.id,
        occurredAt: now,
      },
    });
  }

  /**
   * Records a scan by staff of `storeId`. Only the first valid scan counts as `valid`; any later
   * scan reports `already-verified` (e.g. a screenshot shared with someone else).
   *
   * `scanId` is the client-generated id of one physical scan (#298). Sending the same id again
   * within `RECEIPT_SCAN_REPLAY_WINDOW_MS` is a retry of that same scan: it answers `valid`,
   * leaves the receipt unchanged (no extra count, no new version) and keeps the stored decision.
   */
  verify(props: { storeId: StoreId; now: Date; scanId: string }): {
    receipt: Receipt;
    verdict: ReceiptVerdict;
    event: DomainEvent;
  } {
    const replay = props.storeId === this.storeId && this.isReplay(props.scanId, props.now);
    const verdict = replay ? 'valid' : this.verdictFor(props.storeId, props.now);
    const countsScan = !replay && (verdict === 'valid' || verdict === 'already-verified');
    const receipt = countsScan
      ? new Receipt(
          this.id,
          this.storeId,
          this.checkoutId,
          this.lines,
          this.subtotal,
          this.discounts,
          this.total,
          this.paymentReference,
          this.issuedAt,
          this.expiresAt,
          this.verificationCount + 1,
          this.firstVerifiedAt ?? props.now,
          this.firstScan ??
            (verdict === 'valid' ? { scanId: props.scanId, at: props.now, decision: null } : null),
          this.simulated,
          this.versionState + 1,
        )
      : this;
    return {
      receipt,
      verdict,
      event: {
        type: 'ReceiptVerified',
        storeId: this.storeId,
        receiptId: this.id,
        verdict,
        occurredAt: props.now,
      },
    };
  }

  /**
   * Records the exit decision the audit policy chose for the first scan, so a retried scan
   * returns the same decision instead of drawing a new one (#298).
   */
  recordFirstDecision(decision: AuditDecision): Receipt {
    if (this.firstScan === null) return this;
    return new Receipt(
      this.id,
      this.storeId,
      this.checkoutId,
      this.lines,
      this.subtotal,
      this.discounts,
      this.total,
      this.paymentReference,
      this.issuedAt,
      this.expiresAt,
      this.verificationCount,
      this.firstVerifiedAt,
      { ...this.firstScan, decision },
      this.simulated,
      this.versionState + 1,
    );
  }

  private isReplay(scanId: string, now: Date): boolean {
    if (this.firstScan === null || this.firstScan.scanId !== scanId) return false;
    return now.getTime() - this.firstScan.at.getTime() <= RECEIPT_SCAN_REPLAY_WINDOW_MS;
  }

  private verdictFor(storeId: StoreId, now: Date): ReceiptVerdict {
    if (storeId !== this.storeId) return 'other-store';
    if (this.verificationCount > 0) return 'already-verified';
    if (now >= this.expiresAt) return 'expired';
    return 'valid';
  }
}
