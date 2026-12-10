import { Barcode, Money, createProduct, productId, storeId as toStoreId } from '@al-tiro/domain';
import { BARCODES, FixedClock, SequentialIds } from '@al-tiro/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { MemoryLogger } from '../../src/adapters/logging/json-logger.js';
import { inMemoryRepositories } from '../../src/adapters/persistence/in-memory/in-memory-repositories.js';
import { FAKE_SIGNATURE_HEADER } from '../../src/adapters/payments/fake-payment-gateway.js';
import { signStandardWebhook } from '../../src/adapters/payments/pey/standard-webhooks.js';
import type { Repositories } from '../../src/application/ports/repositories/index.js';
import { connectStoreAccount, registerStoreDirect } from '../support/registered-store.js';
import { composeApp } from '../../src/main/composition-root.js';
import { loadConfig } from '../../src/main/config.js';
import {
  authorization,
  client,
  errorCode,
  signUpMerchant,
  startTestServer,
  type SignedUpMerchant,
  type TestServer,
} from './support.js';

const PROD_WEBHOOK_SECRET = `whsec_${Buffer.from('al-tiro-account-lifecycle').toString('base64')}`;
const TEAM_KEY_ID = '01JTEAMKEY';

const productionEnv = (extra: Record<string, string> = {}) => ({
  ADAPTERS: 'production',
  APP_ENV: 'debug',
  RECEIPT_HMAC_SECRET: 'x'.repeat(40),
  PEY_API_KEY: 'key',
  PEY_WEBHOOK_SECRET: PROD_WEBHOOK_SECRET,
  // Production boots only with the encrypted merchant-secret store (#177).
  SECRETS_MASTER_KEY: Buffer.alloc(32, 4).toString('base64'),
  // The store is registered after boot, so the whole deployment may go live (#31): the account
  // webhook of a store outside the allowlist is deliberately ignored.
  LIVE_PAYMENT_STORES: '*',
  ...extra,
});

const bankAccountPayload = (overrides: Record<string, unknown> = {}) =>
  JSON.stringify({
    id: 'evt-account-1',
    type: 'bank.account.updated',
    bankAccountId: '01JTEAMBANK',
    name: 'Abarrotes SA de CV',
    ownerType: 'API_KEY',
    ownerId: TEAM_KEY_ID,
    codiStatus: 'ACTIVE',
    clabe: '012180001234567899',
    entity: 'BUSINESS',
    ...overrides,
  });

/** A pey `bank.account.updated` delivery signed with Standard Webhooks. */
const peyDelivery = (clock: FixedClock, payload: string, secret = PROD_WEBHOOK_SECRET) => {
  const id = 'msg_account_1';
  const timestamp = Math.floor(clock.now().getTime() / 1_000);
  return {
    body: payload,
    headers: {
      'content-type': 'application/json',
      'webhook-id': id,
      'webhook-timestamp': String(timestamp),
      'webhook-signature': signStandardWebhook({ secret, id, timestamp, body: payload }),
    },
  };
};

