import { DEMO_STORE } from '@al-tiro/testing';
import { Money, checkoutId, paymentRequestId, type PaymentRequestId } from '@al-tiro/domain';
import { beforeEach, describe, expect, it } from 'vitest';
import type {
  CreatePaymentRequest,
  PaymentChannel,
  PaymentGateway,
  PaymentRequestCreated,
  PaymentStatusQuery,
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

/**
 * What a provider can actually do. The port is the same for every adapter; the capabilities
 * make the differences explicit instead of hiding them behind a weaker suite.
 *
 * pey, for example, only sends a `paid` webhook (never expired/failed, which reconciliation
 * detects), its push webhook carries no request id, and payment links live on another
 * resource.
 */
export interface PaymentGatewayContractOptions {
  /** Channel used whenever a test needs "a valid request". Defaults to push. */
  readonly defaultChannel?: PaymentChannel;
  /** Channels the adapter can create. Defaults to all three. */
  readonly channels?: readonly PaymentChannel['kind'][];
  /** Outcomes the provider reports by webhook. Defaults to expired and failed. */
  readonly webhookOutcomes?: readonly ('expired' | 'failed')[];
  /** False when the provider's webhook carries no request id. Defaults to true. */
  readonly echoesRequestId?: boolean;
  /**
   * What `getStatus` answers for a request no adapter ever created. `not-found` when the adapter
   * can prove nonexistence (its own memory, a provider endpoint scoped by request id); `pending`
   * when the provider only offers an account-wide listing, where a transaction that cannot be
   * matched to the query means "not paid yet" rather than "unknown" (pey push, #290).
   */
  readonly unknownRequestStatus?: 'not-found' | 'pending';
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

/**
 * The PaymentGateway contract. Every adapter (fake, pey production) passes it, which is what
 * makes them interchangeable in the composition root.
 */
export function describePaymentGatewayContract(
  name: string,
  setup: () => Promise<PaymentGatewayHarness>,
  options: PaymentGatewayContractOptions = {},
): void {
  const defaultChannel: PaymentChannel = options.defaultChannel ?? {
    kind: 'push',
    phone: '5512345678',
  };
  const channels = options.channels ?? (['push', 'qr', 'link'] as const);
  const webhookOutcomes = options.webhookOutcomes ?? (['expired', 'failed'] as const);
  const echoesRequestId = options.echoesRequestId ?? true;
  const unknownRequestStatus = options.unknownRequestStatus ?? 'not-found';

  const request = (overrides: Partial<CreatePaymentRequest> = {}): CreatePaymentRequest =>
    validRequest({ channel: defaultChannel, ...overrides });

  /** The query reconciliation builds from the persisted checkout of a freshly created request. */
  const statusQuery = (
    created: PaymentRequestCreated,
    overrides: Partial<PaymentStatusQuery> = {},
  ): PaymentStatusQuery => ({
    paymentRequestId: created.id,
    checkoutId: CONTRACT_CHECKOUT,
    amount: Money.of(5_300),
    channel: created.channel,
    ...overrides,
  });

  describe(`PaymentGateway contract: ${name}`, () => {
    let harness: PaymentGatewayHarness;
    let gateway: PaymentGateway;

    beforeEach(async () => {
      harness = await setup();
      gateway = harness.gateway;
    });

    const createdRequest = async (
      overrides?: Partial<CreatePaymentRequest>,
    ): Promise<PaymentRequestCreated> => {
      const result = await gateway.createRequest(request(overrides));
      if (!result.ok) throw new Error(`createRequest failed: ${result.error}`);
      return result.value;
    };

    describe('createRequest', () => {
      it('creates a pending request that expires in the future', async () => {
        const before = harness.now();
        const created = await createdRequest();
        expect(created.channel).toBe(defaultChannel.kind);
        expect(created.expiresAt.getTime()).toBeGreaterThan(before.getTime() - 60_000);

        const status = await gateway.getStatus(statusQuery(created));
        expect(status.ok && status.value).toMatchObject({ status: 'pending', paidAt: null });
        expect(status.ok && status.value.amount.centavos).toBe(5_300);
      });

      it('returns a QR payload or a link for those channels', async () => {
        if (channels.includes('qr')) {
          const qr: PaymentRequestCreated = await createdRequest({ channel: { kind: 'qr' } });
          expect(qr.qrPayload).toEqual(expect.any(String));
        }
        if (channels.includes('link')) {
          const link = await createdRequest({ channel: { kind: 'link' } });
          expect(link.link).toMatch(/^https:\/\//);
        }
      });

      it('is idempotent per idempotency key', async () => {
        const input = request({ idempotencyKey: 'retry-me' });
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
        expect(await gateway.createRequest(request(overrides))).toEqual({
          ok: false,
          error: 'invalid-request',
        });
      });
    });

    describe('webhooks', () => {
      it('authenticates and parses a payment confirmation', async () => {
        const created = await createdRequest();
        const event = gateway.parseWebhook(await harness.settle(created.id, 'paid'));
        expect(event.ok && event.value).toMatchObject({
          type: 'paid',
          checkoutId: CONTRACT_CHECKOUT,
          ...(echoesRequestId ? { paymentRequestId: created.id } : {}),
        });
        expect(event.ok && event.value.type === 'paid' && event.value.amount.centavos).toBe(5_300);

        const status = await gateway.getStatus(statusQuery(created));
        expect(status.ok && status.value.status).toBe('paid');
        expect(status.ok && status.value.paidAt).toBeInstanceOf(Date);
      });

      it('gives duplicate deliveries the same event id', async () => {
        const created = await createdRequest();
        const webhook = await harness.settle(created.id, 'paid');
        const first = gateway.parseWebhook(webhook);
        const second = gateway.parseWebhook(webhook);
        expect(first.ok && second.ok && first.value.eventId === second.value.eventId).toBe(true);
      });

      it.each(webhookOutcomes)('reports %s requests', async (outcome) => {
        const created = await createdRequest();
        const event = gateway.parseWebhook(await harness.settle(created.id, outcome));
        expect(event.ok && event.value).toMatchObject({
          type: outcome,
          checkoutId: CONTRACT_CHECKOUT,
          ...(echoesRequestId ? { paymentRequestId: created.id } : {}),
        });
        const status = await gateway.getStatus(statusQuery(created));
        expect(status.ok && status.value.status).toBe(outcome);
      });

      it('rejects a tampered body', async () => {
        const created = await createdRequest();
        const webhook = await harness.settle(created.id, 'paid');
        const tampered = { ...webhook, body: `${webhook.body} ` };
        expect(gateway.parseWebhook(tampered)).toEqual({ ok: false, error: 'invalid-signature' });
      });

      it('rejects a webhook without a signature', async () => {
        const created = await createdRequest();
        const webhook = await harness.settle(created.id, 'paid');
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
      it(`answers ${unknownRequestStatus} for a request the adapter never created`, async () => {
        // A checkout id no test created a request for: a wide account listing must not match it
        // with another sale's paid transaction (#290).
        const query: PaymentStatusQuery = {
          paymentRequestId: paymentRequestId('does-not-exist'),
          checkoutId: checkoutId('co-does-not-exist'),
          amount: Money.of(5_300),
          channel: defaultChannel.kind,
        };
        const status = await gateway.getStatus(query);

        if (unknownRequestStatus === 'not-found') {
          expect(status).toEqual({ ok: false, error: 'not-found' });
        } else {
          expect(status.ok && status.value).toMatchObject({
            status: 'pending',
            amount: Money.of(5_300),
            reference: null,
            paidAt: null,
          });
        }
      });
    });
  });
}
