import { PaymentAccountDto } from '@al-tiro/contracts';
import { storeId as toStoreId } from '@al-tiro/domain';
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

describe('merchant payment account over HTTP', () => {
  let server: TestServer;
  const api = () => client(server.baseUrl);

  const withServer = async (run: (http: ReturnType<typeof client>) => Promise<void>): Promise<void> => {
    server = await startTestServer();
    try {
      await run(api());
    } finally {
      await server.stop();
    }
  };

  const createStore = async (
    http: ReturnType<typeof client>,
    merchant: SignedUpMerchant,
    name = 'Abarrotes de Katia',
  ) => {
    const response = await http.post('/v1/stores', { name }, authorization(merchant.token));
    if (response.status !== 200) throw new Error(`store creation failed: ${JSON.stringify(response.body)}`);
    return (response.body as { id: string }).id;
  };

  const connect = (
    http: ReturnType<typeof client>,
    merchant: SignedUpMerchant,
    storeId: string,
    overrides: Record<string, unknown> = {},
  ) =>
    http.patch(
      `/v1/merchant/stores/${storeId}/payment-account`,
      { apiKey: API_KEY, webhookSecret: WEBHOOK_SECRET, ...overrides },
      authorization(merchant.token),
    );

  it('returns the empty state and the webhook URL before the merchant connects anything', () =>
    withServer(async (http) => {
      const merchant = await signUpMerchant(http);
      const storeId = await createStore(http, merchant);

      const response = await http.get(
        `/v1/merchant/stores/${storeId}/payment-account`,
        authorization(merchant.token),
      );
      expect(response.status).toBe(200);
      const account = PaymentAccountDto.parse(response.body);
      expect(account).toEqual({
        storeId,
        connected: false,
        codiStatus: null,
        apiKeyId: null,
        bankAccountId: null,
        webhookUrl: expect.stringMatching(new RegExp(`^http://[^/]+/v1/webhooks/payments/${storeId}$`)),
        paymentMode: 'demo',
        suspendedAt: null,
        suspensionReason: null,
      });
    }));

  it('stores the credentials, returns no secret and stays simulated while pey reports PENDING', () =>
    withServer(async (http) => {
      const merchant = await signUpMerchant(http);
      const storeId = await createStore(http, merchant);

      const response = await connect(http, merchant, storeId, {
        apiKeyId: 'key_01',
        bankAccountId: '01JBANKPENDING',
      });
      expect(response.status).toBe(200);
      const account = PaymentAccountDto.parse(response.body);
      expect(account).toMatchObject({
        storeId,
        connected: true,
        codiStatus: 'PENDING',
        apiKeyId: 'key_01',
        bankAccountId: '01JBANKPENDING',
        paymentMode: 'demo',
      });

      // The secrets are in the secret store, never in a response — the whole body included.
      expect(JSON.stringify(response.body)).not.toContain(API_KEY);
      expect(JSON.stringify(response.body)).not.toContain(WEBHOOK_SECRET);
      expect(await server.secrets.get(`store/${storeId}/pey/api-key`)).toEqual({
        ok: true,
        value: API_KEY,
      });
      expect(await server.secrets.get(`store/${storeId}/pey/webhook-secret`)).toEqual({
        ok: true,
        value: WEBHOOK_SECRET,
      });
      const stored = await server.repositories.stores.findById(toStoreId(storeId));
      expect(JSON.stringify(stored?.toSnapshot())).not.toContain(API_KEY);

      const read = await http.get(
        `/v1/merchant/stores/${storeId}/payment-account`,
        authorization(merchant.token),
      );
      expect(PaymentAccountDto.parse(read.body)).toEqual(account);
    }));

  it('goes live when pey already reports the account ACTIVE', () =>
    withServer(async (http) => {
      const merchant = await signUpMerchant(http);
      const storeId = await createStore(http, merchant);
      server.fakePaymentAccountVerifier?.setCodiStatus('01JBANKACTIVE', 'ACTIVE');

      const response = await connect(http, merchant, storeId, { bankAccountId: '01JBANKACTIVE' });
      expect(PaymentAccountDto.parse(response.body)).toMatchObject({
        codiStatus: 'ACTIVE',
        paymentMode: 'live',
      });
    }));

  it('refresh flips the store live once pey activates the account, and keeps it simulated while PENDING', () =>
    withServer(async (http) => {
      const merchant = await signUpMerchant(http);
      const storeId = await createStore(http, merchant);
      server.fakePaymentAccountVerifier?.setCodiStatus('01JBANKWAIT', 'PENDING');
      await connect(http, merchant, storeId, { bankAccountId: '01JBANKWAIT' });

      const pending = await http.post(
        `/v1/merchant/stores/${storeId}/payment-account/refresh`,
        {},
        authorization(merchant.token),
      );
      expect(PaymentAccountDto.parse(pending.body)).toMatchObject({
        codiStatus: 'PENDING',
        paymentMode: 'demo',
      });

      server.fakePaymentAccountVerifier?.setCodiStatus('01JBANKWAIT', 'ACTIVE');
      const active = await http.post(
        `/v1/merchant/stores/${storeId}/payment-account/refresh`,
        {},
        authorization(merchant.token),
      );
      expect(active.status).toBe(200);
      expect(PaymentAccountDto.parse(active.body)).toMatchObject({
        codiStatus: 'ACTIVE',
        paymentMode: 'live',
      });
    }));

  it('stays simulated on refresh when no bank account is linked: unknown is not activation', () =>
    withServer(async (http) => {
      const merchant = await signUpMerchant(http);
      const storeId = await createStore(http, merchant);
      await connect(http, merchant, storeId);

      const response = await http.post(
        `/v1/merchant/stores/${storeId}/payment-account/refresh`,
        {},
        authorization(merchant.token),
      );
      expect(PaymentAccountDto.parse(response.body)).toMatchObject({
        connected: true,
        codiStatus: null,
        paymentMode: 'demo',
      });
    }));

  it('refuses a revoked key on refresh and degrades the store to simulated', () =>
    withServer(async (http) => {
      const merchant = await signUpMerchant(http);
      const storeId = await createStore(http, merchant);
      await connect(http, merchant, storeId);

      server.fakePaymentAccountVerifier?.acceptKey('some-other-key');
      const response = await http.post(
        `/v1/merchant/stores/${storeId}/payment-account/refresh`,
        {},
        authorization(merchant.token),
      );
      expect([response.status, errorCode(response.body)]).toEqual([409, 'store-not-connected']);

      const read = await http.get(
        `/v1/merchant/stores/${storeId}/payment-account`,
        authorization(merchant.token),
      );
      expect(PaymentAccountDto.parse(read.body).paymentMode).toBe('demo');
    }));

  it("answers store-not-found for another merchant's store, never its data", () =>
    withServer(async (http) => {
      const owner = await signUpMerchant(http, { name: 'Tienda de Katia' });
      const storeId = await createStore(http, owner);
      await connect(http, owner, storeId, { bankAccountId: '01JBANKOWNER' });

      const intruder = await signUpMerchant(http, { name: 'Tienda Ajena' });
      const headers = authorization(intruder.token);

      const read = await http.get(`/v1/merchant/stores/${storeId}/payment-account`, headers);
      const write = await connect(http, intruder, storeId, { bankAccountId: '01JBANKINTRUDER' });
      const refresh = await http.post(`/v1/merchant/stores/${storeId}/payment-account/refresh`, {}, headers);
      for (const response of [read, write, refresh]) {
        expect([response.status, errorCode(response.body)]).toEqual([404, 'store-not-found']);
      }

      // The owner's account is untouched.
      const stillOwned = await http.get(
        `/v1/merchant/stores/${storeId}/payment-account`,
        authorization(owner.token),
      );
      expect(PaymentAccountDto.parse(stillOwned.body).bankAccountId).toBe('01JBANKOWNER');
    }));

  it('requires a merchant session on every payment-account route', () =>
    withServer(async (http) => {
      const merchant = await signUpMerchant(http);
      const storeId = await createStore(http, merchant);

      for (const response of [
        await http.get(`/v1/merchant/stores/${storeId}/payment-account`),
        await http.patch(`/v1/merchant/stores/${storeId}/payment-account`, {
          apiKey: API_KEY,
          webhookSecret: WEBHOOK_SECRET,
        }),
        await http.post(`/v1/merchant/stores/${storeId}/payment-account/refresh`, {}),
      ]) {
        expect([response.status, errorCode(response.body)]).toEqual([401, 'unauthorized']);
      }
    }));

  it('answers store-not-found for a malformed store id', () =>
    withServer(async (http) => {
      const merchant = await signUpMerchant(http);
      const response = await http.get(
        '/v1/merchant/stores/no%20existe/payment-account',
        authorization(merchant.token),
      );
      expect([response.status, errorCode(response.body)]).toEqual([404, 'store-not-found']);
    }));
});
