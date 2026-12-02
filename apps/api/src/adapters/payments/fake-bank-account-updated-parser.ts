import { err, type Result } from '@al-tiro/domain';
import type {
  BankAccountUpdatedEvent,
  PaymentAccountWebhookParser,
} from '../../application/ports/payment-account-webhook.js';
import type { RawWebhook, WebhookError } from '../../application/ports/payment-gateway.js';
import { parseBankAccountUpdated } from './bank-account-updated-payload.js';
import { FAKE_SIGNATURE_HEADER } from './fake-payment-gateway.js';
import { header, verifyHmacSha256 } from './webhook-signature.js';

export interface FakeBankAccountUpdatedParserOptions {
  /** The simulated provider's signing secret (the same one `FakePaymentGateway` uses). */
  readonly webhookSecret: string;
}

/**
 * `bank.account.updated` deliveries of the simulated provider (ADAPTERS=fake), behind the same
 * port as pey's parser. It authenticates the body with the fake HMAC (`x-fake-signature`), so a
 * test or the demo can play the provider by signing the payload it would send.
 */
export class FakeBankAccountUpdatedParser implements PaymentAccountWebhookParser {
  constructor(private readonly options: FakeBankAccountUpdatedParserOptions) {}

  parse(webhook: RawWebhook): Result<BankAccountUpdatedEvent, WebhookError> {
    if (
      !verifyHmacSha256(
        this.options.webhookSecret,
        webhook.body,
        header(webhook.headers, FAKE_SIGNATURE_HEADER),
      )
    ) {
      return err('invalid-signature');
    }
    // The simulated provider puts the delivery id in the body (`id`); see `parseBankAccountUpdated`.
    return parseBankAccountUpdated(webhook.body, null);
  }
}
