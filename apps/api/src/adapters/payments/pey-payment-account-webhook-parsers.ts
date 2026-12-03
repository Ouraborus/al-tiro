import {
  err,
  ok,
  ownsSecretRef,
  paymentAccountSecretRefs,
  type Clock,
  type Result,
  type Store,
} from '@al-tiro/domain';
import type { Logger } from '../../application/ports/logger.js';
import type {
  PaymentAccountWebhookParser,
  PaymentAccountWebhookParsers,
} from '../../application/ports/payment-account-webhook.js';
import type { SecretReader } from '../../application/ports/secret-store.js';
import { PeyBankAccountUpdatedParser } from './pey-bank-account-updated-parser.js';

export interface PeyPaymentAccountWebhookParsersOptions {
  /** Where each store's `whsec_…` lives (`<secretRef>/webhook-secret`), layered env-first for fixtures. */
  readonly secrets: SecretReader;
  readonly clock: Clock;
  readonly logger: Logger;
  /** How long a retired webhook secret keeps authenticating deliveries (rotation overlap). */
  readonly webhookSecretOverlapMs?: number;
  readonly webhookToleranceSeconds?: number;
}

/**
 * Builds the `bank.account.updated` parser of one store from **that store's** webhook secret: a
 * delivery is only accepted when it is signed with the secret of the account it claims, so one
 * merchant can never mark another merchant's account active or broken.
 *
 * The secrets are read on every delivery (the parser is cheap and the value must not be cached
 * across a rotation). During a rotation's overlap window (#109) the retired secret from
 * `<secretRef>/webhook-secret.previous` is read too, so an in-flight delivery signed with the
 * old secret still authenticates. A store with no account, a foreign ref or an unreadable
 * current secret answers `store-not-connected`: nothing can authenticate the delivery.
 */
export class PeyPaymentAccountWebhookParsers implements PaymentAccountWebhookParsers {
  constructor(private readonly options: PeyPaymentAccountWebhookParsersOptions) {}

  async forStore(store: Store): Promise<Result<PaymentAccountWebhookParser, 'store-not-connected'>> {
    const account = store.paymentAccount;
    if (account === null || account.provider !== 'pey') return err('store-not-connected');
    // Defense in depth for records written outside `Store.connectPaymentAccount`.
    if (!ownsSecretRef(store.id, account.secretRef)) {
      this.options.logger.error('store payment account points at foreign credentials', {
        storeId: store.id,
        secretRef: account.secretRef,
      });
      return err('store-not-connected');
    }

    const refs = paymentAccountSecretRefs(account);
    const secret = await this.options.secrets.get(refs.webhookSecret);
    if (!secret.ok) {
      this.options.logger.warn('store webhook secret unavailable', {
        storeId: store.id,
        secretRef: account.secretRef,
        reason: secret.error,
      });
      return err('store-not-connected');
    }

    const retiredAt = account.previousWebhookSecretRetiredAt;
    const previous = retiredAt === null ? null : await this.options.secrets.get(refs.previousWebhookSecret);
    const previousWebhookSecret = previous !== null && previous.ok ? previous.value : null;
    if (previous !== null && !previous.ok && previous.error !== 'not-found') {
      this.options.logger.warn('previous webhook secret unavailable', {
        storeId: store.id,
        secretRef: account.secretRef,
        reason: previous.error,
      });
    }

    return ok(
      new PeyBankAccountUpdatedParser({
        webhookSecret: secret.value,
        previousWebhookSecret,
        previousWebhookSecretRetiredAt: retiredAt,
        clock: this.options.clock,
        logger: this.options.logger,
        ...(this.options.webhookSecretOverlapMs === undefined
          ? {}
          : { webhookSecretOverlapMs: this.options.webhookSecretOverlapMs }),
        ...(this.options.webhookToleranceSeconds === undefined
          ? {}
          : { webhookToleranceSeconds: this.options.webhookToleranceSeconds }),
      }),
    );
  }
}
