import type { MerchantId, Result, Store, StoreId } from '@al-tiro/domain';
import type { StoreRepository } from '../../ports/repositories/store-repository.js';
import { findOwnedStore } from './store-access.js';

export interface ReadInvoicingSetupInput {
  readonly merchantId: MerchantId;
  readonly storeId: StoreId;
}

export interface ReadInvoicingSetupDependencies {
  readonly stores: StoreRepository;
}

/**
 * The store's invoicing setup (#122), for its owner only. A store without a profile is not an
 * error: the console shows the `not-configured` state. Another merchant's store is
 * `store-not-found`, exactly like an unknown id.
 */
export class ReadInvoicingSetup {
  constructor(private readonly deps: ReadInvoicingSetupDependencies) {}

  async execute(input: ReadInvoicingSetupInput): Promise<Result<Store, 'store-not-found'>> {
    return findOwnedStore(this.deps.stores, input.merchantId, input.storeId);
  }
}
