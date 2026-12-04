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
const ROTATED_API_KEY = 'key_secret_value_rotated_789';
const ROTATED_WEBHOOK_SECRET = 'whsec_secret_value_rotated_012';

describe('merchant payment account over HTTP', () => {
  let server: TestServer;
  const api = () => client(server.baseUrl);

  /** Every store may go live here; the hackathon default is tested on its own below (#31). */
  const withServer = async (
    run: (http: ReturnType<typeof client>) => Promise<void>,
    env: NodeJS.ProcessEnv = { LIVE_PAYMENT_STORES: '*' },
  ): Promise<void> => {
    server = await startTestServer(env);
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

  const rotate = (
    http: ReturnType<typeof client>,
    merchant: SignedUpMerchant,
    storeId: string,
    overrides: Record<string, unknown> = {},
    headers = authorization(merchant.token),
  ) =>
    http.post(
      `/v1/merchant/stores/${storeId}/payment-account/rotate`,
      {
        apiKey: ROTATED_API_KEY,
        webhookSecret: ROTATED_WEBHOOK_SECRET,
        apiKeyId: 'key_new',
        ...overrides,
      },
      headers,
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
        livePaymentsAllowed: true,
        suspendedAt: null,
        suspensionReason: null,
        webhookSecretRotatedAt: null,
        previousWebhookSecretExpiresAt: null,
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
      // A first connection has no retired secret: there was no rotation.
      expect(await server.secrets.get(`store/${storeId}/pey/webhook-secret.previous`)).toEqual({
        ok: false,
        error: 'not-found',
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

  // HACKATHON(#31): remove after Hackatón México 2026
  it('connects a merchant store in hackathon demo mode under the default: no verification, no secret', () =>
    withServer(async (http) => {
      const merchant = await signUpMerchant(http);
      const storeId = await createStore(http, merchant);

      const response = await connect(http, merchant, storeId, { bankAccountId: '01JBANKACTIVE' });
      expect(PaymentAccountDto.parse(response.body)).toMatchObject({
        codiStatus: 'ACTIVE',
        paymentMode: 'demo',
        livePaymentsAllowed: false,
        apiKeyId: null,
        bankAccountId: null,
      });
      // The deployment's verifier (pey in production) is never asked; nothing is stored.
      expect(server.fakePaymentAccountVerifier?.calls).toBe(0);
      expect(await server.secrets.get(`store/${storeId}/pey/api-key`)).toEqual({
        ok: false,
        error: 'not-found',
      });
      const refreshed = await http.post(
        `/v1/merchant/stores/${storeId}/payment-account/refresh`,
        {},
        authorization(merchant.token),
      );
      expect(PaymentAccountDto.parse(refreshed.body)).toMatchObject({ paymentMode: 'demo' });
      const stored = await server.repositories.stores.findById(toStoreId(storeId));
      expect(stored?.paymentMode).toBe('demo');
    }, {}));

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

  it('rotates the pair: the retired webhook secret stays, the old key is gone, the DTO shows the deadline', () =>
    withServer(async (http) => {
      const merchant = await signUpMerchant(http);
      const storeId = await createStore(http, merchant);
      await connect(http, merchant, storeId, { apiKeyId: 'key_old', bankAccountId: '01JBANKROT' });

      const response = await rotate(http, merchant, storeId);
      expect(response.status).toBe(200);
      const account = PaymentAccountDto.parse(response.body);
      const rotatedAt = server.clock.now();
      expect(account).toMatchObject({
        storeId,
        connected: true,
        apiKeyId: 'key_new',
        bankAccountId: '01JBANKROT',
        codiStatus: 'PENDING',
        paymentMode: 'demo',
        webhookSecretRotatedAt: rotatedAt.toISOString(),
        previousWebhookSecretExpiresAt: new Date(rotatedAt.getTime() + 24 * 60 * 60 * 1_000).toISOString(),
        suspendedAt: null,
        suspensionReason: null,
      });

      // New pair current; the old webhook secret is only the retired slot.
      expect(await server.secrets.get(`store/${storeId}/pey/api-key`)).toEqual({
        ok: true,
        value: ROTATED_API_KEY,
      });
      expect(await server.secrets.get(`store/${storeId}/pey/webhook-secret`)).toEqual({
        ok: true,
        value: ROTATED_WEBHOOK_SECRET,
      });
      expect(await server.secrets.get(`store/${storeId}/pey/webhook-secret.previous`)).toEqual({
        ok: true,
        value: WEBHOOK_SECRET,
      });
      // No secret ever travels in a response body.
      expect(JSON.stringify(response.body)).not.toContain(ROTATED_API_KEY);
      expect(JSON.stringify(response.body)).not.toContain(ROTATED_WEBHOOK_SECRET);
      expect(JSON.stringify(response.body)).not.toContain(WEBHOOK_SECRET);

      // The read reflects the same deadline.
      const read = await http.get(
        `/v1/merchant/stores/${storeId}/payment-account`,
        authorization(merchant.token),
      );
      expect(PaymentAccountDto.parse(read.body)).toEqual(account);
    }));

  it('keeps a live store live on rotation when pey still reports the account ACTIVE', () =>
    withServer(async (http) => {
      const merchant = await signUpMerchant(http);
      const storeId = await createStore(http, merchant);
      server.fakePaymentAccountVerifier?.setCodiStatus('01JBANKACTIVE2', 'ACTIVE');
      await connect(http, merchant, storeId, { bankAccountId: '01JBANKACTIVE2' });

      const response = await rotate(http, merchant, storeId);
      expect(response.status).toBe(200);
      expect(PaymentAccountDto.parse(response.body)).toMatchObject({
        codiStatus: 'ACTIVE',
        paymentMode: 'live',
        apiKeyId: 'key_new',
      });
    }));

  it('answers store-not-connected when rotating a store with no account', () =>
    withServer(async (http) => {
      const merchant = await signUpMerchant(http);
      const storeId = await createStore(http, merchant);

      const response = await rotate(http, merchant, storeId);
      expect([response.status, errorCode(response.body)]).toEqual([409, 'store-not-connected']);
    }));

  it('validates the rotation request and answers store-not-found for another merchant', () =>
    withServer(async (http) => {
      const owner = await signUpMerchant(http, { name: 'Tienda de Katia' });
      const storeId = await createStore(http, owner);
      await connect(http, owner, storeId);

      const invalid = await rotate(http, owner, storeId, { webhookSecret: undefined });
      expect([invalid.status, errorCode(invalid.body)]).toEqual([400, 'validation-failed']);

      const intruder = await signUpMerchant(http, { name: 'Tienda Ajena' });
      const intruded = await rotate(http, intruder, storeId);
      expect([intruded.status, errorCode(intruded.body)]).toEqual([404, 'store-not-found']);

      // The owner's pair is untouched by the refused calls.
      expect(await server.secrets.get(`store/${storeId}/pey/webhook-secret`)).toEqual({
        ok: true,
        value: WEBHOOK_SECRET,
      });
    }));

  it('deletes the retired secret on disconnect, not only the current pair', () =>
    withServer(async (http) => {
      const merchant = await signUpMerchant(http);
      const storeId = await createStore(http, merchant);
      await connect(http, merchant, storeId);
      await rotate(http, merchant, storeId);
      expect(await server.secrets.get(`store/${storeId}/pey/webhook-secret.previous`)).toEqual({
        ok: true,
        value: WEBHOOK_SECRET,
      });

      const response = await http.delete(
        `/v1/merchant/stores/${storeId}/payment-account`,
        authorization(merchant.token),
      );
      expect(response.status).toBe(200);
      for (const ref of ['api-key', 'webhook-secret', 'webhook-secret.previous']) {
        expect(await server.secrets.get(`store/${storeId}/pey/${ref}`)).toEqual({
          ok: false,
          error: 'not-found',
        });
      }
      expect(PaymentAccountDto.parse(response.body)).toMatchObject({
        connected: false,
        webhookSecretRotatedAt: null,
        previousWebhookSecretExpiresAt: null,
      });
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
        await http.post(`/v1/merchant/stores/${storeId}/payment-account/rotate`, {
          apiKey: API_KEY,
          webhookSecret: WEBHOOK_SECRET,
        }),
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
