import { err, ok, type Result, type StoreId } from '@al-tiro/domain';
import type { PaymentGateway } from '../../application/ports/payment-gateway.js';
import type { PaymentGatewayResolver } from '../../application/ports/payment-gateway-resolver.js';
import type { StoreDirectory } from '../../application/ports/store-directory.js';

/**
 * Resolves the gateway from the store's own record:
 * - `live` → the merchant's pey account (the one configured for this deployment).
 * - `demo` → the simulated provider. A store created from the PWA starts here, so a new store can
 *   be used immediately without holding anyone's banking credentials (hackathon rules §7.3(c)).
 *
 * Reading the mode from the store instead of a shutdown table keeps the answer correct across
 * processes: a store created by one instance works for the next request on another.
 */
export class StoreAwarePaymentGatewayResolver implements PaymentGatewayResolver {
  constructor(
    private readonly options: {
      readonly stores: StoreDirectory;
      /** `null` when the deployment has no real pey account (ADAPTERS=fake). */
      readonly live: PaymentGateway | null;
      readonly demo: PaymentGateway;
    },
  ) {}

  async forStore(storeId: StoreId): Promise<Result<PaymentGateway, 'store-not-connected'>> {
    const store = await this.options.stores.findById(storeId);
    if (!store) return err('store-not-connected');
    if (store.paymentMode === 'demo') return ok(this.options.demo);
    return this.options.live ? ok(this.options.live) : err('store-not-connected');
  }
}
