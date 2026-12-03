import { err, ok, type Result, type StoreId } from '@al-tiro/domain';

/**
 * Test double of the API's `PaymentGatewayResolver`: resolves gateways from a fixed table, as the
 * composition root wires them for a test. Generic over the gateway so `@al-tiro/testing` does not
 * depend on the API app; any gateway object satisfies it structurally.
 */
export class StaticPaymentGatewayResolver<Gateway> {
  private readonly gateways: ReadonlyMap<StoreId, Gateway>;

  constructor(entries: Iterable<readonly [StoreId, Gateway]>) {
    this.gateways = new Map(entries);
  }

  async forStore(storeId: StoreId): Promise<Result<Gateway, 'store-not-connected'>> {
    const gateway = this.gateways.get(storeId);
    return gateway === undefined ? err('store-not-connected') : ok(gateway);
  }
}
