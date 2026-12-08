import { CheckoutDto, PaymentAccountDto, SessionDto } from '@al-tiro/contracts';
import {
  Barcode,
  EntryCode,
  Money,
  Store,
  createProduct,
  paymentAccount,
  productId,
  storeId,
  type StoreId,
} from '@al-tiro/domain';
import { BARCODES, FixedClock, SequentialIds } from '@al-tiro/testing';
import { afterAll, describe, expect, it } from 'vitest';
import { MemoryLogger } from '../../src/adapters/logging/json-logger.js';
import { inMemoryRepositories } from '../../src/adapters/persistence/in-memory/in-memory-repositories.js';
import { composeApp } from '../../src/main/composition-root.js';
import { loadConfig } from '../../src/main/config.js';
import { KATIA_STORE } from '../../src/main/demo-store.js';
import { FakePeyServer } from '../support/fake-pey-server.js';
import { authorization, client, errorCode, listen, signUpMerchant } from './support.js';

/**
 * HACKATHON(#31): remove after Hackatón México 2026
 *
 * The production composition under the hackathon default (`LIVE_PAYMENT_STORES` unset: only
 * `store-katia`), against a local stand-in for pey. A store outside the list never uses its
 * merchant's credentials with pey: its connection is simulated, nothing is stored, and its
 * simulated payments settle at once, exactly like the `demo` store's.
 */
const clock = new FixedClock('2026-12-03T12:00:00.000Z');
const pey = await FakePeyServer.start(() => clock.now());

const unwrap = <T>(r: { ok: true; value: T } | { ok: false; error: string }): T => {
  if (!r.ok) throw new Error(r.error);
  return r.value;
};

/** A store a merchant connected for real before the policy existed: recorded `live`. */
const LEGACY = {
  store: storeId('store-ajena'),
  code: 'ajena',
  apiKey: 'sk_live_ajena_0001',
  apiKeyId: '01JKEYAJENA',
  webhookSecret: `whsec_${Buffer.from('ajena-secret').toString('base64')}`,
} as const;
pey.addKey(LEGACY);

const productFor = (store: StoreId, code: string) =>
  unwrap(
    createProduct({
      id: productId(`p-${code}`),
      storeId: store,
      name: `Producto ${code}`,
      barcode: unwrap(Barcode.parse(BARCODES.ean13)),
      pricing: { kind: 'unit', price: Money.of(2_650) },
    }),
  );