describe('bank.account.updated routing (production provider)', () => {
  let stop: (() => Promise<void>) | null = null;
  afterEach(async () => {
    await stop?.();
    stop = null;
  });

  const boot = async (env: Record<string, string>) => {
    const clock = new FixedClock('2026-12-02T12:00:00.000Z');
    const logger = new MemoryLogger();
    const repos: Repositories = inMemoryRepositories();
    const composed = composeApp(loadConfig(env), { clock, logger, repositories: repos });
    await composed.ready;
    const server = await new Promise<{ baseUrl: string; stop: () => Promise<void> }>((resolve) => {
      const listening = composed.app.listen(0, () => {
        const address = listening.address();
        const port = typeof address === 'object' && address ? address.port : 0;
        resolve({
          baseUrl: `http://127.0.0.1:${port}`,
          stop: () =>
            new Promise<void>((done, fail) => {
              listening.closeAllConnections();
              listening.close((error) => (error ? fail(error) : done()));
            }),
        });
      });
    });
    stop = server.stop;
    const post = (path: string, delivery: { body: string; headers: Record<string, string> }) =>
      fetch(`${server.baseUrl}${path}`, {
        method: 'POST',
        headers: delivery.headers,
        body: delivery.body,
      });
    // #340: the store is registered through the use case, then connects its own account.
    const store = await registerStoreDirect(
      { stores: repos.stores, catalog: repos.catalog, clock, ids: new SequentialIds('l') },
      { name: 'Tienda del equipo', entryCode: 'equipo' },
    );
    const connect = () =>
      connectStoreAccount({ stores: repos.stores, secrets: composed.secrets }, store, {
        apiKey: 'key_secret_value_lifecycle_prod',
        webhookSecret: PROD_WEBHOOK_SECRET,
        apiKeyId: TEAM_KEY_ID,
        bankAccountId: '01JTEAMBANK',
        codiStatus: 'ACTIVE',
      });
    return { clock, logger, repos, post, connect };
  };

  const teamStore = async (repos: Repositories) => {
    const stores = await repos.stores.list();
    const store = stores.find((candidate) => candidate.entryCode === 'equipo');
    if (!store) throw new Error('missing registered store');
    return store;
  };

  it('applies an ACTIVE delivery to the store its key id names', async () => {
    const { clock, repos, post, connect } = await boot(productionEnv());
    await connect();

    const response = await post('/v1/webhooks/payments', peyDelivery(clock, bankAccountPayload()));
    expect(response.status).toBe(204);

    const store = await teamStore(repos);
    expect(store.paymentAccount?.codiStatus).toBe('ACTIVE');
    // The merchant connected the key without naming the account: the verified event teaches it.
    expect(store.paymentAccount?.bankAccountId).toBe('01JTEAMBANK');
    expect(store.isSuspended).toBe(false);
  });

  it('suspends on an ERROR delivery and clears the account-error on a later ACTIVE', async () => {
    const { clock, repos, post, connect } = await boot(productionEnv());
    await connect();

    expect(
      (await post('/v1/webhooks/payments', peyDelivery(clock, bankAccountPayload({ codiStatus: 'ERROR' }))))
        .status,
    ).toBe(204);
    expect((await teamStore(repos)).isSuspended).toBe(true);
    expect((await teamStore(repos)).suspensionReason).toBe('account-error');
    // A suspended account never charges: the store is simulated until refresh/connect decide.
    expect((await teamStore(repos)).paymentMode).toBe('demo');

    expect((await post('/v1/webhooks/payments', peyDelivery(clock, bankAccountPayload()))).status).toBe(204);
    expect((await teamStore(repos)).isSuspended).toBe(false);
    // ACTIVE clears the suspension but does not flip the store: only refresh/connect go live.
    expect((await teamStore(repos)).paymentMode).toBe('demo');
  });

  it('acknowledges unknown stores and keys without retrying forever', async () => {
    const { clock, post } = await boot(productionEnv());

    const unknownKey = await post(
      '/v1/webhooks/payments',
      peyDelivery(clock, bankAccountPayload({ ownerId: '01JNOBODY', bankAccountId: '01JNOBANK' })),
    );
    expect(unknownKey.status).toBe(204);
  });

  it('rejects forged account deliveries, like payments', async () => {
    const { clock, repos, post, connect } = await boot(productionEnv());
    await connect();

    const forged = await post(
      '/v1/webhooks/payments',
      peyDelivery(clock, bankAccountPayload(), `whsec_${Buffer.from('somebody-else').toString('base64')}`),
    );
    expect([forged.status, errorCode(await forged.json())]).toEqual([401, 'invalid-webhook']);
    expect((await teamStore(repos)).paymentAccount?.codiStatus).toBe('ACTIVE');
  });
});

