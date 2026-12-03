import {
  createInvoicingIssuer,
  invoicingTimeZone,
  err,
  ok,
  type InvoicingIssuerError,
  type InvoicingMode,
  type MerchantId,
  type MexicanTimeZone,
  type Result,
  type Store,
  type StoreId,
} from '@al-tiro/domain';
import type { Clock } from '../../ports/clock.js';
import type { GlobalInvoiceRepository } from '../../ports/repositories/global-invoice-repository.js';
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
  /** Time zone of the place of issue (#146); omitted keeps the current one. */
  readonly timeZone?: MexicanTimeZone | undefined;
}

/**
 * `time-zone-locked`: the store already has global invoices (#125). Changing its zone would shift
 * period boundaries and leave sales uninvoiced or invoiced twice at the switch (#146), so the zone
 * is chosen before the first global invoice and changed afterwards only by an operator.
 */
export type ConfigureInvoicingError = 'store-not-found' | 'time-zone-locked' | InvoicingIssuerError;

export interface ConfigureInvoicingDependencies {
  readonly stores: StoreRepository;
  readonly globalInvoices: GlobalInvoiceRepository;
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
    const changesZone =
      input.timeZone !== undefined && input.timeZone !== invoicingTimeZone(owned.value.invoicing);
    if (changesZone && (await this.deps.globalInvoices.listByStore(input.storeId)).length > 0) {
      return err('time-zone-locked');
    }
    const store = owned.value.configureInvoicing(
      issuer.value,
      input.mode,
      this.deps.clock.now(),
      input.timeZone,
    );
    await this.deps.stores.save(store);
    return ok(store);
  }
}
