import type { Result, StoreId } from '@al-tiro/domain';
import type { PaymentGateway } from './payment-gateway.js';

/**
 * The facts of a checkout the gateway decision needs (#397). It is deliberately two fields, not
 * the whole aggregate: the resolver knows nothing about shopping, only which provider may move
 * this purchase's money.
 */
export interface CheckoutGatewayRef {
  readonly storeId: StoreId;
  /** The checkout's immutable mode: `true` means the simulated bank, never a merchant account. */
  readonly simulated: boolean;
}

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

  /**
   * The gateway that must settle this checkout (#397): a checkout created simulated always gets
   * the deployment's simulated provider, so no path can route it to a merchant's pey account; a
   * real checkout gets exactly the store's gateway, like {@link forStore}.
   */
  forCheckout(checkout: CheckoutGatewayRef): Promise<Result<PaymentGateway, 'store-not-connected'>>;
}
