import { Money, WEBHOOK_SECRET_OVERLAP_MS, checkoutId, paymentRequestId } from '@al-tiro/domain';
import { FixedClock, SequentialIds } from '@al-tiro/testing';
import { afterAll, describe, expect, it } from 'vitest';
import {
  PEY_PUSH_MIN_EXPIRATION_SECONDS,
  PeyCodiGateway,
  type PeyCodiGatewayOptions,
} from '../../../../src/adapters/payments/pey-codi-gateway.js';
import { PeyWebhookAccountHint } from '../../../../src/adapters/payments/webhook-account-hints.js';
import type { Logger } from '../../../../src/application/ports/logger.js';
import type { PaymentStatusQuery } from '../../../../src/application/ports/payment-gateway.js';
import {
  CONTRACT_CHECKOUT,
  describePaymentGatewayContract,
  validRequest,
} from '../../../contracts/payment-gateway.contract.js';
import { FakePeyServer } from '../../../support/fake-pey-server.js';

const clock = new FixedClock('2026-12-01T12:00:00.000Z');
const ids = new SequentialIds();
const server = await FakePeyServer.start(() => clock.now());

afterAll(async () => {
  await server.close();
});

const makeGateway = (overrides: Partial<PeyCodiGatewayOptions> = {}): PeyCodiGateway =>
  new PeyCodiGateway({
    baseUrl: server.url,
    apiKey: 'key_test',
    webhookSecret: server.webhookSecret,
    clock,
    ids,
    maxRetries: 1,
    retryBaseDelayMs: 1,
    ...overrides,
  });

const recordingLogger = (): { logger: Logger; warnings: Record<string, unknown>[] } => {
  const warnings: Record<string, unknown>[] = [];
  return {
    logger: {
      info: () => undefined,
      warn: (_message, context) => {
        warnings.push(context ?? {});
      },
      error: () => undefined,
    },
    warnings,
  };
};

describePaymentGatewayContract(
  'PeyCodiGateway',
  async () => ({
    gateway: makeGateway(),
    now: () => clock.now(),
    settle: async (id, outcome) => {
      if (outcome !== 'paid') throw new Error(`pey does not report ${outcome} by webhook`);
      return server.settle(id);
    },
    signedWebhook: (body) => server.signedWebhook(body),
  }),
  {
    defaultChannel: { kind: 'push', phone: '5512345678' },
    channels: ['push', 'qr'],
    // pey only sends `paid`; expiry and failure are detected by reconciliation.
    webhookOutcomes: [],
    // The push webhook carries no request id: correlation is our checkout id.
    echoesRequestId: false,
    // Push requests are only addressable through the account-wide listing: an unmatched request
    // reads as pending, never as not-found (that is exactly what polling after a restart needs).
    unknownRequestStatus: 'pending',
  },
);

