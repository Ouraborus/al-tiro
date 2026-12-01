import { describe, expect, it } from 'vitest';
import {
  signStandardWebhook,
  verifyStandardWebhook,
} from '../../../../src/adapters/payments/pey/standard-webhooks.js';

const secret = `whsec_${Buffer.from('al-tiro-test-secret').toString('base64')}`;
const now = new Date('2026-12-01T12:00:00.000Z');
const timestamp = Math.floor(now.getTime() / 1_000);
const body = '{"type":"codi.pn.payment_received","amount":1}';

const headers = (value: {
  id?: string;
  timestamp?: string;
  signature?: string;
}): Record<string, string | undefined> => ({
  'webhook-id': value.id ?? 'wh_1',
  'webhook-timestamp': value.timestamp ?? String(timestamp),
  'webhook-signature': value.signature ?? sign(),
});

const sign = (payload = body, id = 'wh_1', at = timestamp): string =>
  signStandardWebhook({ secret, id, timestamp: at, body: payload });

describe('Standard Webhooks verification', () => {
  it('accepts a fresh delivery signed with the shared secret', () => {
    expect(verifyStandardWebhook({ secret, headers: headers({}), body, now })).toBe(true);
  });

  it('accepts a plain (not base64) secret, as used in local tests', () => {
    const plain = 'local-secret';
    const signature = signStandardWebhook({ secret: plain, id: 'wh_1', timestamp, body });
    expect(verifyStandardWebhook({ secret: plain, headers: headers({ signature }), body, now })).toBe(true);
  });

  it('rejects a body that changed after signing', () => {
    expect(
      verifyStandardWebhook({
        secret,
        headers: headers({}),
        body: `${body} `,
        now,
      }),
    ).toBe(false);
  });

  it('rejects a delivery older than the tolerance (replay)', () => {
    const stale = timestamp - 301;
    expect(
      verifyStandardWebhook({
        secret,
        headers: headers({ timestamp: String(stale), signature: sign(body, 'wh_1', stale) }),
        body,
        now,
      }),
    ).toBe(false);
  });

  it('rejects a delivery dated too far in the future', () => {
    const future = timestamp + 301;
    expect(
      verifyStandardWebhook({
        secret,
        headers: headers({ timestamp: String(future), signature: sign(body, 'wh_1', future) }),
        body,
        now,
      }),
    ).toBe(false);
  });

  it('accepts the delivery when one of several signatures matches', () => {
    const good = sign();
    const signature = `v1,${Buffer.from('nope').toString('base64')} ${good}`;
    expect(verifyStandardWebhook({ secret, headers: headers({ signature }), body, now })).toBe(true);
  });

  it('rejects a missing signature, id or timestamp', () => {
    for (const missing of ['webhook-id', 'webhook-timestamp', 'webhook-signature'] as const) {
      const partial = Object.fromEntries(Object.entries(headers({})).filter(([name]) => name !== missing));
      expect(verifyStandardWebhook({ secret, headers: partial, body, now })).toBe(false);
    }
  });

  it('ignores signatures with an unknown version', () => {
    const signature = `v2,${Buffer.from('anything').toString('base64')}`;
    expect(verifyStandardWebhook({ secret, headers: headers({ signature }), body, now })).toBe(false);
  });

  it('rejects a signature computed with another secret', () => {
    const other = signStandardWebhook({
      secret: `whsec_${Buffer.from('another-secret').toString('base64')}`,
      id: 'wh_1',
      timestamp,
      body,
    });
    expect(verifyStandardWebhook({ secret, headers: headers({ signature: other }), body, now })).toBe(false);
  });
});
