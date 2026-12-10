import {
  CartDto,
  CheckoutDto,
  CheckoutEventDto,
  ErrorDto,
  ReceiptDto,
  ReceiptQrDto,
  SessionDto,
  VerificationDto,
} from '@al-tiro/contracts';
import { checkoutId, paymentRequestId } from '@al-tiro/domain';
import { BARCODES, PAYMENT_REQUEST, aRequestedCheckout } from '@al-tiro/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FAKE_SIGNATURE_HEADER } from '../../src/adapters/payments/fake-payment-gateway.js';
import { client, collectEvents, scaleLabel, startTestServer, type TestServer } from './support.js';
import { reviewerHeaders, signUpReviewer } from './reviewer.js';

const errorCode = (body: unknown) => ErrorDto.parse(body).error.code;

/**
 * The fake bank's `settle` answers a typed result instead of throwing (#295); every call below
 * was preceded by a checkout that created the request, so a refusal is a broken fixture.
 */
const settledWebhook = (
  server: TestServer,
  id: Parameters<TestServer['fakeGateway']['settle']>[0],
  outcome: 'paid' | 'expired' | 'failed',
) => {
  const settled = server.fakeGateway.settle(id, { type: outcome });
  if (!settled.ok) throw new Error(`settle failed: ${settled.error}`);
  return settled.value;
};

