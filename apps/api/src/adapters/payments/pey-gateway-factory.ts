import { createHash } from 'node:crypto';
import {
  ownsSecretRef,
  paymentAccountSecretRefs,
  type Clock,
  type IdGenerator,
  type Store,
  type StoreId,
} from '@al-tiro/domain';
import type { Logger } from '../../application/ports/logger.js';
import type { PaymentGateway } from '../../application/ports/payment-gateway.js';
import type { SecretReader } from '../../application/ports/secret-store.js';
import { PeyCodiGateway, type PeyCodiGatewayOptions } from './pey-codi-gateway.js';

/** Builds the live gateway of one store from its own account. */
export interface LiveGatewayFactory {
  /** `null` when the store has no usable account (none linked, or credentials unreadable). */
  forStore(store: Store): Promise<PaymentGateway | null>;
}

export interface PeyGatewayFactoryOptions {
  readonly baseUrl: string;
  /** Where each store's API key and `whsec_…` live, under its account's `secretRef`. */
  readonly secrets: SecretReader;
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly logger: Logger;
  /** Extra gateway options (tests: retries, `fetch`). Never credentials. */
  readonly gatewayOptions?: Partial<
    Omit<PeyCodiGatewayOptions, 'apiKey' | 'webhookSecret' | 'bankAccountId' | 'baseUrl'>
  >;
}

/**
 * One `PeyCodiGateway` per store, built from **that store's** credentials (AGENTS.md §2.11):
 * a sale can only ever be charged to the merchant's own key and account.
 *
 * Gateways are cached per store because they remember the requests they created (idempotency
 * and status polling). The cache entry is keyed by a hash of the credentials and destination,
 * so a rotated key, secret or bank account builds a fresh gateway on the next request and the
 * stale one is never used again. The hash and the cache stay in process memory; credentials
 * are never logged. A rotation therefore starts a gateway that does not know the requests the
 * old key created: those settle by their webhook (verified with the secret in force when it
 * arrives), not by status polling.
 *
 * Every call re-reads the store's credentials, so instances never disagree for long; the cost
 * is two secret reads per resolution, acceptable at checkout rates.
 */
export class PeyGatewayFactory implements LiveGatewayFactory {
  private readonly cache = new Map<
    StoreId,
    { readonly fingerprint: string; readonly gateway: PaymentGateway }
  >();

  constructor(private readonly options: PeyGatewayFactoryOptions) {}

  async forStore(store: Store): Promise<PaymentGateway | null> {
    const account = store.paymentAccount;
    if (account === null || account.provider !== 'pey') {
      this.cache.delete(store.id);
      return null;
    }
    // Defense in depth for records written outside `Store.connectPaymentAccount`: a store may
    // only read credentials kept under its own namespace, never another merchant's.
    if (!ownsSecretRef(store.id, account.secretRef)) {
      this.cache.delete(store.id);
      this.options.logger.error('store payment account points at foreign credentials', {
        storeId: store.id,
        secretRef: account.secretRef,
      });
      return null;
    }

    const refs = paymentAccountSecretRefs(account);
    const [apiKey, webhookSecret] = await Promise.all([
      this.options.secrets.get(refs.apiKey),
      this.options.secrets.get(refs.webhookSecret),
    ]);
    if (!apiKey.ok || !webhookSecret.ok) {
      this.cache.delete(store.id);
      this.options.logger.warn('store payment credentials unavailable', {
        storeId: store.id,
        secretRef: account.secretRef,
        apiKey: apiKey.ok ? 'ok' : apiKey.error,
        webhookSecret: webhookSecret.ok ? 'ok' : webhookSecret.error,
      });
      return null;
    }

    const fingerprint = createHash('sha256')
      .update(JSON.stringify([apiKey.value, webhookSecret.value, account.bankAccountId]))
      .digest('hex');
    const cached = this.cache.get(store.id);
    if (cached?.fingerprint === fingerprint) return cached.gateway;

    const gateway = new PeyCodiGateway({
      ...this.options.gatewayOptions,
      baseUrl: this.options.baseUrl,
      apiKey: apiKey.value,
      webhookSecret: webhookSecret.value,
      bankAccountId: account.bankAccountId,
      clock: this.options.clock,
      ids: this.options.ids,
      logger: this.options.logger,
    });
    this.cache.set(store.id, { fingerprint, gateway });
    return gateway;
  }
}
