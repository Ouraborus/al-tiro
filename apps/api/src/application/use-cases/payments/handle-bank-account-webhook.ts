import {
  withBankAccountId,
  withReportedCodiStatus,
  type Clock,
  type CodiStatus,
  type PaymentAccount,
  type Store,
  type StoreId,
} from '@al-tiro/domain';
import type { LivePaymentsPolicy } from '../../ports/live-payments-policy.js';
import type { Logger } from '../../ports/logger.js';
import type {
  BankAccountWebhookHint,
  PaymentAccountWebhookParsers,
} from '../../ports/payment-account-webhook.js';
import type { RawWebhook } from '../../ports/payment-gateway.js';
import type { Repositories } from '../../ports/repositories/index.js';

/**
 * - `applied`: the store's account state changed.
 * - `duplicate`: the delivery repeats the state we already have (idempotent, nothing saved).
 * - `ignored`: the delivery is authentic but says nothing about a store we manage.
 * - `rejected`: the delivery could not be authenticated.
 */
export type BankAccountWebhookResult =
  | { readonly status: 'rejected'; readonly reason: 'invalid-webhook' }
  | { readonly status: 'ignored' }
  | { readonly status: 'applied' }
  | { readonly status: 'duplicate' };

export interface HandleBankAccountWebhookDependencies {
  readonly repos: Repositories;
  /** Verifies the delivery with the resolved store's own webhook secret. */
  readonly parsers: PaymentAccountWebhookParsers;
  /** The untrusted claim, used only to pick whose secret verifies the delivery. */
  readonly hint: BankAccountWebhookHint;
  readonly clock: Clock;
  readonly logger: Logger;
  /** HACKATHON(#31): remove after Hackatón México 2026. Stores outside it never use pey credentials. */
  readonly livePayments: LivePaymentsPolicy;
}

/**
 * Handles `bank.account.updated` (pey's bank-account webhook), which arrives on the same URLs as
 * payments but is not a payment: it moves the merchant's `codiStatus` and can suspend or resume
 * the store.
 *
 * Routing mirrors the payment webhook: the claimed `apiKeyId` (or, when that is unknown, the
 * claimed `bankAccountId`) selects the store, then the store's own webhook secret authenticates
 * the body, and a verified delivery must describe that store's own account. An `ERROR` suspends
 * the account (`account-error`) so no charge is attempted; `ACTIVE` clears an account-error
 * suspension but does **not** flip the store to `live` — refresh/connect decide that, from a
 * plain `GET /bank-account/{id}` and a valid key. A delivery for an unknown store is
 * acknowledged and logged, never retried forever.
 */
export class HandleBankAccountWebhook {
  constructor(private readonly deps: HandleBankAccountWebhookDependencies) {}

  /** `pathStoreId` is the store named in the URL, or `null` on the store-independent endpoint. */
  async execute(pathStoreId: StoreId | null, webhook: RawWebhook): Promise<BankAccountWebhookResult> {
    const store = await this.route(pathStoreId, webhook);
    if (!store) return { status: 'ignored' };
    // HACKATHON(#31): remove after Hackatón México 2026
    // A store outside the allowlist uses no pey credentials at all (rules §8.1): its webhook secret
    // is never read here and nothing a delivery says is saved, even if an old key survives.
    if (!this.deps.livePayments.allowsLive(store.id)) {
      this.deps.logger.info('account webhook ignored for a store outside the live-payments allowlist', {
        storeId: store.id,
      });
      return { status: 'ignored' };
    }

    const parser = await this.deps.parsers.forStore(store);
    if (!parser.ok) {
      // A store can be known and still have no usable webhook secret (disconnected meanwhile):
      // there is nothing to authenticate the delivery with, so acknowledge it.
      this.deps.logger.warn('account webhook for a store without usable credentials', {
        storeId: store.id,
        bankAccountId: store.paymentAccount?.bankAccountId ?? null,
      });
      return { status: 'ignored' };
    }

    const parsed = parser.value.parse(webhook);
    if (!parsed.ok) {
      this.deps.logger.warn('account webhook rejected', { storeId: store.id, reason: parsed.error });
      return parsed.error === 'unsupported-event'
        ? { status: 'ignored' }
        : { status: 'rejected', reason: 'invalid-webhook' };
    }
    const event = parsed.value;

    const account = store.paymentAccount;
    if (account === null) return { status: 'ignored' };
    // Signed with this store's secret, but describing someone else's key or bank account: never
    // apply it. This is the cross-tenant guard the payment path has too. A delivery verified with
    // the retired webhook secret during a rotation overlap (#109) legitimately names the previous
    // key id, so it is accepted while the window is open.
    if (
      event.apiKeyId !== null &&
      account.apiKeyId !== null &&
      event.apiKeyId !== account.apiKeyId &&
      event.verifiedWith !== 'previous'
    ) {
      this.deps.logger.warn('account webhook for another payment key', {
        storeId: store.id,
        eventId: event.eventId,
        apiKeyId: event.apiKeyId,
      });
      return { status: 'ignored' };
    }
    if (account.bankAccountId !== null && account.bankAccountId !== event.bankAccountId) {
      this.deps.logger.warn('account webhook for another bank account', {
        storeId: store.id,
        eventId: event.eventId,
        bankAccountId: event.bankAccountId,
      });
      return { status: 'ignored' };
    }

    const updated = this.updatedStore(store, event.bankAccountId, event.codiStatus);
    if (sameAccount(account, updated.paymentAccount)) {
      this.deps.logger.info('account webhook already applied', {
        storeId: store.id,
        eventId: event.eventId,
        codiStatus: event.codiStatus,
      });
      return { status: 'duplicate' };
    }

    await this.deps.repos.stores.save(updated);
    this.deps.logger.info('payment account updated by webhook', {
      storeId: store.id,
      apiKeyId: updated.paymentAccount?.apiKeyId ?? null,
      bankAccountId: updated.paymentAccount?.bankAccountId ?? null,
      codiStatus: event.codiStatus,
      suspensionReason: updated.suspensionReason,
      eventId: event.eventId,
    });
    return { status: 'applied' };
  }