describe('shopping flow over HTTP (fake payment provider)', () => {
  let server: TestServer;
  let api: ReturnType<typeof client>;

  beforeEach(async () => {
    // This journey checks the real prices and amounts; the demo discount has its own suite (#330).
    server = await startTestServer({ DEMO_DISCOUNT: 'false' });
    api = client(server.baseUrl);
  });

  afterEach(async () => {
    await server.stop();
    server.close();
  });

  /** Enters the demo store and returns the session base path. */
  const enter = async () => {
    const res = await api.post('/v1/sessions', { storeCode: 'demo' });
    expect(res.status).toBe(201);
    const session = SessionDto.parse(res.body);
    return { session, base: `/v1/sessions/${session.sessionId}` };
  };

  const checkoutWithPush = async (base: string) => {
    const res = await api.post(`${base}/checkout`, { channel: { kind: 'push', phone: '5512345678' } });
    expect(res.status).toBe(201);
    return CheckoutDto.parse(res.body);
  };

  const checkoutWithPushRaw = (base: string) =>
    api.post(`${base}/checkout`, { channel: { kind: 'push', phone: '5512345678' } });

  /** The provider's id for a checkout's CoDi request (needed to play the shopper's bank). */
  const requestIdOf = async (checkout: CheckoutDto) => {
    const stored = await server.repositories.checkouts.findById(checkoutId(checkout.id));
    return stored?.paymentRequest?.id ?? paymentRequestId('missing');
  };

  it('enter → scan → edit → pay with CoDi → live confirmation → receipt → staff verification', async () => {
    const { session, base } = await enter();
    expect(session.store).toEqual({
      id: 'store-demo',
      name: 'Súper Al Tiro Demo',
      paymentMode: 'demo',
    });
    expect(session.cart).toMatchObject({ status: 'open', itemCount: 0, totalCentavos: 0 });

    await api.post(`${base}/cart/items`, { barcode: BARCODES.ean13 });
    await api.post(`${base}/cart/items`, { barcode: BARCODES.ean13 });
    await api.post(`${base}/cart/items`, { barcode: BARCODES.ean8 });
    const weighed = await api.post(`${base}/cart/items`, { barcode: scaleLabel('00042', 745) });
    let cart = CartDto.parse(weighed.body);
    expect(cart.lines.map((l) => [l.name, l.totalCentavos])).toEqual([
      ['Leche entera 1 L', 5_300],
      ['Pan de caja', 4_200],
      ['Jitomate saladet', 2_451],
    ]);

    expect(
      CartDto.parse((await api.patch(`${base}/cart/items/p-leche`, { quantity: 1 })).body).itemCount,
    ).toBe(3);
    cart = CartDto.parse((await api.delete(`${base}/cart/items/p-pan`)).body);
    expect(cart).toMatchObject({ itemCount: 2, totalCentavos: 2_650 + 2_451 });

    const checkout = await checkoutWithPush(base);
    expect(checkout).toMatchObject({ status: 'requested', totalCentavos: 5_101, receiptId: null });
    expect(checkout.paymentRequest).toMatchObject({ channel: 'push', link: null });
    const requestId = await requestIdOf(checkout);

    // The cart is frozen while the shopper approves the request in their bank app.
    expect(errorCode((await api.post(`${base}/cart/items`, { barcode: BARCODES.ean8 })).body)).toBe(
      'cart-locked',
    );

    const events = await collectEvents(
      `${server.baseUrl}${base}/checkout/events`,
      (e) => CheckoutEventDto.parse(e).checkout.receiptId !== null,
      () => api.post(`/v1/dev/payments/${requestId}/settle`, { outcome: 'paid' }),
    );
    const statuses = events.map((e) => CheckoutEventDto.parse(e).checkout.status);
    expect(statuses[0]).toBe('requested');
    expect(statuses.at(-1)).toBe('paid');

    const receipt = ReceiptDto.parse((await api.get(`${base}/receipt`)).body);
    expect(receipt).toMatchObject({ totalCentavos: 5_101, storeId: 'store-demo' });
    expect(receipt.paymentReference).toMatch(/^FAKE-SPEI-/);

    const qr = ReceiptQrDto.parse((await api.get(`${base}/receipt/qr`)).body);
    const reviewer = await signUpReviewer(server);
    const auth = reviewerHeaders(reviewer);
    // One `scanId` per physical scan: this one lets the retry test below stay a second scan (#298).
    const first = VerificationDto.parse(
      (await api.post('/v1/staff/receipts/verify', { qrToken: qr.token, scanId: 'scan-1' }, auth)).body,
    );
    expect(first.verdict).toBe('valid');
    expect(first.receipt?.lines.map((l) => l.name)).toEqual(['Leche entera 1 L', 'Jitomate saladet']);

    const again = VerificationDto.parse(
      (await api.post('/v1/staff/receipts/verify', { qrToken: qr.token, scanId: 'scan-2' }, auth)).body,
    );
    expect(again.verdict).toBe('already-verified');

    // The visit is paid, not gone: a scan answers `visit-completed` (409) instead of the
    // `session-expired` that used to wipe the visit and lock the shopper out of the receipt (#292).
    const afterPaid = await api.post(`${base}/cart/items`, { barcode: BARCODES.ean8 });
    expect(afterPaid.status).toBe(409);
    expect(errorCode(afterPaid.body)).toBe('visit-completed');
    // The receipt is still readable with the same session id: nothing after payment may lose it.
    const stillThere = await api.get(`${base}/receipt`);
    expect(stillThere.status).toBe(200);
    expect(ReceiptDto.parse(stillThere.body).id).toBe(receipt.id);
    // The old visit's cart is still readable (the cart screen shows the paid state from it).
    expect((await api.get(`${base}/cart`)).status).toBe(200);
  });

  it('reports an expired receipt as receipt-expired, never as a screenshot (#299)', async () => {
    const { base } = await enter();
    await api.post(`${base}/cart/items`, { barcode: BARCODES.ean13 });
    const checkout = await checkoutWithPush(base);
    await api.post(`/v1/dev/payments/${await requestIdOf(checkout)}/settle`, { outcome: 'paid' });
    expect((await api.get(`${base}/receipt/qr`)).status).toBe(200);

    // The exit window (30 min) is over: the code endpoint refuses a token with a typed error,
    // so the PWA shows "vencido" instead of retrying a pass that never expires.
    server.clock.advance(31 * 60_000);
    const expiredQr = await api.get(`${base}/receipt/qr`);
    expect(expiredQr.status).toBe(410);
    expect(errorCode(expiredQr.body)).toBe('receipt-expired');
    // The receipt itself stays readable: the screen shows the expired state with its summary.
    expect((await api.get(`${base}/receipt`)).status).toBe(200);
  });

  it('ends an open checkout stream when shutdown drains the SSE registry (#178)', async () => {
    const { base } = await enter();
    await api.post(`${base}/cart/items`, { barcode: BARCODES.ean13 });
    await checkoutWithPush(base);

    const response = await fetch(`${server.baseUrl}${base}/checkout/events`);
    expect(response.status).toBe(200);
    const reader = response.body?.getReader();
    if (!reader) throw new Error('the checkout events response has no body');
    // The first event proves the stream is open and registered.
    const first = await reader.read();
    expect(new TextDecoder().decode(first.value)).toContain('event: checkout.updated');
    expect(server.sseClients.size).toBe(1);

    // The shutdown sequence starts by draining the registry: the stream ends on its own, so
    // `server.close` (and the database close after it) can run within the deadline.
    server.sseClients.closeAll();
    while (!(await reader.read()).done) {
      // Drain what was already buffered until the stream is closed.
    }
    expect(server.sseClients.size).toBe(0);
  });

  it('answers with the error contract and the right status codes', async () => {
    const { base } = await enter();
    const cases: [Promise<{ status: number; body: unknown }>, number, string][] = [
      [api.post('/v1/sessions', { storeCode: 'nowhere' }), 404, 'store-not-found'],
      [api.post('/v1/sessions', { nope: true }), 400, 'validation-failed'],
      [api.get('/v1/sessions/unknown-session/cart'), 404, 'session-not-found'],
      [api.get('/v1/sessions/bad%20id/cart'), 404, 'session-not-found'],
      [api.post(`${base}/cart/items`, { barcode: '4006381333932' }), 422, 'invalid-barcode'],
      [api.post(`${base}/cart/items`, { barcode: '0000000000000' }), 404, 'product-not-found'],
      [api.post(`${base}/cart/items`, { barcode: scaleLabel('99999', 100) }), 404, 'product-not-found'],
      [api.patch(`${base}/cart/items/nope`, { quantity: 1 }), 404, 'line-not-found'],
      [api.post(`${base}/checkout`, { channel: { kind: 'push', phone: '5512345678' } }), 409, 'empty-cart'],
      [api.get(`${base}/checkout`), 404, 'checkout-not-found'],
      [api.get(`${base}/receipt`), 409, 'receipt-not-ready'],
      [api.post('/v1/staff/receipts/verify', { qrToken: 'x', scanId: 'scan-x' }), 401, 'unauthorized'],
    ];
    for (const [request, status, code] of cases) {
      const res = await request;
      expect([res.status, errorCode(res.body)]).toEqual([status, code]);
    }

    const malformed = await fetch(`${server.baseUrl}${base}/cart/items`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{not json',
    });
    expect([malformed.status, errorCode(await malformed.json())]).toEqual([400, 'validation-failed']);
  });

  it('returns the request id in the header and the error body, and honours a client one', async () => {
    const res = await fetch(`${server.baseUrl}/v1/sessions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ storeCode: 'nowhere' }),
    });
    const requestId = res.headers.get('x-request-id');
    expect(requestId).toMatch(/^[A-Za-z0-9._-]{8,64}$/);
    expect(ErrorDto.parse(await res.json()).error.requestId).toBe(requestId);

    const kept = await fetch(`${server.baseUrl}/v1/sessions/unknown-session/cart`, {
      headers: { 'x-request-id': 'integration-req-1234' },
    });
    expect(kept.headers.get('x-request-id')).toBe('integration-req-1234');
    expect(ErrorDto.parse(await kept.json()).error.requestId).toBe('integration-req-1234');
  });

  it('accepts big baskets: there is no item limit', async () => {
    const { base } = await enter();
    for (let i = 0; i < 25; i++) {
      expect((await api.post(`${base}/cart/items`, { barcode: BARCODES.ean13 })).status).toBe(200);
    }
    const cart = CartDto.parse((await api.post(`${base}/cart/items`, { barcode: BARCODES.ean8 })).body);
    expect(cart.itemCount).toBe(26);
  });

  it('an expired request unlocks the cart so the shopper can edit and pay again', async () => {
    const { base } = await enter();
    await api.post(`${base}/cart/items`, { barcode: BARCODES.ean13 });
    const checkout = await checkoutWithPush(base);
    const requestId = await requestIdOf(checkout);
    expect(errorCode((await checkoutWithPushRaw(base)).body)).toBe('checkout-in-progress');

    expect((await api.post(`/v1/dev/payments/${requestId}/settle`, { outcome: 'expired' })).body).toEqual({
      status: 'applied',
    });
    expect(CheckoutDto.parse((await api.get(`${base}/checkout`)).body).status).toBe('expired');
    expect(
      CartDto.parse((await api.post(`${base}/cart/items`, { barcode: BARCODES.ean8 })).body).status,
    ).toBe('open');

    const retry = await checkoutWithPush(base);
    expect(retry.totalCentavos).toBe(2_650 + 4_200);
  });

  it('the demo bank settles a session checkout by session id (fake mode only)', async () => {
    const { base, session } = await enter();
    const dev = `/v1/dev/sessions/${session.sessionId}/checkout/settle`;
    expect(errorCode((await api.post(dev, { outcome: 'paid' })).body)).toBe('checkout-not-found');
    await api.post(`${base}/cart/items`, { barcode: BARCODES.ean13 });
    await checkoutWithPush(base);
    expect((await api.post(dev, { outcome: 'paid' })).body).toEqual({ status: 'applied' });
    expect(CheckoutDto.parse((await api.get(`${base}/checkout`)).body)).toMatchObject({ status: 'paid' });
    expect(
      errorCode((await api.post('/v1/dev/sessions/nope/checkout/settle', { outcome: 'paid' })).body),
    ).toBe('checkout-not-found');
  });

  it('the demo bank answers 409, not 500, for a request it no longer knows (#295)', async () => {
    // A restart keeps the checkout in SQLite but empties the simulated bank's in-memory requests.
    // The dev routes used to throw here, so the demo answered 500.
    await server.repositories.checkouts.save(aRequestedCheckout());

    const res = await api.post(`/v1/dev/payments/${PAYMENT_REQUEST}/settle`, { outcome: 'paid' });

    expect(res.status).toBe(409);
    // There is no `payment-not-pending` in the contract; the lifecycle conflict code is the
    // closest existing one, and the message says what happened.
    expect(errorCode(res.body)).toBe('checkout-in-progress');
  });

  it('the demo bank answers 409 for a second, conflicting outcome instead of 500 (#295)', async () => {
    const { base } = await enter();
    await api.post(`${base}/cart/items`, { barcode: BARCODES.ean13 });
    const checkout = await checkoutWithPush(base);
    const dev = `/v1/dev/payments/${await requestIdOf(checkout)}/settle`;

    expect((await api.post(dev, { outcome: 'paid' })).body).toEqual({ status: 'applied' });

    const conflicting = await api.post(dev, { outcome: 'expired' });
    expect(conflicting.status).toBe(409);
    expect(errorCode(conflicting.body)).toBe('checkout-in-progress');
    // Repeating the outcome that won is still the idempotent duplicate answer.
    expect((await api.post(dev, { outcome: 'paid' })).body).toEqual({ status: 'duplicate' });
  });

  it('duplicate webhooks issue one receipt; forged or foreign webhooks are refused', async () => {
    const { base } = await enter();
    await api.post(`${base}/cart/items`, { barcode: BARCODES.ean13 });
    const checkout = await checkoutWithPush(base);
    const requestId = await requestIdOf(checkout);

    const webhook = settledWebhook(server, requestId, 'paid');
    const deliver = (headers: Record<string, string>, body: string, store = 'store-demo') =>
      fetch(`${server.baseUrl}/v1/webhooks/payments/${store}`, { method: 'POST', headers, body });

    const headers = { [FAKE_SIGNATURE_HEADER]: String(webhook.headers[FAKE_SIGNATURE_HEADER]) };
    expect((await deliver(headers, webhook.body)).status).toBe(204);
    expect((await deliver(headers, webhook.body)).status).toBe(204);
    const receipt = await server.repositories.receipts.findByCheckoutId(checkoutId(checkout.id));
    expect(receipt).not.toBeNull();
    expect(
      server.logger.entries.filter((e) => e.message === 'webhook processed').map((e) => e.context['result']),
    ).toEqual(['applied']);
    // The replay is a no-op caught by the persisted delivery identity, before settlement (#222).
    expect(
      server.logger.entries
        .filter((e) => e.message === 'duplicate webhook delivery')
        .map((e) => e.context['reason']),
    ).toEqual(['completed']);

    const forged = await deliver({ [FAKE_SIGNATURE_HEADER]: 'deadbeef' }, webhook.body);
    expect([forged.status, errorCode(await forged.json())]).toEqual([401, 'invalid-webhook']);
    const foreign = await deliver(headers, webhook.body, 'store-other');
    expect([foreign.status, errorCode(await foreign.json())]).toEqual([409, 'store-not-connected']);
  });

  it('reconciliation settles a checkout whose webhook never arrived', async () => {
    const { base } = await enter();
    await api.post(`${base}/cart/items`, { barcode: BARCODES.ean13 });
    const checkout = await checkoutWithPush(base);
    const requestId = await requestIdOf(checkout);

    settledWebhook(server, requestId, 'paid'); // paid at the bank, webhook lost
    expect(await server.reconcile.execute()).toMatchObject({ checked: 0, applied: 0 }); // too early to poll
    server.clock.advance(21_000);
    expect(await server.reconcile.execute()).toMatchObject({ checked: 1, applied: 1 });
    expect(CheckoutDto.parse((await api.get(`${base}/checkout`)).body)).toMatchObject({ status: 'paid' });
    expect((await api.get(`${base}/receipt`)).status).toBe(200);
  });

  it('a provider outage fails the checkout cleanly and the shopper can retry', async () => {
    const { base } = await enter();
    await api.post(`${base}/cart/items`, { barcode: BARCODES.ean13 });
    server.fakeGateway.failNextCreate('provider-unavailable');

    const res = await checkoutWithPushRaw(base);
    expect([res.status, errorCode(res.body)]).toEqual([503, 'payment-provider-unavailable']);
    expect(CartDto.parse((await api.get(`${base}/cart`)).body).status).toBe('open');
    expect((await checkoutWithPush(base)).status).toBe('requested');
  });
});
