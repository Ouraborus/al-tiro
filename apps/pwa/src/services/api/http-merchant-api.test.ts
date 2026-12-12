import { MERCHANT_CSRF_HEADER, MERCHANT_CSRF_HEADER_VALUE } from '@al-tiro/contracts';
import { describe, expect, it, vi } from 'vitest';
import { HttpMerchantApi } from './merchant-api';

const merchant = {
  id: 'merchant-1',
  name: 'Katia',
  email: 'katia@ejemplo.mx',
  role: 'seller',
  storeId: null,
};
const session = {
  token: 'opaque-merchant-token',
  expiresAt: '2026-12-02T23:00:00.000Z',
  merchant,
};
const store = {
  id: 'store-1',
  name: 'Abarrotes La Esquina',
  branch: null,
  entryCode: 'abarrotes-la-esquina',
  paymentMode: 'demo' as const,
  entryPath: '/s/abarrotes-la-esquina',
  copiedProducts: 3,
  livePaymentsAllowed: false,
};
const merchantStore = {
  id: 'store-1',
  name: 'Abarrotes La Esquina',
  branch: null,
  entryCode: 'abarrotes-la-esquina',
  paymentMode: 'demo' as const,
  timeZone: 'America/Mexico_City' as const,
  connected: false,
  codiStatus: null,
  suspendedAt: null,
  suspensionReason: null,
  livePaymentsAllowed: false,
};
const catalogTemplate = { entryCode: 'demo' };
const paymentAccount = {
  storeId: 'store-1',
  connected: false,
  codiStatus: null,
  apiKeyId: null,
  bankAccountId: null,
  webhookUrl: 'https://api.test/v1/webhooks/payments',
  paymentMode: 'demo' as const,
  suspendedAt: null,
  suspensionReason: null,
  webhookSecretRotatedAt: null,
  previousWebhookSecretExpiresAt: null,
};
const metrics = {
  storeId: 'store-1',
  storeName: 'Abarrotes La Esquina',
  from: '2026-12-02T06:00:00.000Z',
  to: '2026-12-03T06:00:00.000Z',
  timezone: 'America/Mexico_City' as const,
  salesCentavos: 10_600,
  transactions: 2,
  averageTicketCentavos: 5_300,
  byHour: Array.from({ length: 24 }, (_, hour) => ({
    hour,
    transactions: hour === 6 ? 2 : 0,
    salesCentavos: hour === 6 ? 10_600 : 0,
  })),
  checks: { total: 1, matched: 1, mismatch: 0 },
  checkRate: 50,
  demoData: false,
  simulatedSalesCentavos: 0,
  simulatedTransactions: 0,
};

