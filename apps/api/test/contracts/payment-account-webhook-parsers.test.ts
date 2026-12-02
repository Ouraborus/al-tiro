import { FixedClock } from '@al-tiro/testing';
import { describe, expect, it } from 'vitest';
import { FakeBankAccountUpdatedParser } from '../../src/adapters/payments/fake-bank-account-updated-parser.js';
import { FAKE_SIGNATURE_HEADER } from '../../src/adapters/payments/fake-payment-gateway.js';
import { PeyBankAccountUpdatedParser } from '../../src/adapters/payments/pey-bank-account-updated-parser.js';
import { signStandardWebhook } from '../../src/adapters/payments/pey/standard-webhooks.js';
import { signHmacSha256 } from '../../src/adapters/payments/webhook-signature.js';
import {
  describePaymentAccountWebhookParserContract,
  type PaymentAccountWebhookParserHarness,
} from './payment-account-webhook-parser.contract.js';

const CLOCK = new FixedClock('2026-12-02T12:00:00.000Z');
const DELIVERY_ID = 'evt_01JACCOUNT';

/** The provider's documented payload; `id` is what the simulated provider adds (pey uses headers). */
const payload = (overrides: Record<string, unknown> = {}): string =>
  JSON.stringify({
    id: DELIVERY_ID,
    type: 'bank.account.updated',
    bankAccountId: '01JBANK',
    name: 'Empresa SA de CV',
    ownerType: 'API_KEY',
    ownerId: '01JKEY',
    codiStatus: 'ACTIVE',
    clabe: '012180001234567899',
    entity: 'BUSINESS',
    ...overrides,
  });

/** pey: Standard Webhooks (headers `webhook-id`, `webhook-timestamp`, `webhook-signature`). */
describePaymentAccountWebhookParserContract('pey', (): PaymentAccountWebhookParserHarness => {
  return {
    parser: (secret) => new PeyBankAccountUpdatedParser({ webhookSecret: secret, clock: CLOCK }),
    sign: (secret, body) => {
      const id = DELIVERY_ID;
      const timestamp = Math.floor(CLOCK.now().getTime() / 1_000);
      return {
        'content-type': 'application/json',
        'webhook-id': id,
        'webhook-timestamp': String(timestamp),
        'webhook-signature': signStandardWebhook({ secret, id, timestamp, body }),
      };
    },
    body: payload,
  };
});

describePaymentAccountWebhookParserContract('fake', (): PaymentAccountWebhookParserHarness => {
  return {
    parser: (secret) => new FakeBankAccountUpdatedParser({ webhookSecret: secret }),
    sign: (secret, body) => ({
      'content-type': 'application/json',
      [FAKE_SIGNATURE_HEADER]: signHmacSha256(secret, body),
    }),
    body: payload,
  };
});

describe('PeyBankAccountUpdatedParser', () => {
  it('takes the delivery id from the Standard Webhooks header', () => {
    const body = payload();
    const timestamp = Math.floor(CLOCK.now().getTime() / 1_000);
    const parsed = new PeyBankAccountUpdatedParser({
      webhookSecret: 'whsec_pey',
      clock: CLOCK,
    }).parse({
      body,
      headers: {
        'webhook-id': 'evt_from_header',
        'webhook-timestamp': String(timestamp),
        'webhook-signature': signStandardWebhook({
          secret: 'whsec_pey',
          id: 'evt_from_header',
          timestamp,
          body,
        }),
      },
    });
    expect(parsed.ok && parsed.value.eventId).toBe('evt_from_header');
  });

  it('rejects a delivery outside the tolerance window (a replay)', () => {
    const body = payload();
    const staleTimestamp = Math.floor(CLOCK.now().getTime() / 1_000) - 3_600;
    const parsed = new PeyBankAccountUpdatedParser({
      webhookSecret: 'whsec_pey',
      clock: CLOCK,
    }).parse({
      body,
      headers: {
        'webhook-id': DELIVERY_ID,
        'webhook-timestamp': String(staleTimestamp),
        'webhook-signature': signStandardWebhook({
          secret: 'whsec_pey',
          id: DELIVERY_ID,
          timestamp: staleTimestamp,
          body,
        }),
      },
    });
    expect(parsed).toEqual({ ok: false, error: 'invalid-signature' });
  });
});
