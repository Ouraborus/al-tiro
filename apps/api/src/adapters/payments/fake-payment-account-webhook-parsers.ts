import { err, ok, type Result, type Store } from '@al-tiro/domain';
import type {
  PaymentAccountWebhookParser,
  PaymentAccountWebhookParsers,
} from '../../application/ports/payment-account-webhook.js';
import { FakeBankAccountUpdatedParser } from './fake-bank-account-updated-parser.js';

export interface FakePaymentAccountWebhookParsersOptions {
  /**
   * The simulated provider's signing secret. Exactly like `FakePaymentGateway`, every store's
   * deliveries are checked with this one secret: fake mode has no per-merchant provider account.
   */
  readonly webhookSecret: string;
}

/** ADAPTERS=fake: verifies account deliveries with the simulated provider's secret. */
export class FakePaymentAccountWebhookParsers implements PaymentAccountWebhookParsers {
  constructor(private readonly options: FakePaymentAccountWebhookParsersOptions) {}

  async forStore(store: Store): Promise<Result<PaymentAccountWebhookParser, 'store-not-connected'>> {
    if (store.paymentAccount === null) return err('store-not-connected');
    return ok(new FakeBankAccountUpdatedParser({ webhookSecret: this.options.webhookSecret }));
  }
}