  /**
   * The account with the reported status. A key connected without its bank account id adopts the
   * one every verified delivery for that key names, so a later refresh can read the CoDi status
   * for real. `ERROR` degrades the store to the simulated provider and suspends it; `ACTIVE` only
   * clears an `account-error` suspension (a rejected key needs the merchant to reconnect, and
   * going back to `live` is a decision of refresh/connect, never of this webhook).
   */
  private updatedStore(store: Store, bankAccountId: string, codiStatus: CodiStatus): Store {
    const current = store.paymentAccount;
    if (current === null) return store;
    // A bank-account status never rewrites a suspension it did not cause: the account keeps its
    // reason and instant (ADR-0009 makes a key-rejected suspension sticky), and the caller reports
    // the delivery as a duplicate. Only the first ERROR on an unsuspended account suspends here.
    if (codiStatus === 'ERROR' && current.suspendedAt !== null) return store;
    const account = current.bankAccountId === null ? withBankAccountId(current, bankAccountId) : current;
    const updated = store.connectPaymentAccount(
      withReportedCodiStatus(account, codiStatus, this.deps.clock.now()),
    );
    // ERROR degrades the store to the simulated provider; ACTIVE only clears a state of the
    // account itself (a rejected key needs a new key or a verified refresh).
    return codiStatus === 'ERROR' ? updated.withPaymentMode('demo') : updated;
  }

  /**
   * Resolves the store a delivery claims: its key id first (a key belongs to one store), then its
   * bank account id (the event may arrive before the key id is configured), then the store in the
   * URL. The claim is untrusted until the parser verifies the signature with that store's secret.
   */
  private async route(pathStoreId: StoreId | null, webhook: RawWebhook): Promise<Store | null> {
    const claim = this.deps.hint.claimOf(webhook);
    if (claim?.apiKeyId) {
      const owner = await this.deps.repos.stores.findByApiKeyId(claim.apiKeyId);
      if (owner) return owner;
      this.deps.logger.warn('account webhook for an unregistered payment key', {
        apiKeyId: claim.apiKeyId,
        pathStoreId,
      });
    }
    if (claim?.bankAccountId) {
      const owner = await this.deps.repos.stores.findByBankAccountId(claim.bankAccountId);
      if (owner) return owner;
      this.deps.logger.warn('account webhook for an unregistered bank account', {
        bankAccountId: claim.bankAccountId,
        pathStoreId,
      });
    }
    if (pathStoreId === null) return null;
    return this.deps.repos.stores.findById(pathStoreId);
  }
}

/** True when the two accounts describe the same provider state (the event is a duplicate). */
function sameAccount(before: PaymentAccount, after: PaymentAccount | null): boolean {
  return (
    after !== null &&
    before.codiStatus === after.codiStatus &&
    before.bankAccountId === after.bankAccountId &&
    before.suspensionReason === after.suspensionReason &&
    before.suspendedAt?.getTime() === after.suspendedAt?.getTime()
  );
}
