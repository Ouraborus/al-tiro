import type { RawWebhook } from './payment-gateway.js';

/**
 * Port: reads which provider account (pey's `apiKeyId`) a webhook **claims** to belong to,
 * before anything is verified. Implemented by `PeyWebhookAccountHint` (real) and
 * `FakeWebhookAccountHint` (in-memory provider).
 *
 * Contract:
 * - The answer is untrusted routing input. Callers use it only to choose whose secret verifies
 *   the delivery; they never act on it before the signature is checked with that secret.
 * - Returns `null` when the body is not JSON, has no account, or the value is not a plausible
 *   provider id (`isValidPaymentAccountId`). Never throws.
 */
export interface WebhookAccountHint {
  accountOf(webhook: RawWebhook): string | null;
}