describe('merchant payments lifecycle over HTTP (fake provider)', () => {
  let server: TestServer;
  afterEach(async () => {
    await server?.stop();
  });

  const http = () => client(server.baseUrl);

  const bootMerchant = async () => {
    // The real connection path: every store may use its own credentials (after the hackathon, #31).
    server = await startTestServer({ LIVE_PAYMENT_STORES: '*' });
    const api = http();
    const merchant = await signUpMerchant(api);
    const created = await api.post(
      '/v1/stores',
      { name: 'Abarrotes de Katia' },
      authorization(merchant.token),
    );
    if (created.status !== 200) throw new Error(`store creation failed: ${JSON.stringify(created.body)}`);
    const store = created.body as { id: string; entryCode: string };

    const connected = await api.patch(
      `/v1/merchant/stores/${store.id}/payment-account`,
      {
        apiKey: 'key_secret_value_lifecycle',
        webhookSecret: 'whsec_secret_value_lifecycle',
        apiKeyId: '01JKEYLIFE',
        bankAccountId: '01JBANKLIFE',
      },
      authorization(merchant.token),
    );
    if (connected.status !== 200) throw new Error(`connect failed: ${JSON.stringify(connected.body)}`);
    return { api, merchant, store };
  };

  const readAccount = async (api: ReturnType<typeof client>, merchant: SignedUpMerchant, storeId: string) => {
    const response = await api.get(
      `/v1/merchant/stores/${storeId}/payment-account`,
      authorization(merchant.token),
    );
    expect(response.status).toBe(200);
    return response.body as {
      connected: boolean;
      codiStatus: string | null;
      bankAccountId: string | null;
      paymentMode: string;
      suspendedAt: string | null;
      suspensionReason: string | null;
    };
  };

  /** Plays the simulated provider: an account lifecycle delivery signed with its secret. */
  const deliverAccount = async (payload: string, signature?: string) => {
    const response = await fetch(`${server.baseUrl}/v1/webhooks/payments`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        [FAKE_SIGNATURE_HEADER]: signature ?? server.fakeGateway.sign(payload),
      },
      body: payload,
    });
    return response;
  };

  /** A shopper session with one product in the cart at the merchant's store. */
  const shopperWithCart = async (
    api: ReturnType<typeof client>,
    store: { id: string; entryCode: string },
  ) => {
    const product = await createProduct({
      id: productId('p-life'),
      storeId: toStoreId(store.id),
      name: 'Leche entera 1 L',
      barcode: barcodeParse(BARCODES.ean13),
      pricing: { kind: 'unit', price: Money.of(2_650) },
    });
    if (!product.ok) throw new Error(product.error);
    await server.repositories.catalog.save(product.value);

    const session = await api.post('/v1/sessions', { storeCode: store.entryCode });
    if (session.status >= 300) throw new Error(`session failed: ${JSON.stringify(session.body)}`);
    const sessionId = (session.body as { sessionId: string }).sessionId;
    const scanned = await api.post(`/v1/sessions/${sessionId}/cart/items`, { barcode: BARCODES.ean13 });
    if (scanned.status >= 300) throw new Error(`scan failed: ${JSON.stringify(scanned.body)}`);
    return sessionId;
  };

  const barcodeParse = (raw: string) => {
    const parsed = Barcode.parse(raw);
    if (!parsed.ok) throw new Error(parsed.error);
    return parsed.value;
  };

  it('moves the CoDi status on a fake bank.account.updated without flipping the store live', async () => {
    const { api, merchant, store } = await bootMerchant();

    const response = await deliverAccount(
      bankAccountPayload({ ownerId: '01JKEYLIFE', bankAccountId: '01JBANKLIFE' }),
    );
    expect(response.status).toBe(204);

    const account = await readAccount(api, merchant, store.id);
    expect(account).toMatchObject({
      connected: true,
      codiStatus: 'ACTIVE',
      bankAccountId: '01JBANKLIFE',
      paymentMode: 'demo',
      suspendedAt: null,
      suspensionReason: null,
    });
  });

  it('suspends on ERROR and refuses the shopper checkout before calling the provider', async () => {
    const { api, merchant, store } = await bootMerchant();
    const sessionId = await shopperWithCart(api, store);

    const errored = await deliverAccount(
      bankAccountPayload({
        ownerId: '01JKEYLIFE',
        bankAccountId: '01JBANKLIFE',
        codiStatus: 'ERROR',
      }),
    );
    expect(errored.status).toBe(204);
    const suspended = await readAccount(api, merchant, store.id);
    expect(suspended.suspensionReason).toBe('account-error');
    expect(suspended.suspendedAt).not.toBeNull();

    const checkout = await api.post(`/v1/sessions/${sessionId}/checkout`, {
      channel: { kind: 'push', phone: '5512345678' },
    });
    expect([checkout.status, errorCode(checkout.body)]).toEqual([409, 'store-not-connected']);
    // The cart is untouched: the shopper can retry once the merchant fixes the account.
    const cart = await api.get(`/v1/sessions/${sessionId}/cart`);
    expect((cart.body as { status: string }).status).toBe('open');
  });

  it('clears an account-error suspension on a later ACTIVE', async () => {
    const { api, merchant, store } = await bootMerchant();
    const payload = bankAccountPayload({ ownerId: '01JKEYLIFE', bankAccountId: '01JBANKLIFE' });

    await deliverAccount(
      bankAccountPayload({ ownerId: '01JKEYLIFE', bankAccountId: '01JBANKLIFE', codiStatus: 'ERROR' }),
    );
    expect((await readAccount(api, merchant, store.id)).suspensionReason).toBe('account-error');

    expect((await deliverAccount(payload)).status).toBe(204);
    const account = await readAccount(api, merchant, store.id);
    expect(account.suspendedAt).toBeNull();
    expect(account.suspensionReason).toBeNull();
    expect(account.paymentMode).toBe('demo');
  });

  it('acknowledges unknown stores and rejects forged account deliveries', async () => {
    const { api, merchant, store } = await bootMerchant();

    const unknown = await deliverAccount(
      bankAccountPayload({ ownerId: '01JNOBODY', bankAccountId: '01JNOBANK' }),
    );
    expect(unknown.status).toBe(204);

    const forged = await deliverAccount(bankAccountPayload({ ownerId: '01JKEYLIFE' }), 'not-the-signature');
    expect([forged.status, errorCode(await forged.json())]).toEqual([401, 'invalid-webhook']);
    expect((await readAccount(api, merchant, store.id)).suspendedAt).toBeNull();
  });

  it('suspends as key-rejected when the provider refuses the key on a checkout', async () => {
    const { api, merchant, store } = await bootMerchant();
    const sessionId = await shopperWithCart(api, store);

    server.fakeGateway.failNextCreate('key-rejected');
    const checkout = await api.post(`/v1/sessions/${sessionId}/checkout`, {
      channel: { kind: 'push', phone: '5512345678' },
    });
    expect([checkout.status, errorCode(checkout.body)]).toEqual([402, 'payment-rejected']);

    const account = await readAccount(api, merchant, store.id);
    expect(account.suspensionReason).toBe('key-rejected');
    expect(account.paymentMode).toBe('demo');
  });

  it('suspends as key-rejected when refresh finds the key revoked', async () => {
    const { api, merchant, store } = await bootMerchant();
    server.fakePaymentAccountVerifier?.acceptKey('some-other-key');

    const refresh = await api.post(
      `/v1/merchant/stores/${store.id}/payment-account/refresh`,
      {},
      authorization(merchant.token),
    );
    expect([refresh.status, errorCode(refresh.body)]).toEqual([409, 'store-not-connected']);
    const account = await readAccount(api, merchant, store.id);
    expect(account.suspensionReason).toBe('key-rejected');
    expect(account.connected).toBe(true);
  });

  it('disconnects: deletes the secrets, returns to the connect form state and is idempotent', async () => {
    const { api, merchant, store } = await bootMerchant();
    const path = `/v1/merchant/stores/${store.id}/payment-account`;

    const response = await api.delete(path, authorization(merchant.token));
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      storeId: store.id,
      connected: false,
      codiStatus: null,
      apiKeyId: null,
      bankAccountId: null,
      paymentMode: 'demo',
      suspendedAt: null,
      suspensionReason: null,
    });
    expect(await server.secrets.get(`store/${store.id}/pey/api-key`)).toEqual({
      ok: false,
      error: 'not-found',
    });
    expect(await server.secrets.get(`store/${store.id}/pey/webhook-secret`)).toEqual({
      ok: false,
      error: 'not-found',
    });

    const second = await api.delete(path, authorization(merchant.token));
    expect(second.status).toBe(200);
    expect(second.body).toMatchObject({ connected: false, paymentMode: 'demo' });
  });

  it("answers store-not-found for another merchant's store on every lifecycle route", async () => {
    const { api, store } = await bootMerchant();
    const intruder = await signUpMerchant(api, { name: 'Tienda Ajena' });
    const headers = authorization(intruder.token);
    const path = `/v1/merchant/stores/${store.id}/payment-account`;

    for (const response of [
      await api.get(path, headers),
      await api.patch(path, { apiKey: 'key_intruder_123', webhookSecret: 'whsec_intruder_123' }, headers),
      await api.post(`${path}/refresh`, {}, headers),
      await api.delete(path, headers),
    ]) {
      expect([response.status, errorCode(response.body)]).toEqual([404, 'store-not-found']);
    }

    // The owner's account and secrets are untouched.
    expect(await server.secrets.get(`store/${store.id}/pey/api-key`)).toEqual({
      ok: true,
      value: 'key_secret_value_lifecycle',
    });
  });
});
