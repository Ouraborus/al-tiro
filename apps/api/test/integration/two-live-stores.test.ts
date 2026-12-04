import { CheckoutDto, SessionDto } from '@al-tiro/contracts';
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
import { FakePeyServer } from '../support/fake-pey-server.js';
import { client, errorCode, listen } from './support.js';

/**
 * Two merchants, each with its own pey key, webhook secret and account (#98): sales go to the
 * merchant's own key, each webhook settles only its own store, and credentials never leave the
 * API process.
 */
const clock = new FixedClock('2026-12-02T12:00:00.000Z');
const pey = await FakePeyServer.start(() => clock.now());

const MERCHANTS = {
  a: {
    store: storeId('store-abarrotes'),
    code: 'abarrotes',
    apiKey: 'sk_live_abarrotes_0001',
    apiKeyId: '01JKEYABARROTES',
    webhookSecret: `whsec_${Buffer.from('abarrotes-secret').toString('base64')}`,
    bankAccountId: '01JBANKABARROTES',
  },
  b: {
    store: storeId('store-papeleria'),
    code: 'papeleria',
    apiKey: 'sk_live_papeleria_0002',
    apiKeyId: '01JKEYPAPELERIA',
    webhookSecret: `whsec_${Buffer.from('papeleria-secret').toString('base64')}`,
    bankAccountId: null,
  },
} as const;
pey.addKey(MERCHANTS.a);
pey.addKey(MERCHANTS.b);

const logger = new MemoryLogger();
const repos = inMemoryRepositories();
const composed = composeApp(
  loadConfig({
    ADAPTERS: 'production',
    // Every merchant store may go live: this suite is about the platform after the hackathon (#31).
    LIVE_PAYMENT_STORES: '*',
    RECEIPT_HMAC_SECRET: 'x'.repeat(40),
    STAFF_TOKENS: 'store-demo:demo-staff-token',
    PEY_API_KEY: 'sk_live_katia',
    PEY_WEBHOOK_SECRET: `whsec_${Buffer.from('katia').toString('base64')}`,
    SECRETS_MASTER_KEY: Buffer.alloc(32, 7).toString('base64'),
  }),
  { clock, ids: new SequentialIds('t'), logger, repositories: repos, peyBaseUrl: pey.url },
);
await composed.ready;

const unwrap = <T>(r: { ok: true; value: T } | { ok: false; error: string }): T => {
  if (!r.ok) throw new Error(r.error);
  return r.value;
};

for (const merchant of Object.values(MERCHANTS)) {
  const registered = unwrap(
    Store.register({
      id: merchant.store,
      name: `Tienda ${merchant.code}`,
      branch: null,
      entryCode: unwrap(EntryCode.parse(merchant.code)),
      paymentMode: 'live',
      now: clock.now(),
    }),
  );
  const account = unwrap(
    paymentAccount({
      provider: 'pey',
      apiKeyId: merchant.apiKeyId,
      bankAccountId: merchant.bankAccountId,
      secretRef: `store/${merchant.store}/pey`,
      connectedAt: clock.now(),
    }),
  );
  await repos.stores.save(registered.connectPaymentAccount(account));
  await composed.secrets.put(`store/${merchant.store}/pey/api-key`, merchant.apiKey);
  await composed.secrets.put(`store/${merchant.store}/pey/webhook-secret`, merchant.webhookSecret);
  // Same barcode in both stores, different product and price.
  await repos.catalog.save(
    unwrap(
      createProduct({
        id: productId(`p-${merchant.code}`),
        storeId: merchant.store,
        name: `Producto ${merchant.code}`,
        barcode: unwrap(Barcode.parse(BARCODES.ean13)),
        pricing: { kind: 'unit', price: Money.of(merchant === MERCHANTS.a ? 2_650 : 1_900) },
      }),
    ),
  );
}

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

const buy = async (storeId: StoreId, code: string) => {
  const session = SessionDto.parse(record(await api.post('/v1/sessions', { storeCode: code })).body);
  expect(session.store.id).toBe(storeId);
  const base = `/v1/sessions/${session.sessionId}`;
  record(await api.post(`${base}/cart/items`, { barcode: BARCODES.ean13 }));
  const before = pey.calls.length;
  const checkout = CheckoutDto.parse(
    record(await api.post(`${base}/checkout`, { channel: { kind: 'push', phone: '5512345678' } })).body,
  );
  const charge = pey.calls.slice(before).find((c) => c.path === '/codi/pn');
  const stored = await repos.checkouts.findById(checkout.id as never);
  return { base, checkout, charge, requestId: String(stored?.paymentRequest?.id) };
};

