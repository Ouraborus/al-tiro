import { err, ok, type Result, type StoreId } from '@al-tiro/domain';
import type { LivePaymentsPolicy } from '../../application/ports/live-payments-policy.js';
import type { PaymentGateway } from '../../application/ports/payment-gateway.js';
import type { PaymentGatewayResolver } from '../../application/ports/payment-gateway-resolver.js';
import type { StoreRepository } from '../../application/ports/repositories/store-repository.js';
import type { LiveGatewayFactory } from './pey-gateway-factory.js';

/**
 * Resolves the gateway from the store's own record:
 * - `live` → a gateway built from **that store's** pey account and credentials. There is no
 *   deployment-wide account: a live store without a usable account is `store-not-connected`.
 * - A `live` store outside the `LivePaymentsPolicy` is treated as `demo`. The use cases never set
 *   such a store `live`; this is the last guard, so no path can charge for a store outside it (#31).
 *   HACKATHON(#31): remove after Hackatón México 2026
 * - `demo` → the simulated provider. A store created from the PWA starts here, so a new store can
 *   be used immediately without holding anyone's banking credentials (hackathon rules §7.3(c)).
 *
 * Reading the record on every call keeps the answer correct across processes: a store created or
 * connected by one instance works for the next request on another.
 */
export class StoreAwarePaymentGatewayResolver implements PaymentGatewayResolver {
  constructor(
    private readonly options: {
      readonly stores: StoreRepository;
      /** `null` when the deployment has no pey adapter (ADAPTERS=fake). */
      readonly live: LiveGatewayFactory | null;
      readonly demo: PaymentGateway;
      readonly livePayments: LivePaymentsPolicy;
    },
  ) {}

  async forStore(storeId: StoreId): Promise<Result<PaymentGateway, 'store-not-connected'>> {
    const store = await this.options.stores.findById(storeId);
    if (!store) return err('store-not-connected');
    // A suspended account cannot charge: its credentials are stale (rejected key, CoDi ERROR).
    // Checkout refuses with the same answer before it even resolves the gateway.
    if (store.isSuspended) return err('store-not-connected');
    if (store.paymentMode === 'demo' || !this.options.livePayments.allowsLive(store.id)) {
      return ok(this.options.demo);
    }
    const gateway = this.options.live ? await this.options.live.forStore(store) : null;
    return gateway ? ok(gateway) : err('store-not-connected');
  }
}
