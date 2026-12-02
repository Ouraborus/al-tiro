import type { StoreId } from '@al-tiro/domain';
import type { RawWebhook } from '../../ports/payment-gateway.js';
import type { BankAccountWebhookResult, HandleBankAccountWebhook } from './handle-bank-account-webhook.js';
import type { HandlePaymentWebhook, WebhookResult } from './handle-payment-webhook.js';

/** Both provider deliveries answer in the same vocabulary; the route only cares about rejections. */
export type ProviderWebhookResult = WebhookResult | BankAccountWebhookResult;

export interface HandleProviderWebhookDependencies {
  readonly payments: HandlePaymentWebhook;
  readonly bankAccounts: HandleBankAccountWebhook;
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

  execute(pathStoreId: StoreId | null, webhook: RawWebhook): Promise<ProviderWebhookResult> {
    return claimedWebhookType(webhook.body) === 'bank.account.updated'
      ? this.deps.bankAccounts.execute(pathStoreId, webhook)
      : this.deps.payments.execute(pathStoreId, webhook);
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
