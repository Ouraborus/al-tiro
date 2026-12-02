import {
  CODI_STATUSES,
  err,
  isValidPaymentAccountId,
  ok,
  type CodiStatus,
  type Result,
} from '@al-tiro/domain';
import type { WebhookError } from '../../application/ports/payment-gateway.js';
import type {
  BankAccountUpdatedEvent,
  BankAccountWebhookClaim,
} from '../../application/ports/payment-account-webhook.js';

/**
 * pey's `bank.account.updated` payload, shared by the real and the simulated parser. Both verify
 * the signature first and only then call this: every rule here applies to an authenticated body.
 *
 * Documented payload (docs.pey.mx): `{ type, bankAccountId, name, ownerType, ownerId, taxId?,
 * codiStatus, clabe, entity }`, where `ownerType` is `API_KEY` and `ownerId` is the owning
 * `apiKeyId`. `codiStatus` is documented as always `ACTIVE`; any known status is accepted so a
 * provider that starts reporting `ERROR` degrades instead of being silently ignored.
 */
export function parseBankAccountUpdated(
  body: string,
  deliveryId: string | null,
): Result<BankAccountUpdatedEvent, WebhookError> {
  const payload = parseRecord(body);
  if (!payload) return err('malformed-payload');
  if (payload['type'] !== 'bank.account.updated') return err('unsupported-event');

  const bankAccountId = payload['bankAccountId'];
  if (typeof bankAccountId !== 'string' || !isValidPaymentAccountId(bankAccountId)) {
    return err('malformed-payload');
  }

  const rawStatus = payload['codiStatus'];
  if (typeof rawStatus !== 'string' || !(CODI_STATUSES as readonly string[]).includes(rawStatus)) {
    return err('malformed-payload');
  }

  const apiKeyId = apiKeyIdOf(payload);
  if (apiKeyId === 'malformed') return err('malformed-payload');

  const bodyId = payload['id'];
  return ok({
    type: 'bank.account.updated',
    eventId: deliveryId ?? (typeof bodyId === 'string' && bodyId.length > 0 ? bodyId : null),
    bankAccountId,
    apiKeyId,
    codiStatus: rawStatus as CodiStatus,
  });
}

/**
 * The ids the payload claims, read before verification to pick the store whose secret must check
 * the signature. Anything implausible is dropped instead of being used as a lookup key.
 */
export function bankAccountUpdatedClaim(body: string): BankAccountWebhookClaim | null {
  const payload = parseRecord(body);
  if (!payload || payload['type'] !== 'bank.account.updated') return null;
  const apiKeyId = apiKeyIdOf(payload);
  const bankAccountId = payload['bankAccountId'];
  return {
    apiKeyId: apiKeyId === 'malformed' ? null : apiKeyId,
    bankAccountId:
      typeof bankAccountId === 'string' && isValidPaymentAccountId(bankAccountId) ? bankAccountId : null,
  };
}

/**
 * The key id that owns the account: pey names it as `ownerId` when `ownerType` is `API_KEY`
 * (the webhook's documented shape), and some payloads carry it directly as `apiKeyId`.
 */
function apiKeyIdOf(payload: Record<string, unknown>): string | null | 'malformed' {
  const direct = payload['apiKeyId'];
  if (direct !== undefined) {
    if (typeof direct !== 'string') return 'malformed';
    return isValidPaymentAccountId(direct) ? direct : null;
  }

  const ownerType = payload['ownerType'];
  const ownerId = payload['ownerId'];
  if (ownerType !== undefined && typeof ownerType !== 'string') return 'malformed';
  if (ownerId !== undefined && typeof ownerId !== 'string') return 'malformed';
  // Accounts registered through the portal or another owner type are not keyed to an API key.
  if (ownerType !== undefined && ownerType !== 'API_KEY') return null;
  if (ownerId === undefined || ownerId.length === 0) return null;
  return isValidPaymentAccountId(ownerId) ? ownerId : 'malformed';
}

function parseRecord(body: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(body);
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}