describe('PeyCodiGateway', () => {
  it('creates a push charge in pesos, with the charge metadata and the bearer token', async () => {
    const gateway = makeGateway();
    const before = server.calls.length;

    const result = await gateway.createRequest(validRequest());

    expect(result.ok).toBe(true);
    const call = server.calls.at(-1);
    expect(server.calls.length - before).toBe(1);
    expect(call?.path).toBe('/codi/pn');
    expect(call?.auth).toBe('Bearer key_test');
    expect(call?.body).toMatchObject({
      amount: 53,
      phoneNumber: '5512345678',
      concept: 'Compra Al Tiro',
      expiration: PEY_PUSH_MIN_EXPIRATION_SECONDS,
    });
    expect(call?.body).toMatchObject({
      metadata: { checkoutId: CONTRACT_CHECKOUT },
    });
    // pey rejects nested metadata values with INVALID_METADATA (real API, 2026-12-01).
    expect((call?.body as { metadata: Record<string, unknown> }).metadata).not.toHaveProperty(
      'externalMetadata',
    );
  });

  it('raises a short expiry to the push minimum instead of letting pey reject it', async () => {
    const gateway = makeGateway();
    await gateway.createRequest(validRequest({ expiresInSeconds: 120 }));
    expect(server.calls.at(-1)?.body).toMatchObject({ expiration: 360 });
  });

  it('creates a QR charge and returns the payload to render', async () => {
    const gateway = makeGateway();
    const result = await gateway.createRequest(
      validRequest({ channel: { kind: 'qr' }, idempotencyKey: 'qr-key' }),
    );

    expect(result.ok && result.value.qrPayload).toBe(`codi-qr:${result.ok ? result.value.id : ''}`);
    expect(server.calls.at(-1)?.path).toBe('/codi/qr');
    expect(server.calls.at(-1)?.body).not.toHaveProperty('phoneNumber');
  });

  it('maps a provider validation error to provider-rejected and logs its requestId', async () => {
    const { logger, warnings } = recordingLogger();
    const gateway = makeGateway({ logger });
    server.failNext(400, 1);

    expect(await gateway.createRequest(validRequest())).toEqual({
      ok: false,
      error: 'provider-rejected',
    });
    expect(warnings).toContainEqual({
      path: '/codi/pn',
      status: 400,
      type: 'INVALID_REQUEST',
      requestId: 'req_injected',
    });
  });

  it('distinguishes a refused key (401/403) from an ordinary validation rejection', async () => {
    const gateway = makeGateway();
    server.failNext(401, 1);
    expect(await gateway.createRequest(validRequest())).toEqual({ ok: false, error: 'key-rejected' });

    server.failNext(403, 1);
    expect(await gateway.createRequest(validRequest({ idempotencyKey: 'another-key' }))).toEqual({
      ok: false,
      error: 'key-rejected',
    });
  });

  it('retries a 503 once and then succeeds', async () => {
    const gateway = makeGateway();
    server.failNext(503, 1);
    const before = server.calls.length;

    expect((await gateway.createRequest(validRequest())).ok).toBe(true);
    expect(server.calls.length - before).toBe(2);
  });

  it('gives up after the retry budget with provider-unavailable', async () => {
    const gateway = makeGateway();
    server.failNext(503, 2);

    expect(await gateway.createRequest(validRequest())).toEqual({
      ok: false,
      error: 'provider-unavailable',
    });
  });

  it('maps a request that exceeds the timeout to timeout, without retrying', async () => {
    const gateway = makeGateway({ timeoutMs: 20, maxRetries: 0 });
    server.delayMs = 200;
    const before = server.calls.length;
    try {
      expect(await gateway.createRequest(validRequest())).toEqual({ ok: false, error: 'timeout' });
      expect(server.calls.length - before).toBe(1);
    } finally {
      server.delayMs = 0;
    }
  });

  it('sends one request per idempotency key', async () => {
    const gateway = makeGateway();
    const input = validRequest({ idempotencyKey: 'same-key' });
    const before = server.calls.length;

    await gateway.createRequest(input);
    await gateway.createRequest(input);

    expect(server.calls.length - before).toBe(1);
  });

  it('correlates a push webhook through the charge metadata', async () => {
    const gateway = makeGateway();
    const created = await gateway.createRequest(validRequest());
    if (!created.ok) throw new Error('setup');

    const event = gateway.parseWebhook(server.settle(created.value.id));

    expect(event.ok && event.value).toMatchObject({
      type: 'paid',
      checkoutId: CONTRACT_CHECKOUT,
      paymentRequestId: null,
      accountId: 'key_test',
      reference: expect.any(String),
      occurredAt: new Date('2026-12-01T12:00:00.000Z'),
    });
    expect(event.ok && event.value.type === 'paid' && event.value.amount.centavos).toBe(5_300);
  });

  it('reads the account a delivery claims before verification, and only plausible ids', async () => {
    const gateway = makeGateway();
    const created = await gateway.createRequest(validRequest());
    if (!created.ok) throw new Error('setup');
    const hint = new PeyWebhookAccountHint();

    expect(hint.accountOf(server.settle(created.value.id))).toBe('key_test');
    expect(hint.accountOf({ headers: {}, body: 'not json' })).toBeNull();
    expect(hint.accountOf({ headers: {}, body: '[]' })).toBeNull();
    expect(hint.accountOf({ headers: {}, body: JSON.stringify({ apiKeyId: 42 }) })).toBeNull();
    expect(hint.accountOf({ headers: {}, body: JSON.stringify({ apiKeyId: '../../etc' }) })).toBeNull();
  });

  it('rejects a verified delivery whose apiKeyId is not a string', () => {
    const gateway = makeGateway();
    const body = JSON.stringify({
      type: 'codi.pn.payment_received',
      amount: 1,
      datePaid: 1,
      apiKeyId: 7,
      metadata: { externalMetadata: { checkoutId: 'co-1' } },
    });
    expect(gateway.parseWebhook(server.signedWebhook(body))).toEqual({
      ok: false,
      error: 'malformed-payload',
    });
  });

  it('rejects a replayed delivery whose timestamp is outside the tolerance', async () => {
    const gateway = makeGateway();
    const body = JSON.stringify({ type: 'codi.pn.payment_received', amount: 1 });
    const stale = Math.floor(clock.now().getTime() / 1_000) - 3_600;

    expect(gateway.parseWebhook(server.signedWebhookAt(body, stale))).toEqual({
      ok: false,
      error: 'invalid-signature',
    });
  });

  it('acknowledges event types it does not handle as unsupported-event', async () => {
    const gateway = makeGateway();
    const body = JSON.stringify({ type: 'bank-account.updated', amount: 1 });

    expect(gateway.parseWebhook(server.signedWebhook(body))).toEqual({
      ok: false,
      error: 'unsupported-event',
    });
  });

  describe('amounts are read exactly, never rounded into a plausible value (#151)', () => {
    const paidWith = async (amount: unknown) => {
      const gateway = makeGateway();
      const created = await gateway.createRequest(validRequest());
      if (!created.ok) throw new Error('setup');
      const payload = JSON.parse(server.settle(created.value.id).body) as Record<string, unknown>;
      return gateway.parseWebhook(server.signedWebhook(JSON.stringify({ ...payload, amount })));
    };

    it.each([
      [53, 5_300],
      [86.5, 8_650],
      [0.01, 1],
      ['86.50', 8_650],
      ['1186.4', 118_640],
    ])('accepts %j as %i centavos', async (amount, centavos) => {
      const event = await paidWith(amount);
      expect(event.ok && event.value.type === 'paid' && event.value.amount.centavos).toBe(centavos);
    });

    it.each([86.505, 1.005, 0, -5, 1e21, '86,50', '86.505', ' 86.50', 'NaN', '', null, 0.1 + 0.2])(
      'rejects %j',
      async (amount) => {
        expect(await paidWith(amount)).toEqual({ ok: false, error: 'malformed-payload' });
      },
    );
  });

  describe('status: the paid amount pey reports is read exactly too (#151)', () => {
    // One checkout per case: the fake server keeps every charge, and status must only match the
    // transaction of the checkout being polled (#290).
    let statusCase = 0;
    const paidStatus = async (reported: unknown) => {
      const { logger, warnings } = recordingLogger();
      const gateway = makeGateway({ logger });
      const caseCheckout = checkoutId(`co-amount-${++statusCase}`);
      const created = await gateway.createRequest(
        validRequest({ amount: Money.of(8_650), checkoutId: caseCheckout }),
      );
      if (!created.ok) throw new Error('setup');
      server.settle(created.value.id);
      server.reportPaidAmount(created.value.id, reported);
      const status = await gateway.getStatus({
        paymentRequestId: created.value.id,
        checkoutId: caseCheckout,
        amount: Money.of(8_650),
        channel: 'push',
      });
      if (!status.ok) throw new Error(status.error);
      return { snapshot: status.value, warnings };
    };

    it('reports what pey received, so a different amount reaches the mismatch check', async () => {
      const { snapshot } = await paidStatus(86.49);
      expect(snapshot).toMatchObject({ status: 'paid', amount: Money.of(8_649) });
    });

    it('keeps the requested amount when pey leaves the amount out', async () => {
      const { snapshot, warnings } = await paidStatus(undefined);
      expect(snapshot).toMatchObject({ status: 'paid', amount: Money.of(8_650) });
      expect(warnings).toEqual([]);
    });

    it.each([86.505, '86,50', 0.1 + 0.2, 0, 'NaN'])(
      'never confirms a sale on a malformed amount (%j): stays pending and warns',
      async (reported) => {
        const { snapshot, warnings } = await paidStatus(reported);
        expect(snapshot).toMatchObject({ status: 'pending', reference: null, paidAt: null });
        // The warning names the request only: never the amount.
        expect(warnings).toEqual([{ paymentRequestId: expect.any(String) }]);
      },
    );
  });

  it('sends the charge amount as exact pesos', async () => {
    const gateway = makeGateway();
    await gateway.createRequest(validRequest({ amount: Money.of(118_640) }));
    expect(server.calls.at(-1)?.body).toMatchObject({ amount: 1186.4 });
    await gateway.createRequest(validRequest({ amount: Money.of(1), idempotencyKey: 'one-centavo' }));
    expect(server.calls.at(-1)?.body).toMatchObject({ amount: 0.01 });
  });

  it('rejects a paid event without an amount', async () => {
    const gateway = makeGateway();
    const body = JSON.stringify({ type: 'codi.pn.payment_received', datePaid: 1 });

    expect(gateway.parseWebhook(server.signedWebhook(body))).toEqual({
      ok: false,
      error: 'malformed-payload',
    });
  });
});

