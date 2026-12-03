import type { CodiStatus, Result, Store } from '@al-tiro/domain';
import type { RawWebhook, WebhookError, WebhookSecretMatch } from './payment-gateway.js';

/**
 * A verified `bank.account.updated` delivery: pey reported a new state for the merchant's bank
 * account. pey's documentation says the webhook only fires on the transition to `ACTIVE` (and
 * that `codiStatus` is always `ACTIVE` there), but the payload is parsed for every known status
 * so an `ERROR`/`PROCESSING` delivery is handled instead of misread as activation.
 */
export interface BankAccountUpdatedEvent {
  readonly type: 'bank.account.updated';
  /** The delivery's id (Standard Webhooks `webhook-id`, or the simulated provider's body id). */
  readonly eventId: string | null;
  readonly bankAccountId: string;
  /** pey's `apiKeyId` for the key that owns the account, when the payload names it. */
  readonly apiKeyId: string | null;
  readonly codiStatus: CodiStatus;
  /** `previous` when the retired webhook secret verified this delivery (rotation overlap). */
  readonly verifiedWith?: WebhookSecretMatch;
}

/**
 * Port: authenticates and parses one store's `bank.account.updated` deliveries. The signature is
 * verified with **that store's** webhook secret before any field is trusted, exactly like
 * `PaymentGateway.parseWebhook` does for payments.
 *
 * Adapters: `PeyBankAccountUpdatedParser` (Standard Webhooks) and `FakeBankAccountUpdatedParser`
 * (the simulated provider's HMAC), both passing
 * `apps/api/test/contracts/payment-account-webhook-parser.contract.ts`.
 */
export interface PaymentAccountWebhookParser {
  parse(webhook: RawWebhook): Result<BankAccountUpdatedEvent, WebhookError>;
}

/**
 * Port: builds the parser of one store from its own credentials. A store without a connected
 * account (or whose webhook secret cannot be read) answers `store-not-connected`, and the
 * delivery is ignored: there is no secret with which to authenticate it.
 */
export interface PaymentAccountWebhookParsers {
  forStore(store: Store): Promise<Result<PaymentAccountWebhookParser, 'store-not-connected'>>;
}

/**
 * The ids a delivery **claims** before its signature is verified. They are only used to select
 * whose secret checks the signature: a forged claim fails verification with the claimed store's
 * secret, so the claim never decides what the event means.
 */
export interface BankAccountWebhookClaim {
  readonly apiKeyId: string | null;
  readonly bankAccountId: string | null;
}

/** Port: reads the claimed ids of an account-lifecycle delivery (the untrusted peek only). */
export interface BankAccountWebhookHint {
  claimOf(webhook: RawWebhook): BankAccountWebhookClaim | null;
}
