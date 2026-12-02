import type { Checkout, CheckoutId, PaymentRequestId, SessionId } from '@al-tiro/domain';

/** Port: checkouts. */
export interface CheckoutRepository {
  findById(id: CheckoutId): Promise<Checkout | null>;
  /** Used by the payment webhook: the provider only knows its payment request id. */
  findByPaymentRequestId(id: PaymentRequestId): Promise<Checkout | null>;
  /** The most recent checkout of a shopping session (a session may retry after a failure). */
  findLatestBySessionId(sessionId: SessionId): Promise<Checkout | null>;
  /** Checkouts waiting for the provider, oldest first. Used by reconciliation. */
  listRequested(): Promise<readonly Checkout[]>;
  /**
   * Checkouts whose payment request expired at or after `since`, oldest first. Reconciliation
   * uses it to catch a payment that landed just before the deadline but arrived late.
   */
  listExpiredSince(since: Date): Promise<readonly Checkout[]>;
  /** Inserts or replaces by id. */
  save(checkout: Checkout): Promise<void>;
}
