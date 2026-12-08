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
  /** How long a retired webhook secret keeps authenticating deliveries (rotation overlap). */
  readonly webhookSecretOverlapMs?: number;
  /** Extra gateway options (tests: retries, `fetch`). Never credentials. */
  readonly gatewayOptions?: Partial<
    Omit<
      PeyCodiGatewayOptions,
      | 'apiKey'
      | 'webhookSecret'
      | 'previousWebhookSecret'
      | 'previousWebhookSecretRetiredAt'
      | 'bankAccountId'
      | 'baseUrl'
    >
  >;
}

/**
 * One `PeyCodiGateway` per store, built from **that store's** credentials (AGENTS.md §2.11):
 * a sale can only ever be charged to the merchant's own key and account.
 *
 * Gateways are cached per store because that instance remembers the requests it created: a retried
 * call reuses the same provider request and `getStatus` can answer for it. The cache is a **latency
 * optimization, not a correctness guarantee** (#222): it is process memory, so a restart or a second
 * instance starts empty. Losing it is safe for the money path — the idempotency key is the
 * deterministic checkout id (`CreateCheckout`), the one-active-checkout-per-session invariant
 * (#174) means only one instance can create a checkout for a session, and a paid sale is settled by
 * its signed webhook or by reconciliation over the stored request id, never by this memory. With an
 * empty cache `getStatus` answers `not-found` for requests this process did not create (a
 * documented pey limitation); the webhook remains the path that settles them.
 *
 * The cache entry is keyed by a hash of the credentials and destination, so a rotated key, secret or
 * bank account builds a fresh gateway on the next request and the stale one is never used again.
 * The hash and the cache stay in process memory; credentials are never logged. A rotation therefore
 * starts a gateway that does not know the requests the old key created: those settle by their
 * webhook (verified with the secret in force when it arrives), not by status polling.
 *
 * A rotation (#109) also leaves the **retired webhook secret** readable for the overlap window.
 * The fingerprint includes it (and its retirement instant), so a cached gateway never verifies
 * with a stale pair; charging always uses the current `<secretRef>/api-key`, never the old one.
 *
 * Every call re-reads the store's credentials, so instances never disagree for long; the cost
 * is two secret reads per resolution, plus one during a rotation's overlap window, acceptable at
 * checkout rates.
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

    // Only read the retired secret while the account says there is one: after a rotation, until
    // the cleanup drops it. A missing ref here means the cleanup raced this resolution or the
    // rotation did not finish; the gateway then simply verifies only the current secret.
    const retiredAt = account.previousWebhookSecretRetiredAt;
    const previous = retiredAt === null ? null : await this.options.secrets.get(refs.previousWebhookSecret);
    const previousWebhookSecret = previous?.ok ? previous.value : null;
    if (previous !== null && !previous.ok && previous.error !== 'not-found') {
      this.options.logger.warn('previous webhook secret unavailable', {
        storeId: store.id,
        secretRef: account.secretRef,
        reason: previous.error,
      });
    }

    // The fingerprint covers the retired pair too: a cached gateway must not keep accepting a
    // secret the cleanup already dropped, nor miss a newer one a second rotation installed.
    const fingerprint = createHash('sha256')
      .update(
        JSON.stringify([
          apiKey.value,
          webhookSecret.value,
          account.bankAccountId,
          previousWebhookSecret,
          retiredAt?.getTime() ?? null,
        ]),
      )
      .digest('hex');
    const cached = this.cache.get(store.id);
    if (cached?.fingerprint === fingerprint) return cached.gateway;

    const gateway = new PeyCodiGateway({
      ...this.options.gatewayOptions,
      baseUrl: this.options.baseUrl,
      apiKey: apiKey.value,
      webhookSecret: webhookSecret.value,
      previousWebhookSecret,
      previousWebhookSecretRetiredAt: retiredAt,
      ...(this.options.webhookSecretOverlapMs === undefined
        ? {}
        : { webhookSecretOverlapMs: this.options.webhookSecretOverlapMs }),
      bankAccountId: account.bankAccountId,
      clock: this.options.clock,
      ids: this.options.ids,
      logger: this.options.logger,
    });
    this.cache.set(store.id, { fingerprint, gateway });
    return gateway;
  }
}
