import { isValidPaymentAccountId } from '@al-tiro/domain';
import type { RawWebhook } from '../../application/ports/payment-gateway.js';
import type { WebhookAccountHint } from '../../application/ports/webhook-account-hint.js';

/** pey puts the merchant key id at the top level of every CoDi webhook (`apiKeyId`). */
export class PeyWebhookAccountHint implements WebhookAccountHint {
  accountOf(webhook: RawWebhook): string | null {
    const payload = parse(webhook.body);
    return payload ? plausible(payload['apiKeyId']) : null;
  }
}

/** The in-memory provider nests it under `data.account_id`, like the rest of its payload. */
export class FakeWebhookAccountHint implements WebhookAccountHint {
  accountOf(webhook: RawWebhook): string | null {
    const data = parse(webhook.body)?.['data'];
    return isRecord(data) ? plausible(data['account_id']) : null;
  }
}

function parse(body: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(body);
    return isRecord(value) ? value : null;
  } catch {
    return null;
  }
}

function plausible(value: unknown): string | null {
  return typeof value === 'string' && isValidPaymentAccountId(value) ? value : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
