import { DEMO_STORE } from '@al-tiro/testing';
import { Money, checkoutId, paymentRequestId, type PaymentRequestId } from '@al-tiro/domain';
import { beforeEach, describe, expect, it } from 'vitest';
import type {
  CreatePaymentRequest,
  PaymentGateway,
  PaymentRequestCreated,
  RawWebhook,
} from '../../src/application/ports/payment-gateway.js';

/**
 * Everything the contract suite needs to exercise an adapter. The harness plays the
 * provider's side (the shopper paying, the request expiring) for that adapter.
 */
export interface PaymentGatewayHarness {
  readonly gateway: PaymentGateway;
  /**
   * The clock the adapter was built with. Expiry assertions compare against it, so the
   * contract holds for a fixed clock (fake) and for the system clock (real adapters) alike.
   */
  now(): Date;
  /** Resolves a request at the provider and returns the webhook the provider delivers. */
  settle(id: PaymentRequestId, outcome: 'paid' | 'expired' | 'failed'): Promise<RawWebhook>;
  /** A provider-authenticated webhook carrying an arbitrary body. */
  signedWebhook(body: string): RawWebhook;
}

export const CONTRACT_CHECKOUT = checkoutId('co-contract');

export const validRequest = (overrides: Partial<CreatePaymentRequest> = {}): CreatePaymentRequest => ({
  storeId: DEMO_STORE,
  checkoutId: CONTRACT_CHECKOUT,
  amount: Money.of(5_300),
  concept: 'Compra Al Tiro',
  channel: { kind: 'push', phone: '5512345678' },
  expiresInSeconds: 300,
  idempotencyKey: `key-${Math.random().toString(36).slice(2)}`,
  ...overrides,
});

const created = async (gateway: PaymentGateway, overrides?: Partial<CreatePaymentRequest>) => {
  const result = await gateway.createRequest(validRequest(overrides));
  if (!result.ok) throw new Error(`createRequest failed: ${result.error}`);
  return result.value;
};

/**
 * The PaymentGateway contract. Every adapter (fake, pey sandbox, pey production smoke) must
 * pass it, which is what makes them interchangeable in the composition root.
 */
export function describePaymentGatewayContract(
  name: string,
  setup: () => Promise<PaymentGatewayHarness>,
): void {
  describe(`PaymentGateway contract: ${name}`, () => {
    let harness: PaymentGatewayHarness;
    let gateway: PaymentGateway;

    beforeEach(async () => {
      harness = await setup();
      gateway = harness.gateway;
    });

    describe('createRequest', () => {
      it('creates a pending request that expires in the future', async () => {
        const before = harness.now();
        const request = await created(gateway);
        expect(request.channel).toBe('push');
        expect(request.expiresAt.getTime()).toBeGreaterThan(before.getTime() - 60_000);

        const status = await gateway.getStatus(request.id);
        expect(status.ok && status.value).toMatchObject({ status: 'pending', paidAt: null });
        expect(status.ok && status.value.amount.centavos).toBe(5_300);
      });

      it('returns a QR payload or a link for those channels', async () => {
        const qr: PaymentRequestCreated = await created(gateway, { channel: { kind: 'qr' } });
        expect(qr.qrPayload).toEqual(expect.any(String));
        const link = await created(gateway, { channel: { kind: 'link' } });
        expect(link.link).toMatch(/^https:\/\//);
      });

      it('is idempotent per idempotency key', async () => {
        const input = validRequest({ idempotencyKey: 'retry-me' });
        const first = await gateway.createRequest(input);
        const second = await gateway.createRequest(input);
        expect(first.ok && second.ok && first.value.id === second.value.id).toBe(true);
      });

      it.each<[string, Partial<CreatePaymentRequest>]>([
        ['zero amount', { amount: Money.ZERO }],
        ['empty concept', { concept: '   ' }],
        ['concept over 40 characters', { concept: 'x'.repeat(41) }],
        ['expiry under 60 s', { expiresInSeconds: 59 }],
        ['expiry over 1 h', { expiresInSeconds: 3_601 }],
        ['malformed phone for push', { channel: { kind: 'push', phone: '55-1234' } }],
        ['empty idempotency key', { idempotencyKey: '' }],
      ])('rejects %s as invalid-request', async (_label, overrides) => {
        expect(await gateway.createRequest(validRequest(overrides))).toEqual({
          ok: false,
          error: 'invalid-request',
        });
      });
    });

    describe('webhooks', () => {
      it('authenticates and parses a payment confirmation', async () => {
        const request = await created(gateway);
        const event = gateway.parseWebhook(await harness.settle(request.id, 'paid'));
        expect(event.ok && event.value).toMatchObject({
          type: 'paid',
          checkoutId: CONTRACT_CHECKOUT,
          paymentRequestId: request.id,
        });
        expect(event.ok && event.value.type === 'paid' && event.value.amount.centavos).toBe(5_300);

        const status = await gateway.getStatus(request.id);
        expect(status.ok && status.value.status).toBe('paid');
        expect(status.ok && status.value.paidAt).toBeInstanceOf(Date);
      });

      it('gives duplicate deliveries the same event id', async () => {
        const request = await created(gateway);
        const webhook = await harness.settle(request.id, 'paid');
        const first = gateway.parseWebhook(webhook);
        const second = gateway.parseWebhook(webhook);
        expect(first.ok && second.ok && first.value.eventId === second.value.eventId).toBe(true);
      });

      it.each(['expired', 'failed'] as const)('reports %s requests', async (outcome) => {
        const request = await created(gateway);
        const event = gateway.parseWebhook(await harness.settle(request.id, outcome));
        expect(event.ok && event.value).toMatchObject({
          type: outcome,
          checkoutId: CONTRACT_CHECKOUT,
          paymentRequestId: request.id,
        });
        const status = await gateway.getStatus(request.id);
        expect(status.ok && status.value.status).toBe(outcome);
      });

      it('rejects a tampered body', async () => {
        const request = await created(gateway);
        const webhook = await harness.settle(request.id, 'paid');
        const tampered = { ...webhook, body: webhook.body.replace('5300', '1') };
        expect(gateway.parseWebhook(tampered)).toEqual({ ok: false, error: 'invalid-signature' });
      });

      it('rejects a webhook without a signature', async () => {
        const request = await created(gateway);
        const webhook = await harness.settle(request.id, 'paid');
        expect(gateway.parseWebhook({ headers: {}, body: webhook.body })).toEqual({
          ok: false,
          error: 'invalid-signature',
        });
      });

      it('rejects authenticated but malformed payloads', () => {
        expect(gateway.parseWebhook(harness.signedWebhook('not json'))).toEqual({
          ok: false,
          error: 'malformed-payload',
        });
        expect(gateway.parseWebhook(harness.signedWebhook('{"id":1}'))).toEqual({
          ok: false,
          error: 'malformed-payload',
        });
      });
    });

    describe('getStatus', () => {
      it('answers not-found for unknown requests', async () => {
        expect(await gateway.getStatus(paymentRequestId('does-not-exist'))).toEqual({
          ok: false,
          error: 'not-found',
        });
      });
    });
  });
}
