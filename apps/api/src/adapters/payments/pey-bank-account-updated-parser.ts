import {
  WEBHOOK_SECRET_OVERLAP_MS,
  err,
  isWebhookSecretOverlapActive,
  ok,
  type Clock,
  type Result,
} from '@al-tiro/domain';
import type { Logger } from '../../application/ports/logger.js';
import type {
  BankAccountUpdatedEvent,
  PaymentAccountWebhookParser,
} from '../../application/ports/payment-account-webhook.js';
import type {
  RawWebhook,
  WebhookError,
  WebhookSecretMatch,
} from '../../application/ports/payment-gateway.js';
import { parseBankAccountUpdated } from './bank-account-updated-payload.js';
import { header } from './webhook-signature.js';
import {
  DEFAULT_WEBHOOK_TOLERANCE_SECONDS,
  WEBHOOK_ID_HEADER,
  verifyStandardWebhook,
} from './pey/standard-webhooks.js';

export interface PeyBankAccountUpdatedParserOptions {
  /** The store's own `whsec_…` secret; its payment webhook uses the same one. */
  readonly webhookSecret: string;
  /**
   * The retired `whsec_…` of a rotation (#109, ADR-0010), accepted only while the overlap window
   * is open. A delivery signed with it is authentic and reported as `verifiedWith: 'previous'`.
   */
  readonly previousWebhookSecret?: string | null;
  /** When the retired secret was retired; required for it to be accepted at all. */
  readonly previousWebhookSecretRetiredAt?: Date | null;
  /** How long a retired secret keeps authenticating deliveries; defaults to the domain constant. */
  readonly webhookSecretOverlapMs?: number;
  readonly clock: Clock;
  readonly logger?: Logger;
  readonly webhookToleranceSeconds?: number;
}

/**
 * pey's `bank.account.updated` deliveries behind `PaymentAccountWebhookParser` (Standard
 * Webhooks, exactly like the payment webhook): the raw body is authenticated before the payload
 * is parsed, and the delivery id comes from the `webhook-id` header.
 *
 * A rotation keeps the retired webhook secret for an overlap window (#109): the current secret is
 * tried first, then the retired one while the window is open. A delivery accepted with the
 * retired secret is authentic for the previous provider key, so it reports which secret matched
 * (never the secret itself) and the caller accepts the account id it claims.
 */
export class PeyBankAccountUpdatedParser implements PaymentAccountWebhookParser {
  constructor(private readonly options: PeyBankAccountUpdatedParserOptions) {}

  parse(webhook: RawWebhook): Result<BankAccountUpdatedEvent, WebhookError> {
    const now = this.options.clock.now();
    const verifiedWith = this.verifySignature(webhook, now);
    if (verifiedWith === null) {
      this.options.logger?.warn('account webhook rejected', { reason: 'invalid-signature' });
      return err('invalid-signature');
    }
    const parsed = parseBankAccountUpdated(webhook.body, header(webhook.headers, WEBHOOK_ID_HEADER) ?? null);
    if (!parsed.ok) return parsed;

    if (verifiedWith === 'previous') {
      // The retired secret verified the delivery: accepted by design for the overlap window, and
      // logged as such. Ids only; the secret is never logged.
      this.options.logger?.info('account webhook verified with the previous webhook secret', {
        verifiedWith: 'previous',
        eventId: parsed.value.eventId,
        bankAccountId: parsed.value.bankAccountId,
        apiKeyId: parsed.value.apiKeyId,
        retiredAt: this.options.previousWebhookSecretRetiredAt?.toISOString() ?? null,
      });
    }
    return ok({ ...parsed.value, verifiedWith });
  }

  /**
   * The secret that authenticates `webhook`: the current one first, then the retired one of a
   * rotation while its overlap window is open. `null` means forged or expired.
   */
  private verifySignature(webhook: RawWebhook, now: Date): WebhookSecretMatch | null {
    const toleranceSeconds = this.options.webhookToleranceSeconds ?? DEFAULT_WEBHOOK_TOLERANCE_SECONDS;
    if (this.matchesSecret(this.options.webhookSecret, webhook, now, toleranceSeconds)) return 'current';

    const previous = this.options.previousWebhookSecret ?? null;
    const retiredAt = this.options.previousWebhookSecretRetiredAt ?? null;
    const overlapMs = this.options.webhookSecretOverlapMs ?? WEBHOOK_SECRET_OVERLAP_MS;
    if (previous === null || !isWebhookSecretOverlapActive(retiredAt, now, overlapMs)) return null;
    return this.matchesSecret(previous, webhook, now, toleranceSeconds) ? 'previous' : null;
  }

  private matchesSecret(secret: string, webhook: RawWebhook, now: Date, toleranceSeconds: number): boolean {
    return verifyStandardWebhook({
      secret,
      headers: webhook.headers,
      body: webhook.body,
      now,
      toleranceSeconds,
    });
  }
}
