import { describe, expect, it } from 'vitest';
import {
  WEBHOOK_SECRET_OVERLAP_MS,
  clearPreviousWebhookSecret,
  hasActivePreviousWebhookSecret,
  isWebhookSecretOverlapActive,
  paymentAccount,
  paymentAccountSecretRefs,
  previousWebhookSecretExpiresAt,
  rotatePaymentAccountSecrets,
  type PaymentAccount,
} from './payment-account.js';

const CONNECTED_AT = new Date('2026-12-01T12:00:00.000Z');
const ROTATED_AT = new Date('2026-12-02T12:00:00.000Z');

const connected = (overrides: Partial<Parameters<typeof paymentAccount>[0]> = {}): PaymentAccount => {
  const account = paymentAccount({
    provider: 'pey',
    apiKeyId: '01JKEYOLD',
    bankAccountId: '01JBANK',
    secretRef: 'store/store-1/pey',
    codiStatus: 'ACTIVE',
    connectedAt: CONNECTED_AT,
    ...overrides,
  });
  if (!account.ok) throw new Error(account.error);
  return account.value;
};

describe('paymentAccount rotation fields', () => {
  it('defaults both rotation instants to null, so an account that was never rotated restores', () => {
    expect(connected()).toMatchObject({
      webhookSecretRotatedAt: null,
      previousWebhookSecretRetiredAt: null,
    });
  });

  it('accepts a rotated pair and rejects a retired secret without a rotation', () => {
    const rotated = connected({
      webhookSecretRotatedAt: ROTATED_AT,
      previousWebhookSecretRetiredAt: ROTATED_AT,
    });
    expect(rotated).toMatchObject({
      webhookSecretRotatedAt: ROTATED_AT,
      previousWebhookSecretRetiredAt: ROTATED_AT,
    });

    expect(
      paymentAccount({
        provider: 'pey',
        apiKeyId: null,
        secretRef: 'store/store-1/pey',
        connectedAt: CONNECTED_AT,
        previousWebhookSecretRetiredAt: ROTATED_AT,
      }),
    ).toEqual({ ok: false, error: 'invalid-rotation' });
  });
});

describe('paymentAccountSecretRefs', () => {
  it('names the retired secret next to the current pair', () => {
    expect(paymentAccountSecretRefs({ secretRef: 'store/store-1/pey' })).toEqual({
      apiKey: 'store/store-1/pey/api-key',
      webhookSecret: 'store/store-1/pey/webhook-secret',
      previousWebhookSecret: 'store/store-1/pey/webhook-secret.previous',
    });
  });
});

describe('the overlap window', () => {
  it('is 24 hours by default', () => {
    expect(WEBHOOK_SECRET_OVERLAP_MS).toBe(24 * 60 * 60 * 1_000);
  });

  it('ends 24 h after the retired secret was retired, or never when there is none', () => {
    expect(previousWebhookSecretExpiresAt(connected())).toBeNull();
    const rotated = rotatePaymentAccountSecrets(connected(), {
      apiKeyId: '01JKEYNEW',
      bankAccountId: '01JBANK',
      codiStatus: 'ACTIVE',
      now: ROTATED_AT,
    });
    expect(previousWebhookSecretExpiresAt(rotated)).toEqual(
      new Date(ROTATED_AT.getTime() + WEBHOOK_SECRET_OVERLAP_MS),
    );
  });

  it('is open from the retirement instant up to, but not at, its end', () => {
    const retiredAt = ROTATED_AT;
    expect(isWebhookSecretOverlapActive(retiredAt, ROTATED_AT)).toBe(true);
    expect(isWebhookSecretOverlapActive(retiredAt, new Date(ROTATED_AT.getTime() + 1))).toBe(true);
    expect(
      isWebhookSecretOverlapActive(retiredAt, new Date(ROTATED_AT.getTime() + WEBHOOK_SECRET_OVERLAP_MS - 1)),
    ).toBe(true);
    expect(
      isWebhookSecretOverlapActive(retiredAt, new Date(ROTATED_AT.getTime() + WEBHOOK_SECRET_OVERLAP_MS)),
    ).toBe(false);
    expect(
      isWebhookSecretOverlapActive(
        retiredAt,
        new Date(ROTATED_AT.getTime() + WEBHOOK_SECRET_OVERLAP_MS + 60_000),
      ),
    ).toBe(false);
    // A retirement instant in the future is clock skew, not an open window.
    expect(isWebhookSecretOverlapActive(retiredAt, new Date(ROTATED_AT.getTime() - 1))).toBe(false);
    expect(isWebhookSecretOverlapActive(null, ROTATED_AT)).toBe(false);
  });

  it('honours a configured window, so adapters and the domain agree on the boundary', () => {
    expect(isWebhookSecretOverlapActive(ROTATED_AT, new Date(ROTATED_AT.getTime() + 1_000), 1_000)).toBe(
      false,
    );
    expect(isWebhookSecretOverlapActive(ROTATED_AT, new Date(ROTATED_AT.getTime() + 999), 1_000)).toBe(true);
  });

  it('exposes the predicate for a whole account, keeping it false after a cleanup', () => {
    const rotated = rotatePaymentAccountSecrets(connected(), {
      apiKeyId: '01JKEYNEW',
      bankAccountId: '01JBANK',
      codiStatus: 'ACTIVE',
      now: ROTATED_AT,
    });
    expect(hasActivePreviousWebhookSecret(rotated, ROTATED_AT)).toBe(true);
    expect(hasActivePreviousWebhookSecret(clearPreviousWebhookSecret(rotated), ROTATED_AT)).toBe(false);
  });
});

