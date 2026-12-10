import { SessionDto } from '@al-tiro/contracts';
import { sessionId } from '@al-tiro/domain';
import { BARCODES } from '@al-tiro/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { client, startTestServer, type TestServer } from './support.js';

const health = async (server: TestServer): Promise<Record<string, unknown>> =>
  (await (await fetch(`${server.baseUrl}/health`)).json()) as Record<string, unknown>;

const counters = async (server: TestServer): Promise<Record<string, number>> =>
  (await health(server))['counters'] as Record<string, number>;

describe('operational visibility (#187)', () => {
  let server: TestServer;
  afterEach(async () => {
    await server.stop();
    server.close();
  });

  it('reports the build SHA, when the process composed and the counters on /health', async () => {
    server = await startTestServer({ BUILD_SHA: 'deadbeef1' });
    const body = await health(server);

    expect(body).toMatchObject({
      status: 'ok',
      build: 'deadbeef1',
      startedAt: '2026-12-01T12:00:00.000Z',
      adapters: 'fake',
      counters: expect.objectContaining({
        checkoutsCreated: 0,
        chargesRequested: 0,
        webhooksAccepted: 0,
        webhooksDuplicate: 0,
        webhooksRejected: 0,
        webhooksIgnored: 0,
        settlementsNeedsReview: 0,
        reconciliationsRun: 0,
        reconciliationsFailed: 0,
      }),
    });
    // Nothing secret or personal travels through the health payload.
    const serialized = JSON.stringify(body);
    for (const secret of ['demo-staff-token', 'whsec_', '5512345678']) {
      expect(serialized).not.toContain(secret);
    }
  });

  it('reports unknown as the build when no deploy SHA is configured', async () => {
    server = await startTestServer();

    expect((await health(server))['build']).toBe('unknown');
  });

  it('counts checkouts, charges, webhook outcomes and reconciliation runs', async () => {
    server = await startTestServer();
    const api = client(server.baseUrl);

    const session = SessionDto.parse((await api.post('/v1/sessions', { storeCode: 'demo' })).body);
    const base = `/v1/sessions/${session.sessionId}`;
    await api.post(`${base}/cart/items`, { barcode: BARCODES.ean13 });
    expect(
      (
        await api.post(`${base}/checkout`, {
          channel: { kind: 'push', phone: '5512345678' },
        })
      ).status,
    ).toBe(201);
    expect(await counters(server)).toMatchObject({ checkoutsCreated: 1, chargesRequested: 1 });

    // The demo bank settles the charge: a verified webhook the settlement applies.
    await api.post(`/v1/dev/sessions/${session.sessionId}/checkout/settle`, { outcome: 'paid' });
    expect(await counters(server)).toMatchObject({ webhooksAccepted: 1, webhooksDuplicate: 0 });

    // The same delivery again is a duplicate, not a second settlement.
    await api.post(`/v1/dev/sessions/${session.sessionId}/checkout/settle`, { outcome: 'paid' });
    expect(await counters(server)).toMatchObject({ webhooksAccepted: 1, webhooksDuplicate: 1 });

    // An unsigned delivery is rejected before it can reach a checkout.
    const forged = await fetch(`${server.baseUrl}/v1/webhooks/payments`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'payment_request.paid', data: {} }),
    });
    expect(forged.status).toBe(401);
    expect(await counters(server)).toMatchObject({ webhooksRejected: 1 });

    // One reconciliation sweep is counted, even when it has nothing to do.
    await server.reconcile.execute();
    expect(await counters(server)).toMatchObject({ reconciliationsRun: 1, reconciliationsFailed: 0 });

    // No personal data or credential leaks through the counters.
    const serialized = JSON.stringify(await health(server));
    for (const secret of ['5512345678', BARCODES.ean13, 'demo-staff-token', 'FAKE-SPEI']) {
      expect(serialized).not.toContain(secret);
    }
  });

  it('counts a webhook the checkout state cannot accept as a needs-review settlement', async () => {
    // Real amounts: the delivered webhook below must differ from the charge (#330 turns charges
    // into MXN 0.01 in debug, where a 1-centavo delivery would match instead of mismatch).
    server = await startTestServer({ DEMO_DISCOUNT: 'false' });
    const api = client(server.baseUrl);
    const session = SessionDto.parse((await api.post('/v1/sessions', { storeCode: 'demo' })).body);
    const base = `/v1/sessions/${session.sessionId}`;
    await api.post(`${base}/cart/items`, { barcode: BARCODES.ean13 });
    await api.post(`${base}/checkout`, { channel: { kind: 'push', phone: '5512345678' } });

    const stored = await server.repositories.checkouts.findLatestBySessionId(sessionId(session.sessionId));
    const requestId = stored?.paymentRequest?.id;
    if (!stored || !requestId) throw new Error('the checkout has no payment request');
    expect(stored.storeId).toBe('store-demo');

    // A signed delivery that claims a different amount: never applied, escalated to a human.
    const settled = server.fakeGateway.settle(requestId, { type: 'paid' });
    if (!settled.ok) throw new Error('setup');
    const webhook = settled.value;
    const payload = JSON.parse(webhook.body) as { data: Record<string, unknown> };
    payload.data['amount_centavos'] = 1;
    const body = JSON.stringify(payload);
    const response = await fetch(`${server.baseUrl}/v1/webhooks/payments/${stored.storeId}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-fake-signature': server.fakeGateway.sign(body),
      },
      body,
    });
    expect(response.status).toBe(204);

    expect(await counters(server)).toMatchObject({
      settlementsNeedsReview: 1,
      webhooksAccepted: 0,
      webhooksDuplicate: 0,
    });
  });
});
