import type { Money } from '../money/money.js';
import type { CheckoutId, PaymentRequestId, ReceiptId, StoreId } from '../shared/ids.js';

interface BaseEvent {
  readonly storeId: StoreId;
  readonly occurredAt: Date;
}

/** Facts that already happened. Consumed by realtime notifications, metrics and audit trails. */
export type DomainEvent =
  | (BaseEvent & {
      readonly type: 'CheckoutRequested';
      readonly checkoutId: CheckoutId;
      readonly paymentRequestId: PaymentRequestId;
      readonly amount: Money;
    })
  | (BaseEvent & {
      readonly type: 'PaymentConfirmed';
      readonly checkoutId: CheckoutId;
      readonly amount: Money;
      readonly lateConfirmation: boolean;
    })
  | (BaseEvent & { readonly type: 'PaymentExpired'; readonly checkoutId: CheckoutId })
  | (BaseEvent & { readonly type: 'PaymentFailed'; readonly checkoutId: CheckoutId; readonly reason: string })
  | (BaseEvent & {
      readonly type: 'ReceiptIssued';
      readonly receiptId: ReceiptId;
      readonly checkoutId: CheckoutId;
    })
  | (BaseEvent & {
      readonly type: 'ReceiptVerified';
      readonly receiptId: ReceiptId;
      readonly verdict: 'valid' | 'already-verified' | 'expired' | 'other-store';
    });

export type DomainEventType = DomainEvent['type'];
