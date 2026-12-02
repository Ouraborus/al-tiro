import type { Result, StoreId } from '@al-tiro/domain';
import type { PaymentGateway } from './payment-gateway.js';

/**
 * Port: returns the payment gateway connected to a store's **own** pey account.
 * Al Tiro never charges on behalf of a store through another account (hackathon rules §7.1,
 * §7.3(c); docs/BUSINESS_MODEL.md).
 */
export interface PaymentGatewayResolver {
  /**
   * The gateway for this store, or `store-not-connected` when the store is unknown or has no
   * payment account. Async because a store's mode lives in its record, not in a startup table.
   */
  forStore(storeId: StoreId): Promise<Result<PaymentGateway, 'store-not-connected'>>;
}
