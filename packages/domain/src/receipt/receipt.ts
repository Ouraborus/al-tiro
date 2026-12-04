import type { CartLine } from '../cart/cart.js';
import type { Checkout } from '../checkout/checkout.js';
import type { Money } from '../money/money.js';
import type { DomainEvent } from '../events/events.js';
import type { CheckoutId, ReceiptId, StoreId } from '../shared/ids.js';
import { err, ok, type Result } from '../shared/result.js';

/** How long a receipt can be used to leave the store. */
export const DEFAULT_RECEIPT_TTL_MS = 30 * 60 * 1000;

export type ReceiptError = 'checkout-not-paid';

/**
 * Outcome of a staff member scanning the receipt.
 * Signature and payment-state checks happen in the application layer (issue #32) before this.
 */
export type ReceiptVerdict = 'valid' | 'already-verified' | 'expired' | 'other-store';

export interface ReceiptSnapshot {
  readonly id: ReceiptId;
  readonly storeId: StoreId;
  readonly checkoutId: CheckoutId;
  readonly lines: readonly CartLine[];
  readonly total: Money;
  readonly paymentReference: string | null;
  readonly issuedAt: Date;
  readonly expiresAt: Date;
  readonly verificationCount: number;
  readonly firstVerifiedAt: Date | null;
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
    readonly total: Money,
    readonly paymentReference: string | null,
    readonly issuedAt: Date,
    readonly expiresAt: Date,
    readonly verificationCount: number,
    readonly firstVerifiedAt: Date | null,
    private readonly versionState = 0,
  ) {}

  /** Rebuilds a receipt from persistence. Trusts the snapshot (written by `toSnapshot`). */
  static restore(s: ReceiptSnapshot): Receipt {
    return new Receipt(
      s.id,
      s.storeId,
      s.checkoutId,
      s.lines,
      s.total,
      s.paymentReference,
      s.issuedAt,
      s.expiresAt,
      s.verificationCount,
      s.firstVerifiedAt,
      s.version ?? 0,
    );
  }

  toSnapshot(): ReceiptSnapshot {
    return {
      id: this.id,
      storeId: this.storeId,
      checkoutId: this.checkoutId,
      lines: this.lines,
      total: this.total,
      paymentReference: this.paymentReference,
      issuedAt: this.issuedAt,
      expiresAt: this.expiresAt,
      verificationCount: this.verificationCount,
      firstVerifiedAt: this.firstVerifiedAt,
      version: this.versionState,
    };
  }

  /** The write version loaded with this snapshot; a versioned save must pass it back (#175). */
  get version(): number {
    return this.versionState;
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
      checkout.amount,
      checkout.payment.reference,
      now,
      new Date(now.getTime() + (props.ttlMs ?? DEFAULT_RECEIPT_TTL_MS)),
      0,
      null,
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
   * Records a scan by staff of `storeId`. Only the first valid scan counts as `valid`;
   * any later scan reports `already-verified` (e.g. a screenshot shared with someone else).
   */
  verify(props: { storeId: StoreId; now: Date }): {
    receipt: Receipt;
    verdict: ReceiptVerdict;
    event: DomainEvent;
  } {
    const verdict = this.verdictFor(props.storeId, props.now);
    const receipt =
      verdict === 'valid' || verdict === 'already-verified'
        ? new Receipt(
            this.id,
            this.storeId,
            this.checkoutId,
            this.lines,
            this.total,
            this.paymentReference,
            this.issuedAt,
            this.expiresAt,
            this.verificationCount + 1,
            this.firstVerifiedAt ?? props.now,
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

  private verdictFor(storeId: StoreId, now: Date): ReceiptVerdict {
    if (storeId !== this.storeId) return 'other-store';
    if (this.verificationCount > 0) return 'already-verified';
    if (now >= this.expiresAt) return 'expired';
    return 'valid';
  }
}
