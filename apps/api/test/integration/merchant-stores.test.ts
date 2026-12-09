import { MerchantStoresResponse } from '@al-tiro/contracts';
import { describe, expect, it } from 'vitest';
import {
  authorization,
  client,
  errorCode,
  signUpMerchant,
  startTestServer,
  type SignedUpMerchant,
  type TestServer,
} from './support.js';

const API_KEY = 'key_secret_value_123';
const WEBHOOK_SECRET = 'whsec_secret_value_456';

const STORE_KEYS = [
  'branch',
  'codiStatus',
  'connected',
  'entryCode',
  'id',
  'livePaymentsAllowed',
  'name',
  'paymentMode',
  'suspendedAt',
  'suspensionReason',
  'timeZone',
];

type HttpClient = ReturnType<typeof client>;

describe('merchant stores over HTTP', () => {
  let server: TestServer;
  const api = () => client(server.baseUrl);

  const withServer = async (run: (http: HttpClient) => Promise<void>): Promise<void> => {
    server = await startTestServer({ LIVE_PAYMENT_STORES: '*' });
    try {
      await run(api());
    } finally {
      await server.stop();
    }
  };

  const createStore = async (
    http: HttpClient,
    merchant: SignedUpMerchant,
    body: { name: string; branch?: string },
  ): Promise<{ id: string; entryCode: string }> => {
    const response = await http.post('/v1/stores', body, authorization(merchant.token));
    if (response.status !== 200) throw new Error(`store creation failed: ${JSON.stringify(response.body)}`);
    return response.body as { id: string; entryCode: string };
  };

  const connect = (
    http: HttpClient,
    merchant: SignedUpMerchant,
    storeId: string,
    overrides: Record<string, unknown> = {},
  ) =>
    http.patch(
      `/v1/merchant/stores/${storeId}/payment-account`,
      { apiKey: API_KEY, webhookSecret: WEBHOOK_SECRET, ...overrides },
      authorization(merchant.token),
    );

  it('requires a merchant session', () =>
    withServer(async (http) => {
      const anonymous = await http.get('/v1/merchant/stores');
      const bogus = await http.get('/v1/merchant/stores', authorization('not-a-real-token'));
      for (const response of [anonymous, bogus]) {
        expect([response.status, errorCode(response.body)]).toEqual([401, 'unauthorized']);
      }
    }));

  it('returns an empty list for a merchant that has not registered a store yet', () =>
    withServer(async (http) => {
      const merchant = await signUpMerchant(http);

      const response = await http.get('/v1/merchant/stores', authorization(merchant.token));
      expect(response.status).toBe(200);
      // The seeded demo stores are nobody's: they never show up in a merchant's list.
      expect(MerchantStoresResponse.parse(response.body)).toEqual({
        stores: [],
        // The debug environment offers the seeded demo catalog as a template (#296).
        catalogTemplate: { entryCode: 'demo' },
      });
    }));

  it('lists only the merchant stores, oldest first, with the payment-account summary', () =>
    withServer(async (http) => {
      const merchant = await signUpMerchant(http);
      const first = await createStore(http, merchant, { name: 'Abarrotes Norte', branch: 'Norte' });
      server.clock.advance(60_000);
      const second = await createStore(http, merchant, { name: 'Papelería Centro' });

      // The first store has an account pey already reports ACTIVE: it charges for real.
      server.fakePaymentAccountVerifier?.setCodiStatus('01JBANKACTIVE', 'ACTIVE');
      const connected = await connect(http, merchant, first.id, {
        apiKeyId: 'key_01',
        bankAccountId: '01JBANKACTIVE',
      });
      expect(connected.status).toBe(200);

      const raw = await fetch(`${server.baseUrl}/v1/merchant/stores`, {
        headers: authorization(merchant.token),
      });
      expect(raw.headers.get('cache-control')).toBe('no-store');
      const body = await raw.json();
      const { stores } = MerchantStoresResponse.parse(body);

      expect(stores.map((store) => store.id)).toEqual([first.id, second.id]);
      expect(stores[0]).toEqual({
        id: first.id,
        name: 'Abarrotes Norte',
        branch: 'Norte',
        entryCode: first.entryCode,
        paymentMode: 'live',
        connected: true,
        codiStatus: 'ACTIVE',
        suspendedAt: null,
        suspensionReason: null,
        livePaymentsAllowed: true,
        timeZone: 'America/Mexico_City',
      });
      expect(stores[1]).toEqual({
        id: second.id,
        name: 'Papelería Centro',
        branch: null,
        entryCode: second.entryCode,
        paymentMode: 'demo',
        connected: false,
        codiStatus: null,
        suspendedAt: null,
        suspensionReason: null,
        livePaymentsAllowed: true,
        timeZone: 'America/Mexico_City',
      });
      // The payment-account summary is the whole payment state: no credentials, no extra fields.
      expect(Object.keys(stores[0] ?? {}).sort()).toEqual(STORE_KEYS);
      expect(JSON.stringify(body)).not.toContain(API_KEY);
      expect(JSON.stringify(body)).not.toContain(WEBHOOK_SECRET);
    }));

  it('surfaces a suspended account with when and why it stopped charging', () =>
    withServer(async (http) => {
      const merchant = await signUpMerchant(http);
      const store = await createStore(http, merchant, { name: 'Abarrotes Suspendidos' });
      await connect(http, merchant, store.id, { bankAccountId: '01JBANKREVOKED' });

      // pey stops accepting the key: the refresh degrades the store and suspends the account.
      server.fakePaymentAccountVerifier?.acceptKey('some-other-key');
      server.clock.advance(120_000);
      const refreshed = await http.post(
        `/v1/merchant/stores/${store.id}/payment-account/refresh`,
        {},
        authorization(merchant.token),
      );
      expect([refreshed.status, errorCode(refreshed.body)]).toEqual([409, 'store-not-connected']);

      const response = await http.get('/v1/merchant/stores', authorization(merchant.token));
      const { stores } = MerchantStoresResponse.parse(response.body);
      expect(stores).toHaveLength(1);
      expect(stores[0]).toMatchObject({
        id: store.id,
        paymentMode: 'demo',
        connected: true,
        codiStatus: 'PENDING',
        suspendedAt: server.clock.now().toISOString(),
        suspensionReason: 'key-rejected',
      });
    }));

  it("never lists another merchant's stores, in either direction", () =>
    withServer(async (http) => {
      const ownerA = await signUpMerchant(http, { name: 'Comercio A' });
      const aOne = await createStore(http, ownerA, { name: 'Abarrotes A1' });
      server.clock.advance(60_000);
      const aTwo = await createStore(http, ownerA, { name: 'Abarrotes A2' });
      const ownerB = await signUpMerchant(http, { name: 'Comercio B' });
      const bOne = await createStore(http, ownerB, { name: 'Abarrotes B1' });

      const responseA = await http.get('/v1/merchant/stores', authorization(ownerA.token));
      const responseB = await http.get('/v1/merchant/stores', authorization(ownerB.token));
      const listA = MerchantStoresResponse.parse(responseA.body);
      const listB = MerchantStoresResponse.parse(responseB.body);

      expect(listA.stores.map((store) => store.id)).toEqual([aOne.id, aTwo.id]);
      expect(listB.stores.map((store) => store.id)).toEqual([bOne.id]);
      expect(JSON.stringify(responseA.body)).not.toContain(bOne.entryCode);
      expect(JSON.stringify(responseB.body)).not.toContain(aOne.entryCode);
    }));
});
