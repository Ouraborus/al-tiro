import { MerchantSessionDto, MerchantStoresResponse } from '@al-tiro/contracts';
import { storeId } from '@al-tiro/domain';
import { afterEach, describe, expect, it } from 'vitest';
import { authorization, client, errorCode, startTestServer, type TestServer } from './support.js';

/** The real-money store the team owns through the operator seller (#332). */
const KATIA = storeId('store-katia');
const SELLER_EMAIL = 'katia@example.com';
const SELLER_PASSWORD = 'contrasena-de-la-duena';

type HttpClient = ReturnType<typeof client>;

/** Signs an account in through the one login and returns its session. */
const signIn = async (api: HttpClient, email: string, password: string) => {
  const response = await api.post('/v1/merchant/sessions', { email, password });
  if (response.status !== 200) {
    throw new Error(`sign-in failed for ${email} (${response.status}): ${JSON.stringify(response.body)}`);
  }
  return MerchantSessionDto.parse(response.body);
};

describe('operator seller accounts (#332)', () => {
  let server: TestServer;

  afterEach(async () => {
    await server.stop();
    server.close();
  });

  it('boots a seller that owns katia, and the unified login lists the store', async () => {
    server = await startTestServer({
      OPERATOR_SELLERS: `store-katia=${SELLER_EMAIL}`,
      OPERATOR_SELLER_PASSWORD: SELLER_PASSWORD,
    });
    const api = client(server.baseUrl);

    const seller = await signIn(api, SELLER_EMAIL, SELLER_PASSWORD);
    expect(seller.merchant).toMatchObject({ role: 'seller', email: SELLER_EMAIL });
    // A seller is not bound to a single store the way a reviewer is.
    expect(seller.merchant.storeId).toBeNull();

    const stores = MerchantStoresResponse.parse(
      (await api.get('/v1/merchant/stores', authorization(seller.token))).body,
    );
    expect(stores.stores).toHaveLength(1);
    expect(stores.stores[0]).toMatchObject({ id: 'store-katia', name: 'Tienda de Katia' });

    // The seller may read the account: the screen explains it is deployment-managed...
    const account = await api.get(
      '/v1/merchant/stores/store-katia/payment-account',
      authorization(seller.token),
    );
    expect(account.status).toBe(200);
    // ...but not change the money route: katia's pey pair comes from the deployment's PEY_*.
    for (const response of [
      await api.delete('/v1/merchant/stores/store-katia/payment-account', authorization(seller.token)),
      await api.post(
        '/v1/merchant/stores/store-katia/payment-account/rotate',
        { apiKey: 'key_secret_value_123', webhookSecret: 'whsec_secret_value_456' },
        authorization(seller.token),
      ),
      await api.patch(
        '/v1/merchant/stores/store-katia/payment-account',
        { apiKey: 'key_secret_value_123', webhookSecret: 'whsec_secret_value_456' },
        authorization(seller.token),
      ),
      await api.post(
        '/v1/merchant/stores/store-katia/payment-account/refresh',
        {},
        authorization(seller.token),
      ),
    ]) {
      expect([response.status, errorCode(response.body)]).toEqual([409, 'fixture-store-managed']);
    }
  });

  it('changes nothing when the variables are empty', async () => {
    server = await startTestServer({});
    const api = client(server.baseUrl);

    // The fixture still exists but nobody owns it, no seller account was created, and the
    // configured seller cannot sign in: an empty configuration is the previous behaviour.
    expect((await server.repositories.stores.findById(KATIA))?.merchantId).toBeNull();
    expect(await server.repositories.merchants.list()).toEqual([]);
    const response = await api.post('/v1/merchant/sessions', {
      email: SELLER_EMAIL,
      password: SELLER_PASSWORD,
    });
    expect(response.status).toBe(401);
    expect(errorCode(response.body)).toBe('invalid-credentials');
  });
});
