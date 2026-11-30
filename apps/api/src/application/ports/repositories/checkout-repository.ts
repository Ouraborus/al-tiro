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
  /** Inserts or replaces by id. */
  save(checkout: Checkout): Promise<void>;
}
