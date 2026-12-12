import { describe, expect, it, vi } from 'vitest';
import { fillPath } from './fill-path';
import { HttpShopperApi } from './http-shopper-api';

const cart = {
  id: 'cart-1',
  status: 'open',
  lines: [],
  itemCount: 0,
  totalCentavos: 0,
  discounts: [],
  payableCentavos: 0,
};
const session = {
  sessionId: 'abcdefghijklmnopqrstuv',
  expiresAt: '2026-12-01T00:00:00.000Z',
  store: { id: 'store-demo', name: 'Súper Al Tiro Demo', paymentMode: 'live' as const },
  cart,
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const apiWith = (respond: (url: string, init: RequestInit) => Response | Promise<Response>) => {
  const fetch = vi.fn((input: RequestInfo | URL, init?: RequestInit) =>
    Promise.resolve(respond(String(input), init ?? {})),
  );
  return { api: new HttpShopperApi({ baseUrl: 'https://api.test', fetch }), fetch };
};

describe('HttpShopperApi', () => {
  it('builds requests from the shared ENDPOINTS registry and validates the response', async () => {
    const { api, fetch } = apiWith(() => json(201, session));
    const result = await api.startSession('demo');
    expect(result).toEqual({ ok: true, value: session, status: 201 });
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(url).toBe('https://api.test/v1/sessions');
    expect(init).toMatchObject({
      method: 'POST',
      body: JSON.stringify({ storeCode: 'demo' }),
      keepalive: true,
    });
  });

  it('fills and encodes path parameters for every cart call', async () => {
    const { api, fetch } = apiWith(() => json(200, cart));
    await api.getCart('s 1');
    await api.scanItem('s1', '4006381333931');
    await api.updateQuantity('s1', 'p-leche', 3);
    await api.removeItem('s1', 'p-jitomate#1');
    expect(fetch.mock.calls.map(([url, init]) => `${init?.method} ${String(url)}`)).toEqual([
      'GET https://api.test/v1/sessions/s%201/cart',
      'POST https://api.test/v1/sessions/s1/cart/items',
      'PATCH https://api.test/v1/sessions/s1/cart/items/p-leche',
      'DELETE https://api.test/v1/sessions/s1/cart/items/p-jitomate%231',
    ]);
  });

  it('reads the receipt and its rotating QR token through the shared contracts', async () => {
    const receipt = {
      id: 'r1',
      storeId: 'store-demo',
      lines: [],
      totalCentavos: 2650,
      subtotalCentavos: 2650,
      discounts: [],
      paidAt: '2026-12-01T18:00:00.000Z',
      paymentReference: 'DEMO000001',
      issuedAt: '2026-12-01T18:00:00.000Z',
      simulated: false,
      expiresAt: '2026-12-01T20:00:00.000Z',
    };
    const qr = { token: 'AT1.payload.signature', refreshAt: '2026-12-01T18:00:15.000Z' };
    const { api, fetch } = apiWith((url) => json(200, url.endsWith('/qr') ? qr : receipt));
    expect(await api.getReceipt('s1')).toEqual({ ok: true, value: receipt, status: 200 });
    expect(await api.getReceiptQr('s1')).toEqual({ ok: true, value: qr, status: 200 });
    expect(fetch.mock.calls.map(([url, init]) => `${init?.method} ${String(url)}`)).toEqual([
      'GET https://api.test/v1/sessions/s1/receipt',
      'GET https://api.test/v1/sessions/s1/receipt/qr',
    ]);
  });

  it('sends the client-generated scan id, and omits it for pre-#183 clients (#183)', async () => {
    const { api, fetch } = apiWith(() => json(200, cart));
    const scanId = '2f4b54c8-7d0a-4f0e-9a1b-1c2d3e4f5a6b';
    await api.scanItem('s1', '4006381333931', scanId);
    expect(fetch.mock.calls[0]?.[1]?.body).toBe(JSON.stringify({ barcode: '4006381333931', scanId }));
    await api.scanItem('s1', '4006381333931');
    expect(fetch.mock.calls[1]?.[1]?.body).toBe(JSON.stringify({ barcode: '4006381333931' }));
  });

  it('returns the API error code as a value', async () => {
    const { api } = apiWith(() => json(404, { error: { code: 'product-not-found', message: 'x' } }));
    expect(await api.scanItem('s1', '4006381333931')).toEqual({
      ok: false,
      error: 'product-not-found',
      status: 404,
    });
  });

  it('captures the request id and Retry-After of a failure (#171)', async () => {
    const { api } = apiWith(
      () =>
        new Response(JSON.stringify({ error: { code: 'rate-limited', message: 'slow down' } }), {
          status: 429,
          headers: {
            'content-type': 'application/json',
            'x-request-id': 'req-abc',
            'retry-after': '120',
          },
        }),
    );
    expect(await api.createCheckout('s1', { kind: 'push', phone: '5512345678' })).toMatchObject({
      ok: false,
      error: 'rate-limited',
      status: 429,
      requestId: 'req-abc',
      retryAfterSeconds: 120,
    });
  });

  it('reports network failures as network-unavailable, never by throwing', async () => {
    const { api } = apiWith(() => {
      throw new TypeError('Failed to fetch');
    });
    expect(await api.getCart('s1')).toEqual({ ok: false, error: 'network-unavailable', status: 0 });
  });

  it('rejects responses that break the contract', async () => {
    const { api } = apiWith(() => json(200, { ...cart, totalCentavos: -1 }));
    expect(await api.getCart('s1')).toMatchObject({ ok: false, error: 'invalid-response' });
    const html = apiWith(() => new Response('<html>', { status: 502 }));
    expect(await html.api.getCart('s1')).toEqual({ ok: false, error: 'invalid-response', status: 502 });
  });

  it('refuses to build a path with a missing parameter', () => {
    expect(() => fillPath('/v1/sessions/{sessionId}/cart', {})).toThrow(/sessionId/);
  });
});
