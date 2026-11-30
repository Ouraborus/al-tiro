import type { Checkout, CheckoutId, PaymentRequestId } from '@al-tiro/domain';

/** Port: checkouts. */
export interface CheckoutRepository {
  findById(id: CheckoutId): Promise<Checkout | null>;
  /** Used by the payment webhook: the provider only knows its payment request id. */
  findByPaymentRequestId(id: PaymentRequestId): Promise<Checkout | null>;
  /** Inserts or replaces by id. */
  save(checkout: Checkout): Promise<void>;
}
