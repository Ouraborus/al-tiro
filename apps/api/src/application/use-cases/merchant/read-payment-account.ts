import type { MerchantId, Result, Store, StoreId } from '@al-tiro/domain';
import type { StoreRepository } from '../../ports/repositories/store-repository.js';
import { findOwnedStore } from './store-access.js';

export interface ReadPaymentAccountInput {
  readonly merchantId: MerchantId;
  readonly storeId: StoreId;
}

export interface ReadPaymentAccountDependencies {
  readonly stores: StoreRepository;
}

/**
 * The store's payment-account state, for the connected store only. A store without an account is
 * not an error: `/alta` step 2 needs the empty state (and the webhook URL) before the merchant
 * creates the key in pey.
 */
export class ReadPaymentAccount {
  constructor(private readonly deps: ReadPaymentAccountDependencies) {}

  async execute(input: ReadPaymentAccountInput): Promise<Result<Store, 'store-not-found'>> {
    return findOwnedStore(this.deps.stores, input.merchantId, input.storeId);
  }
}
