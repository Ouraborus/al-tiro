import type { Result, StoreId } from '@al-tiro/domain';
import type { PaymentGateway } from './payment-gateway.js';

/**
 * Port: returns the payment gateway connected to a store's **own** pey account.
 * Al Tiro never charges on behalf of a store through another account (hackathon rules §7.1,
 * §7.3(c); docs/BUSINESS_MODEL.md).
 */
export interface PaymentGatewayResolver {
  forStore(storeId: StoreId): Result<PaymentGateway, 'store-not-connected'>;
}
