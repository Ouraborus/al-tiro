import { FixedClock, SequentialIds } from '@al-tiro/testing';
import { describe, expect, it } from 'vitest';
import {
  FAKE_SIGNATURE_HEADER,
  FakePaymentGateway,
} from '../../src/adapters/payments/fake-payment-gateway.js';
import { FakeWebhookAccountHint } from '../../src/adapters/payments/webhook-account-hints.js';
import { describePaymentGatewayContract, validRequest } from './payment-gateway.contract.js';

const newFake = (clock: FixedClock = new FixedClock()) =>
  new FakePaymentGateway({ clock, ids: new SequentialIds(), webhookSecret: 'test-secret' });

describePaymentGatewayContract('FakePaymentGateway', async () => {
  const clock = new FixedClock();
  const fake = newFake(clock);
  return {
    gateway: fake,
    now: () => clock.now(),
    settle: async (id, outcome) => fake.settle(id, { type: outcome }),
    signedWebhook: (body) => ({ headers: { [FAKE_SIGNATURE_HEADER]: fake.sign(body) }, body }),
  };
});

describe('FakePaymentGateway scripting', () => {
  it('fails the next create once with a scripted provider error', async () => {
    const fake = newFake();
    fake.failNextCreate('provider-unavailable');
    expect(await fake.createRequest(validRequest())).toEqual({ ok: false, error: 'provider-unavailable' });
    expect((await fake.createRequest(validRequest())).ok).toBe(true);
  });

  it('expires requests relative to the injected clock', async () => {
    const fake = newFake();
    const result = await fake.createRequest(validRequest({ expiresInSeconds: 120 }));
    expect(result.ok && result.value.expiresAt.toISOString()).toBe('2026-12-01T12:02:00.000Z');
  });

  it('records a custom or empty payment reference', async () => {
    const fake = newFake();
    const a = await fake.createRequest(validRequest());
    const b = await fake.createRequest(validRequest());
    if (!a.ok || !b.ok) throw new Error('setup');
    const withRef = fake.parseWebhook(fake.settle(a.value.id, { type: 'paid', reference: 'SPEI-123' }));
    const withoutRef = fake.parseWebhook(fake.settle(b.value.id, { type: 'paid', reference: null }));
    expect(withRef.ok && withRef.value.type === 'paid' && withRef.value.reference).toBe('SPEI-123');
    expect(withoutRef.ok && withoutRef.value.type === 'paid' && withoutRef.value.reference).toBeNull();
  });

  it('refuses to settle a request twice with different outcomes, or unknown requests', async () => {
    const fake = newFake();
    const created = await fake.createRequest(validRequest());
    if (!created.ok) throw new Error('setup');
    fake.settle(created.value.id, { type: 'paid' });
    expect(() => fake.settle(created.value.id, { type: 'expired' })).toThrow(/already paid/);
    expect(() => fake.settle('nope' as never, { type: 'paid' })).toThrow(/Unknown/);
  });

  it('flags unsupported event types and invalid ids or dates', () => {
    const fake = newFake();
    const signed = (payload: unknown) => {
      const body = JSON.stringify(payload);
      return { headers: { [FAKE_SIGNATURE_HEADER]: fake.sign(body) }, body };
    };
    const data = { payment_request_id: 'pr-1', amount_centavos: 100, occurred_at: '2026-12-01T12:00:00Z' };
    expect(fake.parseWebhook(signed({ id: 'e1', type: 'payment_request.refunded', data }))).toEqual({
      ok: false,
      error: 'unsupported-event',
    });
    expect(
      fake.parseWebhook(
        signed({ id: 'e2', type: 'payment_request.paid', data: { ...data, payment_request_id: 'bad id' } }),
      ),
    ).toEqual({ ok: false, error: 'malformed-payload' });
    expect(
      fake.parseWebhook(
        signed({ id: 'e3', type: 'payment_request.paid', data: { ...data, occurred_at: 'never' } }),
      ),
    ).toEqual({ ok: false, error: 'malformed-payload' });
    expect(
      fake.parseWebhook(
        signed({ id: 'e4', type: 'payment_request.paid', data: { ...data, amount_centavos: -1 } }),
      ),
    ).toEqual({ ok: false, error: 'malformed-payload' });
  });
});

describe('FakePaymentGateway account routing', () => {
  it('stamps the simulated merchant account on its webhooks, readable before verification', async () => {
    const clock = new FixedClock();
    const fake = new FakePaymentGateway({
      clock,
      ids: new SequentialIds(),
      webhookSecret: 'test-secret',
      accountId: 'key_fake',
    });
    const created = await fake.createRequest(validRequest());
    if (!created.ok) throw new Error('setup');
    const webhook = fake.settle(created.value.id, { type: 'paid' });

    expect(new FakeWebhookAccountHint().accountOf(webhook)).toBe('key_fake');
    const event = fake.parseWebhook(webhook);
    expect(event.ok && event.value.accountId).toBe('key_fake');
  });

  it('sends no account by default, like the demo bank', async () => {
    const fake = newFake();
    const created = await fake.createRequest(validRequest());
    if (!created.ok) throw new Error('setup');
    const webhook = fake.settle(created.value.id, { type: 'paid' });

    expect(new FakeWebhookAccountHint().accountOf(webhook)).toBeNull();
    expect(new FakeWebhookAccountHint().accountOf({ headers: {}, body: '{"data":[]}' })).toBeNull();
    const event = fake.parseWebhook(webhook);
    expect(event.ok && event.value.accountId).toBeNull();
  });
});