describe('rotatePaymentAccountSecrets', () => {
  it('installs the new identifiers and status, stamps both instants with the same now, and is immutable', () => {
    const before = connected();
    const rotated = rotatePaymentAccountSecrets(before, {
      apiKeyId: ' 01JKEYNEW ',
      bankAccountId: null,
      codiStatus: 'PENDING',
      now: ROTATED_AT,
    });

    expect(rotated).toMatchObject({
      provider: 'pey',
      apiKeyId: '01JKEYNEW',
      bankAccountId: null,
      secretRef: 'store/store-1/pey',
      codiStatus: 'PENDING',
      connectedAt: CONNECTED_AT,
      webhookSecretRotatedAt: ROTATED_AT,
      previousWebhookSecretRetiredAt: ROTATED_AT,
    });
    // The aggregate is immutable: the caller's account keeps the old pair.
    expect(before).toMatchObject({
      apiKeyId: '01JKEYOLD',
      codiStatus: 'ACTIVE',
      webhookSecretRotatedAt: null,
    });
  });

  it('keeps a suspension untouched: only the use case decides whether a rotation resumes it', () => {
    const suspended = connected({
      suspendedAt: new Date('2026-12-01T13:00:00.000Z'),
      suspensionReason: 'key-rejected',
    });
    const rotated = rotatePaymentAccountSecrets(suspended, {
      apiKeyId: '01JKEYNEW',
      bankAccountId: '01JBANK',
      codiStatus: 'ACTIVE',
      now: ROTATED_AT,
    });
    expect(rotated).toMatchObject({ suspendedAt: suspended.suspendedAt, suspensionReason: 'key-rejected' });
  });

  it('replaces the previous slot on a second rotation inside the window', () => {
    const first = rotatePaymentAccountSecrets(connected(), {
      apiKeyId: '01JKEYNEW',
      bankAccountId: '01JBANK',
      codiStatus: 'ACTIVE',
      now: ROTATED_AT,
    });
    const later = new Date(ROTATED_AT.getTime() + 60_000);
    const second = rotatePaymentAccountSecrets(first, {
      apiKeyId: '01JKEYNEWER',
      bankAccountId: '01JBANK',
      codiStatus: 'ACTIVE',
      now: later,
    });
    expect(second.webhookSecretRotatedAt).toEqual(later);
    expect(second.previousWebhookSecretRetiredAt).toEqual(later);
    expect(previousWebhookSecretExpiresAt(second)).toEqual(
      new Date(later.getTime() + WEBHOOK_SECRET_OVERLAP_MS),
    );
  });
});

describe('clearPreviousWebhookSecret', () => {
  it('drops only the retired instant; the rotation audit instant stays', () => {
    const rotated = rotatePaymentAccountSecrets(connected(), {
      apiKeyId: '01JKEYNEW',
      bankAccountId: '01JBANK',
      codiStatus: 'ACTIVE',
      now: ROTATED_AT,
    });
    const cleared = clearPreviousWebhookSecret(rotated);
    expect(cleared.webhookSecretRotatedAt).toEqual(ROTATED_AT);
    expect(cleared.previousWebhookSecretRetiredAt).toBeNull();
    expect(previousWebhookSecretExpiresAt(cleared)).toBeNull();
    // Idempotent: cleaning an already clean account returns it unchanged.
    expect(clearPreviousWebhookSecret(cleared)).toBe(cleared);
  });
});