const reviewer = {
  id: 'merchant-9',
  name: 'Revisor Uno',
  email: 'revisor1@ejemplo.mx',
  stores: [{ id: 'store-1', name: 'Abarrotes La Esquina' }],
  checksInWindow: 3,
  createdAt: '2026-12-02T18:00:00.000Z',
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const apiWith = (respond: (url: string, init: RequestInit) => Response | Promise<Response>) => {
  const fetch = vi.fn((input: RequestInfo | URL, init?: RequestInit) =>
    Promise.resolve(respond(String(input), init ?? {})),
  );
  return { api: new HttpMerchantApi({ baseUrl: 'https://api.test', fetch }), fetch };
};

/** The headers every merchant call carries: the CRSF header and no bearer credential. */
const expectCookieTransport = (init: RequestInit | undefined): void => {
  expect(init?.credentials).toBe('same-origin');
  expect(init?.headers).toMatchObject({ [MERCHANT_CSRF_HEADER]: MERCHANT_CSRF_HEADER_VALUE });
  expect(init?.headers).not.toHaveProperty('authorization');
};

describe('HttpMerchantApi', () => {
  it('creates an account and opens a session through the shared endpoints', async () => {
    const { api, fetch } = apiWith(() => json(201, session));

    const result = await api.signUp({
      name: 'Katia',
      email: 'katia@ejemplo.mx',
      password: 'una frase larga',
    });

    expect(result).toEqual({ ok: true, value: session, status: 201 });
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(url).toBe('https://api.test/v1/merchant/accounts');
    expect(init).toMatchObject({
      method: 'POST',
      body: JSON.stringify({ name: 'Katia', email: 'katia@ejemplo.mx', password: 'una frase larga' }),
    });
    expectCookieTransport(init);
  });

  it('signs in and reads the merchant behind the cookie, with no bearer header', async () => {
    const { api, fetch } = apiWith(() => json(200, session));
    await api.signIn({ email: 'katia@ejemplo.mx', password: 'una frase larga' });
    expect(String(fetch.mock.calls[0]?.[0])).toBe('https://api.test/v1/merchant/sessions');
    expectCookieTransport(fetch.mock.calls[0]?.[1]);

    const me = apiWith(() => json(200, merchant));
    expect(await me.api.me()).toEqual({ ok: true, value: merchant, status: 200 });
    expectCookieTransport(me.fetch.mock.calls[0]?.[1]);
  });

  it('signs in with a Google ID token through the shared endpoint and cookie transport', async () => {
    const { api, fetch } = apiWith(() => json(200, session));

    const result = await api.signInWithGoogle('google-id-token');

    expect(result).toEqual({ ok: true, value: session, status: 200 });
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(String(url)).toBe('https://api.test/v1/merchant/sessions/google');
    expect(init?.method).toBe('POST');
    expect(init?.body).toBe(JSON.stringify({ idToken: 'google-id-token', role: 'seller' }));
    // Same credential behaviour as sign-up/sign-in: cookie rides along, CSRF header, no bearer.
    expectCookieTransport(init);
  });

  it('returns the identity-provider-unavailable code when Google cannot be reached', async () => {
    const { api } = apiWith(() =>
      json(503, { error: { code: 'identity-provider-unavailable', message: 'x' } }),
    );

    expect(await api.signInWithGoogle('google-id-token')).toEqual({
      ok: false,
      error: 'identity-provider-unavailable',
      status: 503,
    });
  });

  it('creates a store with the session cookie and the CSRF header', async () => {
    const { api, fetch } = apiWith(() => json(201, store));

    const result = await api.createStore({
      name: 'Abarrotes La Esquina',
      branch: 'Centro',
      copyCatalogFrom: 'demo',
    });

    expect(result).toEqual({ ok: true, value: store, status: 201 });
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(url).toBe('https://api.test/v1/stores');
    expectCookieTransport(init);
    expect(init?.body).toBe(
      JSON.stringify({ name: 'Abarrotes La Esquina', branch: 'Centro', copyCatalogFrom: 'demo' }),
    );
  });

  it('lists the merchant stores and the catalog template through the shared endpoint', async () => {
    const { api, fetch } = apiWith(() => json(200, { stores: [merchantStore], catalogTemplate }));

    const result = await api.listStores();

    expect(result).toEqual({
      ok: true,
      value: { stores: [merchantStore], catalogTemplate },
      status: 200,
    });
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(String(url)).toBe('https://api.test/v1/merchant/stores');
    expect(init?.method).toBe('GET');
    expectCookieTransport(init);
    expect(init?.body).toBeUndefined();
  });

  it('signs out through the sign-out endpoint, accepting only the contract answer', async () => {
    const { api, fetch } = apiWith(() => json(200, { signedOut: true }));

    expect(await api.signOut()).toEqual({ ok: true, value: { signedOut: true }, status: 200 });
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(String(url)).toBe('https://api.test/v1/merchant/sessions/sign-out');
    expect(init?.method).toBe('POST');
    expectCookieTransport(init);

    const broken = apiWith(() => json(200, { signedOut: false }));
    expect(await broken.api.signOut()).toMatchObject({ ok: false, error: 'invalid-response' });
  });

  it('captures the request id of a failure (#171)', async () => {
    const { api } = apiWith(
      () =>
        new Response(JSON.stringify({ error: { code: 'forbidden', message: 'nope' } }), {
          status: 403,
          headers: { 'content-type': 'application/json', 'x-request-id': 'req-merchant-1' },
        }),
    );
    expect(await api.listStores()).toMatchObject({
      ok: false,
      error: 'forbidden',
      status: 403,
      requestId: 'req-merchant-1',
    });
  });

  it('rejects a store list that breaks the contract', async () => {
    const { api } = apiWith(() =>
      json(200, { stores: [{ ...merchantStore, paymentMode: 'free' }], catalogTemplate }),
    );
    expect(await api.listStores()).toMatchObject({ ok: false, error: 'invalid-response' });
  });

  it('reads, connects, rotates, refreshes and disconnects the payment account of a store', async () => {
    const { api, fetch } = apiWith(() => json(200, paymentAccount));

    await api.getPaymentAccount('store 1');
    await api.connectPaymentAccount('store-1', {
      apiKey: 'pk_live_123',
      webhookSecret: 'whsec_123',
      apiKeyId: 'key-1',
    });
    await api.rotatePaymentAccount('store-1', {
      apiKey: 'pk_live_456',
      webhookSecret: 'whsec_456',
      apiKeyId: 'key-2',
      bankAccountId: '01codi',
    });
    await api.refreshPaymentAccount('store-1');
    await api.disconnectPaymentAccount('store-1');

    expect(fetch.mock.calls.map(([url, init]) => `${init?.method} ${String(url)}`)).toEqual([
      'GET https://api.test/v1/merchant/stores/store%201/payment-account',
      'PATCH https://api.test/v1/merchant/stores/store-1/payment-account',
      'POST https://api.test/v1/merchant/stores/store-1/payment-account/rotate',
      'POST https://api.test/v1/merchant/stores/store-1/payment-account/refresh',
      'DELETE https://api.test/v1/merchant/stores/store-1/payment-account',
    ]);
    expect(fetch.mock.calls[1]?.[1]?.body).toBe(
      JSON.stringify({ apiKey: 'pk_live_123', webhookSecret: 'whsec_123', apiKeyId: 'key-1' }),
    );
    expect(fetch.mock.calls[2]?.[1]?.body).toBe(
      JSON.stringify({
        apiKey: 'pk_live_456',
        webhookSecret: 'whsec_456',
        apiKeyId: 'key-2',
        bankAccountId: '01codi',
      }),
    );
    // Mutations need the CSRF header and send no credential of their own: the cookie rides along.
    for (const [, init] of fetch.mock.calls) expectCookieTransport(init);
  });

  it('reads the metrics of a store with the window as query parameters', async () => {
    const { api, fetch } = apiWith(() => json(200, metrics));

    const result = await api.getMetrics({
      storeId: 'store-1',
      from: '2026-12-02T06:00:00.000Z',
      to: '2026-12-03T06:00:00.000Z',
    });

    expect(result).toEqual({ ok: true, value: metrics, status: 200 });
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(String(url)).toBe(
      'https://api.test/v1/merchant/metrics?storeId=store-1&from=2026-12-02T06%3A00%3A00.000Z&to=2026-12-03T06%3A00%3A00.000Z',
    );
    expect(init?.method).toBe('GET');
    expectCookieTransport(init);
    expect(init?.body).toBeUndefined();
  });

  it('returns the API error code as a value', async () => {
    const { api } = apiWith(() => json(409, { error: { code: 'email-taken', message: 'x' } }));
    expect(
      await api.signUp({ name: 'Katia', email: 'katia@ejemplo.mx', password: 'una frase larga' }),
    ).toEqual({
      ok: false,
      error: 'email-taken',
      status: 409,
    });

    const forbidden = apiWith(() => json(403, { error: { code: 'forbidden', message: 'x' } }));
    expect(await forbidden.api.signOut()).toMatchObject({ ok: false, error: 'forbidden', status: 403 });
  });

  it('reports network failures as network-unavailable, never by throwing', async () => {
    const { api } = apiWith(() => {
      throw new TypeError('Failed to fetch');
    });
    expect(await api.getPaymentAccount('store-1')).toEqual({
      ok: false,
      error: 'network-unavailable',
      status: 0,
    });
  });

  it('rejects responses that break the contract', async () => {
    const { api } = apiWith(() => json(200, { ...paymentAccount, paymentMode: 'free' }));
    expect(await api.getPaymentAccount('store-1')).toMatchObject({
      ok: false,
      error: 'invalid-response',
    });
  });

  it('reads and mutates the review staff through the shared endpoints (#338)', async () => {
    const list = apiWith(() => json(200, { reviewers: [reviewer] }));
    expect(await list.api.listStaff()).toEqual({
      ok: true,
      value: { reviewers: [reviewer] },
      status: 200,
    });
    expect(String(list.fetch.mock.calls[0]?.[0])).toBe('https://api.test/v1/merchant/staff');
    expectCookieTransport(list.fetch.mock.calls[0]?.[1]);

    const create = apiWith(() => json(201, reviewer));
    const request = {
      name: 'Revisor Uno',
      email: 'revisor1@ejemplo.mx',
      temporaryPassword: 'clave temporal 1',
      storeIds: ['store-1'],
    };
    expect(await create.api.createStaff(request)).toEqual({ ok: true, value: reviewer, status: 201 });
    expect(String(create.fetch.mock.calls[0]?.[0])).toBe('https://api.test/v1/merchant/staff');
    expect(create.fetch.mock.calls[0]?.[1]).toMatchObject({
      method: 'POST',
      body: JSON.stringify(request),
    });
    expectCookieTransport(create.fetch.mock.calls[0]?.[1]);

    const assign = apiWith(() => json(200, reviewer));
    await assign.api.assignStaffStores('merchant-9', ['store-1']);
    expect(String(assign.fetch.mock.calls[0]?.[0])).toBe(
      'https://api.test/v1/merchant/staff/merchant-9/stores',
    );
    expect(assign.fetch.mock.calls[0]?.[1]).toMatchObject({
      method: 'PUT',
      body: JSON.stringify({ storeIds: ['store-1'] }),
    });
    expectCookieTransport(assign.fetch.mock.calls[0]?.[1]);

    // DELETE answers 204 with no body: the adapter must not try to parse it as a payload.
    const remove = apiWith(() => new Response(null, { status: 204 }));
    expect(await remove.api.removeStaff('merchant-9')).toEqual({
      ok: true,
      value: { removed: true },
      status: 204,
    });
    expect(String(remove.fetch.mock.calls[0]?.[0])).toBe('https://api.test/v1/merchant/staff/merchant-9');
    expect(remove.fetch.mock.calls[0]?.[1]).toMatchObject({ method: 'DELETE' });
    expectCookieTransport(remove.fetch.mock.calls[0]?.[1]);
  });
});