const deliver = (path: string, webhook: { headers: Record<string, string | undefined>; body: string }) =>
  fetch(`${server.baseUrl}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(webhook.headers as Record<string, string>) },
    body: webhook.body,
  });

describe('two live merchants with their own pey accounts', () => {
  it('charges each sale to its own key and account, and settles each through its own webhook', async () => {
    const a = await buy(MERCHANTS.a.store, MERCHANTS.a.code);
    const b = await buy(MERCHANTS.b.store, MERCHANTS.b.code);

    expect(a.checkout.totalCentavos).toBe(2_650);
    expect(b.checkout.totalCentavos).toBe(1_900);
    expect(a.charge?.auth).toBe(`Bearer ${MERCHANTS.a.apiKey}`);
    expect(a.charge?.body).toMatchObject({ bankAccountId: MERCHANTS.a.bankAccountId, amount: 26.5 });
    expect(b.charge?.auth).toBe(`Bearer ${MERCHANTS.b.apiKey}`);
    expect(b.charge?.body).not.toHaveProperty('bankAccountId');

    // Both merchants pasted the same URL in their own pey portal.
    expect((await deliver('/v1/webhooks/payments', pey.settle(a.requestId))).status).toBe(204);
    expect((await deliver('/v1/webhooks/payments', pey.settle(b.requestId))).status).toBe(204);

    for (const sale of [a, b]) {
      const status = CheckoutDto.parse(record(await api.get(`${sale.base}/checkout`)).body).status;
      expect(status).toBe('paid');
    }
    expect((await repos.receipts.findByCheckoutId(a.checkout.id as never))?.storeId).toBe(MERCHANTS.a.store);
    expect((await repos.receipts.findByCheckoutId(b.checkout.id as never))?.storeId).toBe(MERCHANTS.b.store);
  });

  it("rejects a delivery claiming store A's key but signed with store B's secret", async () => {
    const a = await buy(MERCHANTS.a.store, MERCHANTS.a.code);
    const genuine = pey.settle(a.requestId);
    const forged = pey.signedWebhook(genuine.body, MERCHANTS.b.webhookSecret);

    for (const path of ['/v1/webhooks/payments', `/v1/webhooks/payments/${MERCHANTS.b.store}`]) {
      const res = await deliver(path, forged);
      expect([res.status, errorCode(await res.json())]).toEqual([401, 'invalid-webhook']);
    }
    expect(CheckoutDto.parse((await api.get(`${a.base}/checkout`)).body).status).toBe('requested');
  });

  it('reconciliation polls each store with its own key and settles only its own sales', async () => {
    const a = await buy(MERCHANTS.a.store, MERCHANTS.a.code);
    const b = await buy(MERCHANTS.b.store, MERCHANTS.b.code);
    pey.settle(a.requestId); // paid at the bank, webhooks lost
    pey.settle(b.requestId);

    clock.advance(21_000);
    const before = pey.calls.length;
    await composed.reconcile.execute();
    const polls = pey.calls.slice(before).filter((c) => c.path === '/transaction/api-key');

    // Each key only lists its own transactions, so each store needs its own poll.
    expect(new Set(polls.map((c) => c.auth))).toEqual(
      new Set([`Bearer ${MERCHANTS.a.apiKey}`, `Bearer ${MERCHANTS.b.apiKey}`]),
    );
    for (const sale of [a, b]) {
      expect(CheckoutDto.parse(record(await api.get(`${sale.base}/checkout`)).body).status).toBe('paid');
    }
    expect((await repos.receipts.findByCheckoutId(b.checkout.id as never))?.storeId).toBe(MERCHANTS.b.store);
  });

  it('keeps credentials inside the API process: not in snapshots, logs or responses', async () => {
    const secrets = Object.values(MERCHANTS).flatMap((m) => [m.apiKey, m.webhookSecret]);
    const snapshots = JSON.stringify((await repos.stores.list()).map((s) => s.toSnapshot()));
    const logs = JSON.stringify(logger.entries);
    for (const secret of secrets) {
      expect(snapshots).not.toContain(secret);
      expect(logs).not.toContain(secret);
      expect(bodies.join('\n')).not.toContain(secret);
    }
  });
});
