import { err, type Clock, type Result } from '@al-tiro/domain';
import type { Logger } from '../../application/ports/logger.js';
import type {
  BankAccountUpdatedEvent,
  PaymentAccountWebhookParser,
} from '../../application/ports/payment-account-webhook.js';
import type { RawWebhook, WebhookError } from '../../application/ports/payment-gateway.js';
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
  readonly clock: Clock;
  readonly logger?: Logger;
  readonly webhookToleranceSeconds?: number;
}

/**
 * pey's `bank.account.updated` deliveries behind `PaymentAccountWebhookParser` (Standard
 * Webhooks, exactly like the payment webhook): the raw body is authenticated before the payload
 * is parsed, and the delivery id comes from the `webhook-id` header.
 */
export class PeyBankAccountUpdatedParser implements PaymentAccountWebhookParser {
  constructor(private readonly options: PeyBankAccountUpdatedParserOptions) {}

  parse(webhook: RawWebhook): Result<BankAccountUpdatedEvent, WebhookError> {
    const verified = verifyStandardWebhook({
      secret: this.options.webhookSecret,
      headers: webhook.headers,
      body: webhook.body,
      now: this.options.clock.now(),
      toleranceSeconds: this.options.webhookToleranceSeconds ?? DEFAULT_WEBHOOK_TOLERANCE_SECONDS,
    });
    if (!verified) {
      this.options.logger?.warn('account webhook rejected', { reason: 'invalid-signature' });
      return err('invalid-signature');
    }
    return parseBankAccountUpdated(webhook.body, header(webhook.headers, WEBHOOK_ID_HEADER) ?? null);
  }
}