const productionEnv = (extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv => ({
  ADAPTERS: 'production',
  APP_ENV: 'debug',
  RECEIPT_HMAC_SECRET: 'x'.repeat(40),
  STAFF_TOKENS: 'store-demo:demo-staff-token',
  PEY_API_KEY: 'sk_live_katia',
  PEY_WEBHOOK_SECRET: `whsec_${Buffer.from('katia').toString('base64')}`,
  SECRETS_MASTER_KEY: Buffer.alloc(32, 7).toString('base64'),
  ...extra,
});

/** Boots the production composition with the legacy `live` record already in the database. */
const boot = async (env: NodeJS.ProcessEnv = {}) => {
  const repos = inMemoryRepositories();
  const registered = unwrap(
    Store.register({
      id: LEGACY.store,
      name: 'Tienda ajena',
      branch: null,
      entryCode: unwrap(EntryCode.parse(LEGACY.code)),
      paymentMode: 'live',
      now: clock.now(),
    }),
  );
  const account = unwrap(
    paymentAccount({
      provider: 'pey',
      apiKeyId: LEGACY.apiKeyId,
      secretRef: `store/${LEGACY.store}/pey`,
      codiStatus: 'ACTIVE',
      connectedAt: clock.now(),
    }),
  );
  await repos.stores.save(registered.connectPaymentAccount(account));
  await repos.catalog.save(productFor(LEGACY.store, LEGACY.code));
  const logger = new MemoryLogger();
  const composed = composeApp(loadConfig(productionEnv(env)), {
    clock,
    ids: new SequentialIds(`h${Math.random().toString(36).slice(2, 6)}`),
    logger,
    repositories: repos,
    peyBaseUrl: pey.url,
  });
  await composed.secrets.put(`store/${LEGACY.store}/pey/api-key`, LEGACY.apiKey);
  await composed.secrets.put(`store/${LEGACY.store}/pey/webhook-secret`, LEGACY.webhookSecret);
  await composed.ready;
  return { composed, repos, logger };
};

const { composed, repos, logger } = await boot();
const server = await listen(composed.app);
const api = client(server.baseUrl);
const bodies: string[] = [];
const record = <T extends { body: unknown }>(res: T): T => {
  bodies.push(JSON.stringify(res.body));
  return res;
};

afterAll(async () => {
  await server.stop();
  await pey.close();
});

const deliver = (path: string, webhook: { headers: Record<string, string | undefined>; body: string }) =>
  fetch(`${server.baseUrl}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(webhook.headers as Record<string, string>) },
    body: webhook.body,
  });

/** Enters the store, scans one product and asks for a push charge. */
const buy = async (code: string) => {
  const session = SessionDto.parse(record(await api.post('/v1/sessions', { storeCode: code })).body);
  const base = `/v1/sessions/${session.sessionId}`;
  await api.post(`${base}/cart/items`, { barcode: BARCODES.ean13 });
  const checkout = CheckoutDto.parse(
    (await api.post(`${base}/checkout`, { channel: { kind: 'push', phone: '5512345678' } })).body,
  );
  return { session, base, checkout };
};

const peyCallsDuring = async (run: () => Promise<void>) => {
  const before = pey.calls.length;
  await run();
  return pey.calls.slice(before);
};

describe('hackathon demo mode under the default LIVE_PAYMENT_STORES (#31)', () => {
  it('demotes a persisted live store outside the list at boot and keeps katia live', async () => {
    expect((await repos.stores.findById(LEGACY.store))?.paymentMode).toBe('demo');
    expect((await repos.stores.findById(KATIA_STORE.id))?.paymentMode).toBe('live');
    expect(logger.entries).toContainEqual(
      expect.objectContaining({
        message: 'store outside the live-payments allowlist moved to simulated payments',
      }),
    );
  });

  it('demotes katia too when the operator excludes it', async () => {
    const excluded = await boot({ LIVE_PAYMENT_STORES: 'store-otra' });
    try {
      expect((await excluded.repos.stores.findById(KATIA_STORE.id))?.paymentMode).toBe('demo');
      expect((await excluded.repos.stores.findById(LEGACY.store))?.paymentMode).toBe('demo');
    } finally {
      excluded.composed.close();
    }
  });

  it('drops the legacy credentials and pey ids of a store outside the list at boot', async () => {
    const store = await repos.stores.findById(LEGACY.store);
    expect(store?.paymentAccount).toMatchObject({
      apiKeyId: null,
      bankAccountId: null,
      codiStatus: 'ACTIVE',
    });
    expect(await composed.secrets.get(`store/${LEGACY.store}/pey/api-key`)).toEqual({
      ok: false,
      error: 'not-found',
    });
    expect(await composed.secrets.get(`store/${LEGACY.store}/pey/webhook-secret`)).toEqual({
      ok: false,
      error: 'not-found',
    });
    expect(logger.entries).toContainEqual(
      expect.objectContaining({
        message: 'third-party payment credentials dropped from a store outside the allowlist',
      }),
    );
    // Credentials never reach the logs, only ids and refs.
    expect(JSON.stringify(logger.entries)).not.toContain(LEGACY.apiKey);
    expect(JSON.stringify(logger.entries)).not.toContain(LEGACY.webhookSecret);
  });

  it('charges a demoted store through the simulated provider and settles it at once', async () => {
    let sale!: Awaited<ReturnType<typeof buy>>;
    const calls = await peyCallsDuring(async () => {
      sale = await buy(LEGACY.code);
      // The purge left the account without a key id; the simulated delivery carries none either.
      const settled = await api.post(`/v1/dev/sessions/${sale.session.sessionId}/checkout/settle`, {
        outcome: 'paid',
      });
      expect(settled.body).toEqual({ status: 'applied' });
    });
    expect(calls).toEqual([]);
    expect(CheckoutDto.parse((await api.get(`${sale.base}/checkout`)).body).status).toBe('paid');
  });

  it('rejects a pey-signed delivery routed by apiKeyId to a store outside the list, and settles nothing', async () => {
    const sale = await buy(LEGACY.code);
    const body = JSON.stringify({
      amount: 26.5,
      apiKeyId: LEGACY.apiKeyId,
      concept: 'Compra',
      datePaid: Math.floor(clock.now().getTime() / 1_000),
      metadata: { externalMetadata: { checkoutId: sale.checkout.id, storeId: LEGACY.store } },
      numRef: '0',
      transactionId: 'tx-ajena-1',
      type: 'codi.pn.payment_received',
    });
    // Authentic for the merchant's own key: still never accepted while the store is simulated.
    const delivery = pey.signedWebhook(body, LEGACY.webhookSecret);
    for (const path of ['/v1/webhooks/payments', `/v1/webhooks/payments/${LEGACY.store}`]) {
      const res = await deliver(path, delivery);
      expect([res.status, errorCode(await res.json())]).toEqual([401, 'invalid-webhook']);
    }
    expect(CheckoutDto.parse((await api.get(`${sale.base}/checkout`)).body).status).toBe('requested');
    expect(await repos.receipts.findByCheckoutId(sale.checkout.id as never)).toBeNull();
  });

  it('connects, refreshes and rotates without calling pey or keeping the keys, and settles at once', async () => {
    const merchant = await signUpMerchant(api);
    const created = await api.post('/v1/stores', { name: 'Papelería Demo' }, authorization(merchant.token));
    const store = created.body as { id: string; entryCode: string };
    await repos.catalog.save(productFor(storeId(store.id), store.entryCode));
    const path = `/v1/merchant/stores/${store.id}/payment-account`;
    const keys = {
      apiKey: 'sk_live_tercero_9999',
      webhookSecret: `whsec_${Buffer.from('tercero').toString('base64')}`,
    };
    const rotatedKeys = { apiKey: 'sk_live_tercero_rotada', webhookSecret: 'whsec_tercero_rotado_1' };

    const calls = await peyCallsDuring(async () => {
      const before = PaymentAccountDto.parse(record(await api.get(path, authorization(merchant.token))).body);
      expect(before).toMatchObject({ connected: false, livePaymentsAllowed: false });
      expect(before.webhookUrl).toContain(`/v1/webhooks/payments`);

      const connected = PaymentAccountDto.parse(
        record(
          await api.patch(
            path,
            { ...keys, apiKeyId: '01JKEYTERCERO', bankAccountId: '01JBANKTERCERO' },
            authorization(merchant.token),
          ),
        ).body,
      );
      expect(connected).toMatchObject({
        connected: true,
        codiStatus: 'ACTIVE',
        paymentMode: 'demo',
        livePaymentsAllowed: false,
        apiKeyId: null,
        bankAccountId: null,
        suspendedAt: null,
      });
      expect(connected.webhookUrl).toContain('/v1/webhooks/payments');

      const refreshed = await api.post(`${path}/refresh`, {}, authorization(merchant.token));
      expect(PaymentAccountDto.parse(record(refreshed).body)).toMatchObject({
        codiStatus: 'ACTIVE',
        paymentMode: 'demo',
      });

      const rotated = await api.post(`${path}/rotate`, rotatedKeys, authorization(merchant.token));
      expect(PaymentAccountDto.parse(record(rotated).body)).toMatchObject({
        codiStatus: 'ACTIVE',
        paymentMode: 'demo',
        // Nothing was stored, so nothing is retired: no overlap deadline to advertise.
        previousWebhookSecretExpiresAt: null,
      });

      // A malformed id is refused like on the real path.
      const invalid = await api.patch(
        path,
        { ...keys, apiKeyId: 'no válido' },
        authorization(merchant.token),
      );
      expect(invalid.status).toBe(400);
    });
    expect(calls).toEqual([]);

    // Nothing stored under the store's refs, nothing logged, nothing echoed.
    for (const ref of ['api-key', 'webhook-secret', 'webhook-secret.previous']) {
      const stored = await composed.secrets.get(`store/${store.id}/pey/${ref}`);
      expect(stored).toEqual({ ok: false, error: 'not-found' });
    }
    const logs = JSON.stringify(logger.entries);
    for (const secret of [...Object.values(keys), ...Object.values(rotatedKeys)]) {
      expect(logs).not.toContain(secret);
      expect(bodies.join('\n')).not.toContain(secret);
    }

    // Its simulated payments settle as instantly as the `demo` store's.
    const settledCalls = await peyCallsDuring(async () => {
      const sale = await buy(store.entryCode);
      const settled = await api.post(`/v1/dev/sessions/${sale.session.sessionId}/checkout/settle`, {
        outcome: 'paid',
      });
      expect(settled.body).toEqual({ status: 'applied' });
      expect(CheckoutDto.parse((await api.get(`${sale.base}/checkout`)).body).status).toBe('paid');
    });
    expect(settledCalls).toEqual([]);
  });

  it('drops credentials a store kept from before the policy when its merchant reconnects in demo mode', async () => {
    const merchant = await signUpMerchant(api);
    const created = await api.post('/v1/stores', { name: 'Ferretería Vieja' }, authorization(merchant.token));
    const id = (created.body as { id: string }).id;
    await composed.secrets.put(`store/${id}/pey/api-key`, 'sk_live_vieja_0001');
    await composed.secrets.put(`store/${id}/pey/webhook-secret`, 'whsec_vieja_0001');

    const res = await api.patch(
      `/v1/merchant/stores/${id}/payment-account`,
      { apiKey: 'sk_live_vieja_0002', webhookSecret: 'whsec_vieja_0002' },
      authorization(merchant.token),
    );
    expect(res.status).toBe(200);
    expect(await composed.secrets.get(`store/${id}/pey/api-key`)).toEqual({ ok: false, error: 'not-found' });
    expect(await composed.secrets.get(`store/${id}/pey/webhook-secret`)).toEqual({
      ok: false,
      error: 'not-found',
    });
  });
});
