import { err, ok, type Result, type StoreId } from '@al-tiro/domain';

/**
 * Test double of the API's `PaymentGatewayResolver`: resolves gateways from a fixed table, as the
 * composition root wires them for a test. Generic over the gateway so `@al-tiro/testing` does not
 * depend on the API app; any gateway object satisfies it structurally.
 *
 * `simulated` is the deployment's simulated provider (#397): a simulated checkout resolves to it.
 * When the test does not declare one, the store's gateway answers both paths, which keeps the
 * pre-#397 fixtures working; tests about the simulated path pass one explicitly.
 */
export class StaticPaymentGatewayResolver<Gateway> {
  private readonly gateways: ReadonlyMap<StoreId, Gateway>;
  private readonly simulatedGateway: Gateway | undefined;

  constructor(
    entries: Iterable<readonly [StoreId, Gateway]>,
    options: { readonly simulated?: Gateway } = {},
  ) {
    this.gateways = new Map(entries);
    this.simulatedGateway = options.simulated;
  }

  async forStore(storeId: StoreId): Promise<Result<Gateway, 'store-not-connected'>> {
    const gateway = this.gateways.get(storeId);
    return gateway === undefined ? err('store-not-connected') : ok(gateway);
  }

  async forCheckout(checkout: {
    readonly storeId: StoreId;
    readonly simulated: boolean;
  }): Promise<Result<Gateway, 'store-not-connected'>> {
    if (!checkout.simulated) return this.forStore(checkout.storeId);
    const simulated = this.simulatedGateway ?? this.gateways.get(checkout.storeId);
    return simulated === undefined ? err('store-not-connected') : ok(simulated);
  }
}
