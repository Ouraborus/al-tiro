import type { StoreId } from '@al-tiro/domain';
import type { OperationCounters } from '../../ports/operation-counters.js';
import type { RawWebhook } from '../../ports/payment-gateway.js';
import type { BankAccountWebhookResult, HandleBankAccountWebhook } from './handle-bank-account-webhook.js';
import type { HandlePaymentWebhook, WebhookResult } from './handle-payment-webhook.js';

/** Both provider deliveries answer in the same vocabulary; the route only cares about rejections. */
export type ProviderWebhookResult = WebhookResult | BankAccountWebhookResult;

export interface HandleProviderWebhookDependencies {
  readonly payments: HandlePaymentWebhook;
  readonly bankAccounts: HandleBankAccountWebhook;
  /** Money-path counters (#187): webhook outcomes for `/health`. */
  readonly counters: OperationCounters;
}

/**
 * Entry point for the provider's webhooks. Both delivery families arrive on the same URL, so the
 * single place that reads the body to decide **which** handler parses it lives here.
 *
 * The `type` is an untrusted claim, exactly like the `apiKeyId` used for routing: it only selects
 * a handler, and that handler authenticates the body before reading any field. A malformed body
 * is not a lifecycle event and falls through to the payment path, which rejects it like a bad
 * signature.
 */
export class HandleProviderWebhook {
  constructor(private readonly deps: HandleProviderWebhookDependencies) {}

  async execute(pathStoreId: StoreId | null, webhook: RawWebhook): Promise<ProviderWebhookResult> {
    const result =
      claimedWebhookType(webhook.body) === 'bank.account.updated'
        ? await this.deps.bankAccounts.execute(pathStoreId, webhook)
        : await this.deps.payments.execute(pathStoreId, webhook);
    this.count(result);
    return result;
  }

  /**
   * Settles a checkout created against the simulated bank (#397) with the signed webhook the
   * simulated provider produced. The dev/demo-bank route is the only caller; it is counted like
   * any other delivery, so the money-path counters keep explaining the simulated flow too.
   */
  async executeSimulated(storeId: StoreId, webhook: RawWebhook): Promise<WebhookResult> {
    const result = await this.deps.payments.settleSimulated(storeId, webhook);
    this.count(result);
    return result;
  }

  /**
   * One bucket per delivery so the numbers explain an incident at a glance: a plateau of
   * `accepted` with a rising `rejected` is a provider-side change; `duplicate` means idempotency
   * is doing its job. `needs-review` is counted by `PaymentSettlement` itself, where the cause
   * (an outcome the checkout state cannot accept) is known, so it is not counted again here.
   */
  private count(result: ProviderWebhookResult): void {
    switch (result.status) {
      case 'rejected':
        this.deps.counters.increment('webhooksRejected');
        break;
      case 'ignored':
        this.deps.counters.increment('webhooksIgnored');
        break;
      case 'duplicate':
        this.deps.counters.increment('webhooksDuplicate');
        break;
      case 'applied':
        this.deps.counters.increment('webhooksAccepted');
        break;
      case 'needs-review':
        // Counted as `settlementsNeedsReview` by PaymentSettlement: one delivery, one cause.
        break;
    }
  }
}

/** The event type a delivery claims, read only to choose the handler (never trusted as content). */
export function claimedWebhookType(body: string): string | null {
  try {
    const payload: unknown = JSON.parse(body);
    if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return null;
    const type = (payload as Record<string, unknown>)['type'];
    return typeof type === 'string' ? type : null;
  } catch {
    return null;
  }
}
