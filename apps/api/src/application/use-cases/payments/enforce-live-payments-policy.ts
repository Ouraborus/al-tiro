import { paymentAccount, paymentAccountSecretRefs, type PaymentAccount, type Store } from '@al-tiro/domain';
import type { LivePaymentsPolicy } from '../../ports/live-payments-policy.js';
import type { Logger } from '../../ports/logger.js';
import type { StoreRepository } from '../../ports/repositories/store-repository.js';
import type { SecretStore } from '../../ports/secret-store.js';
import { forgetStoredCredentials, SIMULATED_CODI_STATUS } from '../merchant/hackathon-demo-mode.js';

export interface EnforceLivePaymentsPolicyDependencies {
  readonly stores: StoreRepository;
  readonly secrets: SecretStore;
  readonly livePayments: LivePaymentsPolicy;
  readonly logger?: Logger;
}

export interface EnforceLivePaymentsPolicyResult {
  /** Stores moved from `live` to `demo`. */
  readonly demoted: number;
  /** Stores whose stored third-party credentials and pey identifiers were dropped. */
  readonly purged: number;
}

/**
 * HACKATHON(#31): remove after Hackatón México 2026
 *
 * Run at boot and on every maintenance pass. For every store the `LivePaymentsPolicy` does not
 * allow (#31):
 *
 * 1. A store recorded `live` goes back to `demo`, so the record, and what the shopper and the
 *    merchant are told, match what the gateway resolver already does.
 * 2. Whatever a third party's connection left behind is dropped: the stored API key and webhook
 *    secrets (current and retired) are deleted, and the account loses its pey key id and bank
 *    account id, becoming the simulated account the demo-mode connect creates. The hackathon rules
 *    tie the project to one team member's credentials (§8.1), so nothing of anybody else's is kept
 *    or used, not even unused: without the key id no pey delivery is routed to the store.
 *
 * Idempotent: a store already in demo mode with a simulated account is untouched, and so is a store
 * the policy allows. A failure on one store is logged and skipped (it is retried on the next pass).
 * Only ids and refs are logged, never a secret value.
 */
export class EnforceLivePaymentsPolicy {
  constructor(private readonly deps: EnforceLivePaymentsPolicyDependencies) {}

  async execute(): Promise<EnforceLivePaymentsPolicyResult> {
    let demoted = 0;
    let purged = 0;
    for (const store of await this.deps.stores.list()) {
      if (this.deps.livePayments.allowsLive(store.id)) continue;
      let current = store;
      if (current.paymentMode === 'live') {
        current = current.withPaymentMode('demo');
        demoted += 1;
        this.deps.logger?.warn('store outside the live-payments allowlist moved to simulated payments', {
          storeId: store.id,
        });
      }
      const account = current.paymentAccount;
      if (account !== null && (await this.holdsThirdPartyData(account))) {
        const simulated = await this.purge(current, account);
        if (simulated) {
          current = simulated;
          purged += 1;
        }
      }
      if (current !== store) await this.deps.stores.save(current);
    }
    return { demoted, purged };
  }

  /** Pey identifiers on the record, or anything in the secret store under the account's refs. */
  private async holdsThirdPartyData(account: PaymentAccount): Promise<boolean> {
    if (account.apiKeyId !== null || account.bankAccountId !== null) return true;
    const refs = paymentAccountSecretRefs(account);
    for (const ref of [refs.apiKey, refs.webhookSecret, refs.previousWebhookSecret]) {
      const found = await this.deps.secrets.get(ref);
      // `not-found` is the clean state; anything else (a value, a corrupted record, an outage)
      // is treated as "there may be something": the delete below is idempotent.
      if (!found.ok && found.error === 'not-found') continue;
      return true;
    }
    return false;
  }

  /** Returns the store with its simulated account, or `null` when it could not be purged. */
  private async purge(store: Store, account: PaymentAccount): Promise<Store | null> {
    const forgotten = await forgetStoredCredentials(this.deps.secrets, account, this.deps.logger);
    if (!forgotten.ok) return null; // already logged; retried on the next pass
    const simulated = paymentAccount({
      provider: account.provider,
      apiKeyId: null,
      bankAccountId: null,
      secretRef: account.secretRef,
      webhookUrl: account.webhookUrl,
      codiStatus: SIMULATED_CODI_STATUS,
      connectedAt: account.connectedAt,
    });
    if (!simulated.ok) {
      this.deps.logger?.error('could not build the simulated account of a store outside the allowlist', {
        storeId: store.id,
      });
      return null;
    }
    this.deps.logger?.warn('third-party payment credentials dropped from a store outside the allowlist', {
      storeId: store.id,
      secretRef: account.secretRef,
      hadApiKeyId: account.apiKeyId !== null,
      hadBankAccountId: account.bankAccountId !== null,
    });
    return store.connectPaymentAccount(simulated.value).withPaymentMode('demo');
  }
}
