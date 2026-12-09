import {
  err,
  ok,
  paymentAccountSecretRefs,
  withCodiStatus,
  type Clock,
  type MerchantId,
  type PaymentAccount,
  type Result,
  type Store,
  type StoreId,
  type SuspensionReason,
} from '@al-tiro/domain';
import type { LivePaymentsPolicy } from '../../ports/live-payments-policy.js';
import type { Logger } from '../../ports/logger.js';
import type { PaymentAccountVerifier } from '../../ports/payment-account-verifier.js';
import type { StoreRepository } from '../../ports/repositories/store-repository.js';
import type { SecretReader } from '../../ports/secret-store.js';
import { SIMULATED_CODI_STATUS } from './hackathon-demo-mode.js';
import { findOwnedStore } from './store-access.js';

export interface RefreshPaymentAccountInput {
  readonly merchantId: MerchantId;
  readonly storeId: StoreId;
}

export type RefreshPaymentAccountError =
  | 'store-not-found'
  | 'fixture-store-managed'
  | 'store-not-connected'
  | 'payment-provider-unavailable'
  | 'internal-error';

export interface RefreshPaymentAccountDependencies {
  readonly stores: StoreRepository;
  /**
   * The deployment's fixture stores (`demo`, `katia`): their payment account is rebuilt from the
   * environment on every boot, so none of these use cases may change it (#332). Empty when the
   * deployment seeds no fixtures (ADR-0021), e.g. a production tenant deployment.
   */
  readonly fixtureStoreIds?: readonly StoreId[];
  readonly secrets: SecretReader;
  readonly verifier: PaymentAccountVerifier;
  readonly clock: Clock;
  /**
   * HACKATHON(#31): remove after Hackatón México 2026
   * Which stores may use their merchant's credentials with pey; the rest refresh in demo mode.
   */
  readonly livePayments: LivePaymentsPolicy;
  readonly logger?: Logger;
}

/**
 * Re-reads the merchant's account at pey after the bank has had time to activate the CoDi
 * registration (up to 5 business days) and flips the store when it can actually charge.
 *
 * - Key still valid and `codiStatus` exactly `ACTIVE`: `live`, and any suspension is cleared.
 * - Key valid but `PENDING` / `PROCESSING` / `ERROR`, or unknown (`null`, no bank account linked):
 *   stays `demo`. Unknown is not activation: without the account id we cannot confirm it. A
 *   suspension of the account itself is kept (only `ACTIVE` clears it).
 * - Key rejected or the bank account gone: the store degrades to `demo` **and is suspended**,
 *   so no later checkout charges through credentials pey no longer accepts (`key-rejected` /
 *   `account-error`). Reconnecting is what restores charging.
 *
 * A store outside the `LivePaymentsPolicy` refreshes in hackathon demo mode: no stored key is
 * read and pey is never asked; the simulated account reads `ACTIVE` and the store stays `demo`.
 */
export class RefreshPaymentAccount {
  constructor(private readonly deps: RefreshPaymentAccountDependencies) {}

  async execute(input: RefreshPaymentAccountInput): Promise<Result<Store, RefreshPaymentAccountError>> {
    const owned = await findOwnedStore(this.deps.stores, input.merchantId, input.storeId);
    if (!owned.ok) return err(owned.error);
    const store = owned.value;

    // A fixture store's pey account belongs to the deployment (rebuilt from PEY_* at boot): its
    // operator owner may read it, manage the catalog and metrics, but never this money route.
    if (this.deps.fixtureStoreIds?.includes(store.id) === true) return err('fixture-store-managed');

    const account = store.paymentAccount;
    if (account === null) return err('store-not-connected');

    // HACKATHON(#31): remove after Hackatón México 2026
    if (!this.deps.livePayments.allowsLive(store.id)) return this.refreshSimulated(store, input);

    const credentials = await this.readApiKey(account);
    if (credentials === null) return err('store-not-connected');

    const key = await this.deps.verifier.verifyApiKey(credentials);
    if (!key.ok) {
      if (key.error === 'provider-unavailable') return err('payment-provider-unavailable');
      // The key is revoked or wrong: the account cannot charge through it any more.
      await this.suspend(store, 'key-rejected');
      return err('store-not-connected');
    }

    let codiStatus = account.codiStatus;
    if (account.bankAccountId !== null) {
      const status = await this.deps.verifier.readCodiStatus(credentials, account.bankAccountId);
      if (!status.ok) {
        if (status.error === 'provider-unavailable') return err('payment-provider-unavailable');
        // The bank account is gone or revoked: the CoDi account itself cannot charge.
        await this.suspend(store, status.error === 'invalid-account' ? 'account-error' : 'key-rejected');
        return err('store-not-connected');
      }
      codiStatus = status.value;
    }

    const refreshed = codiStatus === null ? account : withCodiStatus(account, codiStatus);
    const paymentMode = codiStatus === 'ACTIVE' ? 'live' : 'demo';
    // Activation clears a suspension; the store only goes live on an explicitly ACTIVE account.
    const connected = store.connectPaymentAccount(refreshed).withPaymentMode(paymentMode);
    const updated = paymentMode === 'live' ? connected.resume() : connected;
    await this.deps.stores.save(updated);

    this.deps.logger?.info('merchant payment account refreshed', {
      storeId: updated.id,
      merchantId: input.merchantId,
      secretRef: account.secretRef,
      codiStatus,
      paymentMode,
    });
    return ok(updated);
  }

  /**
   * HACKATHON(#31): remove after Hackatón México 2026
   * The simulated account is always "activated": nothing waits on a bank, nothing reaches pey.
   */
  private async refreshSimulated(
    store: Store,
    input: RefreshPaymentAccountInput,
  ): Promise<Result<Store, RefreshPaymentAccountError>> {
    const account = store.paymentAccount;
    if (account === null) return err('store-not-connected');
    const updated = store
      .connectPaymentAccount(withCodiStatus(account, SIMULATED_CODI_STATUS))
      .withPaymentMode('demo')
      .resume();
    await this.deps.stores.save(updated);
    this.deps.logger?.info('merchant payment account refreshed in hackathon demo mode', {
      storeId: updated.id,
      merchantId: input.merchantId,
      codiStatus: SIMULATED_CODI_STATUS,
      paymentMode: 'demo',
    });
    return ok(updated);
  }

  private async readApiKey(account: PaymentAccount): Promise<string | null> {
    const refs = paymentAccountSecretRefs(account);
    const value = await this.deps.secrets.get(refs.apiKey);
    return value.ok ? value.value : null;
  }

  /** Blocks charging through credentials pey no longer accepts, and falls back to simulated. */
  private async suspend(store: Store, reason: SuspensionReason): Promise<void> {
    const suspended = store.withPaymentMode('demo').suspend(reason, this.deps.clock.now());
    await this.deps.stores.save(suspended);
    this.deps.logger?.warn('merchant payment account suspended', {
      storeId: store.id,
      secretRef: store.paymentAccount?.secretRef ?? null,
      reason,
    });
  }
}
