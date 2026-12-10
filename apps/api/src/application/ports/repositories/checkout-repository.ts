import type {
  Checkout,
  CheckoutId,
  CheckoutNeedsReview,
  MerchantId,
  PaymentRequestId,
  SessionId,
  StoreId,
} from '@al-tiro/domain';

/** Window of a buyer purchase-history page (#342). */
export interface BuyerPurchaseQuery {
  /** Exclusive upper bound on `paidAt`: the cursor of the previous page, newest first. */
  readonly before?: Date;
  /** Maximum rows to return. The caller asks for one more than it shows to know there is a next page. */
  readonly limit: number;
}

/**
 * Why a checkout write was refused. A refused write changed nothing: the caller must use the
 * returned `stored` snapshot (or re-read) instead of assuming it won.
 *
 * - `paid-is-terminal`: the stored checkout is `paid`. A settled payment is final, so a stale
 *   writer (for example a reconciliation that loaded the checkout before the webhook confirmed
 *   it) can never rewrite it as `expired` / `failed`.
 * - `active-checkout-exists`: another checkout of the same session is still active
 *   (`created`, `requested` or `paid`), enforced by the partial unique index
 *   `checkouts_one_active_per_session` (migration 13): one session cannot be charged twice.
 * - `stale`: the stored row no longer has the `expectedVersion` the caller loaded (#175).
 *   Nothing was written; reload and decide with the canonical snapshot.
 */
export type CheckoutSaveRefusal = 'paid-is-terminal' | 'active-checkout-exists' | 'stale';

/** Outcome of a guarded save. `saved: false` means nothing was written. */
export type CheckoutSaveResult =
  | { readonly saved: true }
  | {
      readonly saved: false;
      readonly refusal: CheckoutSaveRefusal;
      /** The row as stored after the attempt, so the caller can act on the canonical state. */
      readonly stored: Checkout | null;
    };

/** Port: checkouts. */
export interface CheckoutRepository {
  findById(id: CheckoutId): Promise<Checkout | null>;
  /** Used by the payment webhook: the provider only knows its payment request id. */
  findByPaymentRequestId(id: PaymentRequestId): Promise<Checkout | null>;
  /** The most recent checkout of a shopping session (a session may retry after a failure). */
  findLatestBySessionId(sessionId: SessionId): Promise<Checkout | null>;
  /**
   * One buyer's paid purchases, newest `paidAt` first, with `before` as the exclusive cursor of
   * the next page (#342). Only `paid` checkouts owned by `buyerId` are returned: an anonymous
   * checkout (no buyer account) is nobody's purchase, and another buyer's is never visible.
   * `paidAt` ties are ordered by checkout id so paging is deterministic.
   */
  listPaidByBuyer(buyerId: MerchantId, query: BuyerPurchaseQuery): Promise<readonly Checkout[]>;
  /** Checkouts waiting for the provider, oldest first. Used by reconciliation. */
  listRequested(): Promise<readonly Checkout[]>;
  /**
   * Checkouts whose payment request expired at or after `since`, oldest first. Reconciliation
   * uses it to catch a payment that landed just before the deadline but arrived late.
   */
  listExpiredSince(since: Date): Promise<readonly Checkout[]>;
  /**
   * Checkouts of one store whose last provider outcome could not be applied, oldest first (#180).
   * Store-scoped on purpose: this is an operations read, never a cross-tenant one.
   */
  findNeedsReview(storeId: StoreId): Promise<readonly Checkout[]>;
  /** How many checkouts (any store) are waiting for a human to reconcile. A counter, never PII. */
  countNeedsReview(): Promise<number>;
  /**
   * Persists the needs-review mark on the current stored row, whatever its status (#180). This is
   * a metadata-only write: it never changes the payment state and therefore works on a `paid`
   * checkout, which the guarded `save` refuses to rewrite.
   */
  markNeedsReview(id: CheckoutId, mark: CheckoutNeedsReview): Promise<void>;
  /** Clears the mark on the current stored row; a no-op when it has none. Metadata-only (#180). */
  clearNeedsReview(id: CheckoutId): Promise<void>;
  /**
   * Inserts or replaces by id, guarded by the payment-lifecycle invariants. Both adapters
   * enforce the same rules, reported through `CheckoutSaveResult` instead of thrown errors so
   * the caller can answer a race instead of failing with a 500:
   *
   * - A stored `paid` checkout is terminal: no later save may change it (a stale
   *   `expired`/`failed` writer loses).
   * - A session has at most one active checkout. Two writers that both passed the
   *   "no active checkout" check cannot both insert; exactly one is saved.
   *
   * With `expectedVersion` (the `checkout.version` the caller loaded) the write is also guarded
   * by the row's write version (#175); a mismatch is a `stale` refusal.
   *
   * On refusal the canonical row is returned in `stored`; the caller re-reads from it.
   */
  save(checkout: Checkout, expectedVersion?: number): Promise<CheckoutSaveResult>;
  /**
   * Deletes up to `limit` checkouts of one store created before `cutoff` that never settled and
   * have no receipt (#105), oldest first; returns how many rows went.
   *
   * A checkout referenced by an existing receipt is skipped, never cascaded: that pair belongs to
   * the receipt retention sweep, which deletes the receipt and this checkout together. This guard
   * means an unpaid sweep can never orphan a receipt.
   */
  deleteUnpaidBefore(storeId: StoreId, cutoff: Date, limit: number): Promise<number>;
}