describe('PeyCodiGateway status matching (#290)', () => {
  /**
   * A pey that answers `GET` requests through `respond(url)`, never touching the network. The
   * listing below has the production shape (`docs/evidence/production-test.md`): paid transactions
   * carry no `payableId`, and our ids come back nested under `metadata.externalMetadata`.
   */
  const gatewayFetching = (respond: (url: string) => Record<string, unknown>): PeyCodiGateway =>
    makeGateway({
      fetch: (async (input: string) =>
        new Response(JSON.stringify(respond(input)), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })) as unknown as typeof fetch,
    });

  const query = (overrides: Partial<PaymentStatusQuery> = {}): PaymentStatusQuery => ({
    paymentRequestId: paymentRequestId('pr-mine'),
    checkoutId: checkoutId('co-mine'),
    amount: Money.of(5_300),
    channel: 'push',
    ...overrides,
  });

  const paidItem = (externalMetadata: Record<string, unknown>): Record<string, unknown> => ({
    id: 'tx-paid',
    status: 'PAID',
    amount: 53,
    datePaid: 1_796_175_103,
    metadata: { externalMetadata },
  });

  it("never matches another sale's PAID transaction that carries no payableId (the wildcard bug)", async () => {
    const gateway = gatewayFetching(() => ({ items: [paidItem({ checkoutId: 'other-checkout' })] }));

    const status = await gateway.getStatus(query());

    expect(status.ok && status.value).toMatchObject({ status: 'pending', reference: null, paidAt: null });
    expect(status.ok && status.value.amount.centavos).toBe(5_300);
  });

  it('matches a paid transaction through the checkout id pey echoes in the metadata', async () => {
    const gateway = gatewayFetching(() => ({ items: [paidItem({ checkoutId: 'co-mine' })] }));

    const status = await gateway.getStatus(query());

    expect(status.ok && status.value).toMatchObject({ status: 'paid', reference: 'tx-paid' });
    expect(status.ok && status.value.amount.centavos).toBe(5_300);
    expect(status.ok && status.value.paidAt?.toISOString()).toBe(new Date(1_796_175_103_000).toISOString());
  });

  it('matches a paid transaction by payableId when the provider sends one', async () => {
    const gateway = gatewayFetching(() => ({
      items: [{ ...paidItem({ checkoutId: 'other-checkout' }), payableId: 'pr-mine' }],
    }));

    const status = await gateway.getStatus(query());

    expect(status.ok && status.value).toMatchObject({ status: 'paid', reference: 'tx-paid' });
  });

  it('answers after a restart: a fresh instance with nothing in process memory still polls', async () => {
    // No createRequest ever ran on this instance: the old code answered `not-found` forever.
    const restarted = gatewayFetching(() => ({ items: [paidItem({ checkoutId: 'co-mine' })] }));

    const status = await restarted.getStatus(query());

    expect(status.ok && status.value.status).toBe('paid');
  });

  it('keeps polling QR requests at their own request-scoped endpoint', async () => {
    const gateway = gatewayFetching((url) => {
      expect(url).toBe(`${server.url}/transaction/codi/qr/pr-mine`);
      return { items: [{ id: 'tx-qr', status: 'PAID', amount: 53, datePaid: 1_796_175_103 }] };
    });

    const status = await gateway.getStatus(query({ channel: 'qr' }));

    expect(status.ok && status.value).toMatchObject({ status: 'paid', reference: 'tx-qr' });
  });

  it('still reports the unsupported link channel as not-found', async () => {
    const gateway = gatewayFetching(() => {
      throw new Error('link must not reach the network');
    });

    expect(await gateway.getStatus(query({ channel: 'link' }))).toEqual({
      ok: false,
      error: 'not-found',
    });
  });
});

