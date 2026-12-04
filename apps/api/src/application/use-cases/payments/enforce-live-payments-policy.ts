import type { LivePaymentsPolicy } from '../../ports/live-payments-policy.js';
import type { Logger } from '../../ports/logger.js';
import type { StoreRepository } from '../../ports/repositories/store-repository.js';

export interface EnforceLivePaymentsPolicyDependencies {
  readonly stores: StoreRepository;
  readonly livePayments: LivePaymentsPolicy;
  readonly logger?: Logger;
}

/**
 * HACKATHON(#31): remove after Hackatón México 2026
 *
 * Run at boot: any store recorded `live` that the `LivePaymentsPolicy` does not allow goes back to
 * `demo` (#31). The connect, refresh and rotate use cases never set such a store live, and the
 * gateway resolver serves it the simulated provider anyway; this keeps the record, and so what the
 * shopper and the merchant are told, in line with what actually happens. Idempotent.
 *
 * Returns how many stores were moved to `demo`.
 */
export class EnforceLivePaymentsPolicy {
  constructor(private readonly deps: EnforceLivePaymentsPolicyDependencies) {}

  async execute(): Promise<number> {
    let demoted = 0;
    for (const store of await this.deps.stores.list()) {
      if (store.paymentMode !== 'live' || this.deps.livePayments.allowsLive(store.id)) continue;
      await this.deps.stores.save(store.withPaymentMode('demo'));
      demoted += 1;
      this.deps.logger?.warn('store outside the live-payments allowlist moved to simulated payments', {
        storeId: store.id,
      });
    }
    return demoted;
  }
}
