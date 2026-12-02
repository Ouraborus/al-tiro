import { err, ok, type Result, type StoreId } from '@al-tiro/domain';
import type { PaymentGateway } from '../../application/ports/payment-gateway.js';
import type { PaymentGatewayResolver } from '../../application/ports/payment-gateway-resolver.js';

/**
 * Resolves gateways from a fixed table built at startup (composition root).
 * Stores without an entry are not connected and cannot take payments.
 */
export class StaticPaymentGatewayResolver implements PaymentGatewayResolver {
  private readonly gateways: ReadonlyMap<StoreId, PaymentGateway>;

  constructor(entries: Iterable<readonly [StoreId, PaymentGateway]>) {
    this.gateways = new Map(entries);
  }

  async forStore(storeId: StoreId): Promise<Result<PaymentGateway, 'store-not-connected'>> {
    const gateway = this.gateways.get(storeId);
    return gateway ? ok(gateway) : err('store-not-connected');
  }
}