describe('PeyCodiGateway rotation overlap (#109)', () => {
  const OLD_SECRET = `whsec_${Buffer.from('al-tiro-retired-secret').toString('base64')}`;
  const STRANGER_SECRET = `whsec_${Buffer.from('somebody-else').toString('base64')}`;

  const capturingLogger = (): {
    logger: Logger;
    entries: { level: 'info' | 'warn' | 'error'; message: string; context: Record<string, unknown> }[];
  } => {
    const entries: {
      level: 'info' | 'warn' | 'error';
      message: string;
      context: Record<string, unknown>;
    }[] = [];
    return {
      entries,
      logger: {
        info: (message, context = {}) => entries.push({ level: 'info', message, context }),
        warn: (message, context = {}) => entries.push({ level: 'warn', message, context }),
        error: (message, context = {}) => entries.push({ level: 'error', message, context }),
      },
    };
  };

  /** A real pey payment webhook body, re-signed with another secret (a pre-rotation delivery). */
  const deliverySignedWith = async (secret: string) => {
    const creator = makeGateway();
    const created = await creator.createRequest(validRequest());
    if (!created.ok) throw new Error('setup');
    const genuine = server.settle(created.value.id);
    return server.signedWebhook(genuine.body, secret);
  };

  it('accepts a delivery signed with the retired secret inside the window and says so', async () => {
    const { logger, entries } = capturingLogger();
    const gateway = makeGateway({
      webhookSecret: server.webhookSecret,
      previousWebhookSecret: OLD_SECRET,
      previousWebhookSecretRetiredAt: new Date(clock.now().getTime() - 60_000),
      logger,
    });
    const delivery = await deliverySignedWith(OLD_SECRET);

    const parsed = gateway.parseWebhook(delivery);
    expect(parsed.ok && parsed.value).toMatchObject({
      type: 'paid',
      checkoutId: CONTRACT_CHECKOUT,
      accountId: 'key_test',
      verifiedWith: 'previous',
    });
    const verified = entries.find((e) => e.message === 'webhook verified with the previous webhook secret');
    expect(verified?.context).toMatchObject({ verifiedWith: 'previous', retiredAt: expect.any(String) });
    // Never the secret: refs, ids and instants only.
    expect(JSON.stringify(entries)).not.toContain(OLD_SECRET);
  });

  it('prefers the current secret, and labels a current match as such', async () => {
    const gateway = makeGateway({
      webhookSecret: server.webhookSecret,
      previousWebhookSecret: OLD_SECRET,
      previousWebhookSecretRetiredAt: new Date(clock.now().getTime() - 60_000),
    });
    const creator = makeGateway();
    const created = await creator.createRequest(validRequest());
    if (!created.ok) throw new Error('setup');

    const parsed = gateway.parseWebhook(server.settle(created.value.id));
    expect(parsed.ok && parsed.value.type === 'paid' && parsed.value.verifiedWith).toBe('current');
  });

  it('rejects the retired secret once the 24 h window closed', async () => {
    const delivery = await deliverySignedWith(OLD_SECRET);
    const gateway = makeGateway({
      webhookSecret: server.webhookSecret,
      previousWebhookSecret: OLD_SECRET,
      previousWebhookSecretRetiredAt: new Date(clock.now().getTime() - WEBHOOK_SECRET_OVERLAP_MS),
    });
    expect(gateway.parseWebhook(delivery)).toEqual({ ok: false, error: 'invalid-signature' });
  });

  it('rejects the retired secret when no retirement instant is stored (window unknown)', async () => {
    const delivery = await deliverySignedWith(OLD_SECRET);
    const gateway = makeGateway({ webhookSecret: server.webhookSecret, previousWebhookSecret: OLD_SECRET });
    expect(gateway.parseWebhook(delivery)).toEqual({ ok: false, error: 'invalid-signature' });
  });

  it('rejects a delivery signed with neither secret', async () => {
    const delivery = await deliverySignedWith(STRANGER_SECRET);
    const gateway = makeGateway({
      webhookSecret: server.webhookSecret,
      previousWebhookSecret: OLD_SECRET,
      previousWebhookSecretRetiredAt: new Date(clock.now().getTime() - 60_000),
    });
    expect(gateway.parseWebhook(delivery)).toEqual({ ok: false, error: 'invalid-signature' });
  });
});
