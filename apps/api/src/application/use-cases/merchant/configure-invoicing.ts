import {
  createInvoicingIssuer,
  err,
  ok,
  type InvoicingIssuerError,
  type InvoicingMode,
  type MerchantId,
  type Result,
  type Store,
  type StoreId,
} from '@al-tiro/domain';
import type { Clock } from '../../ports/clock.js';
import type { StoreRepository } from '../../ports/repositories/store-repository.js';
import { findOwnedStore } from './store-access.js';

export interface ConfigureInvoicingInput {
  readonly merchantId: MerchantId;
  readonly storeId: StoreId;
  readonly rfc: string;
  readonly name: string;
  readonly regime: string;
  readonly postalCode: string;
  readonly mode: InvoicingMode;
}

export type ConfigureInvoicingError = 'store-not-found' | InvoicingIssuerError;

export interface ConfigureInvoicingDependencies {
  readonly stores: StoreRepository;
  readonly clock: Clock;
}

/**
 * Saves the store's issuer profile and who invoices its sales (#122). Works without a PAC
 * configured: the profile is ours; only the CSD needs the provider. Changing the RFC drops the CSD
 * on record, which belonged to the previous RFC.
 */
export class ConfigureInvoicing {
  constructor(private readonly deps: ConfigureInvoicingDependencies) {}

  async execute(input: ConfigureInvoicingInput): Promise<Result<Store, ConfigureInvoicingError>> {
    const owned = await findOwnedStore(this.deps.stores, input.merchantId, input.storeId);
    if (!owned.ok) return err(owned.error);
    const issuer = createInvoicingIssuer(input);
    if (!issuer.ok) return err(issuer.error);
    const store = owned.value.configureInvoicing(issuer.value, input.mode, this.deps.clock.now());
    await this.deps.stores.save(store);
    return ok(store);
  }
}
