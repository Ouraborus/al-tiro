import { CheckoutDto, PaymentAccountDto, SessionDto } from '@al-tiro/contracts';
import {
  Barcode,
  Money,
  WEBHOOK_SECRET_OVERLAP_MS,
  createProduct,
  productId,
  storeId as toStoreId,
} from '@al-tiro/domain';
import { BARCODES, FixedClock, SequentialIds } from '@al-tiro/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MemoryLogger } from '../../src/adapters/logging/json-logger.js';
import { inMemoryRepositories } from '../../src/adapters/persistence/in-memory/in-memory-repositories.js';
import { composeApp, type ComposedApp } from '../../src/main/composition-root.js';
import { loadConfig } from '../../src/main/config.js';
import { FakePeyServer } from '../support/fake-pey-server.js';
import { authorization, client, listen, signUpMerchant, type SignedUpMerchant } from './support.js';

/**
 * Issue #109 / ADR-0010 end to end, against a local stand-in for pey: a charge created *before* a
 * rotation settles from the webhook signed with the **retired** secret; after the overlap window
 * the retired secret is rejected and the scheduled cleanup deletes it; charging always uses the
 * **new** key. The store URL is the one every merchant configured in their pey portal.
 */
const clock = new FixedClock('2026-12-02T12:00:00.000Z');
const pey = await FakePeyServer.start(() => clock.now());

const KEYS = {
  old: {
    apiKey: 'sk_live_rotation_old_0001',
    apiKeyId: '01JKEYROTOLD',
    webhookSecret: `whsec_${Buffer.from('rotation-old-secret').toString('base64')}`,
  },
  new: {
    apiKey: 'sk_live_rotation_new_0002',
    apiKeyId: '01JKEYROTNEW',
    webhookSecret: `whsec_${Buffer.from('rotation-new-secret').toString('base64')}`,
  },
} as const;
pey.addKey(KEYS.old);
pey.addKey(KEYS.new);

const BANK_ACCOUNT_ID = '01JBANKROTATION';
const logger = new MemoryLogger();
const repos = inMemoryRepositories();

const composed: ComposedApp = composeApp(
  loadConfig({
    ADAPTERS: 'production',
    // Every merchant store may go live: this suite is about the platform after the hackathon (#31).
    LIVE_PAYMENT_STORES: '*',
    RECEIPT_HMAC_SECRET: 'x'.repeat(40),
    STAFF_TOKENS: 'store-demo:demo-staff-token',
    PEY_API_KEY: 'sk_live_rotation_old_0001',
    PEY_WEBHOOK_SECRET: KEYS.old.webhookSecret,
    SECRETS_MASTER_KEY: Buffer.alloc(32, 9).toString('base64'),
  }),
  { clock, ids: new SequentialIds('t'), logger, repositories: repos, peyBaseUrl: pey.url },
);

let server: Awaited<ReturnType<typeof listen>>;
let api: ReturnType<typeof client>;
let merchant: SignedUpMerchant;
let store: { id: string; entryCode: string };

const secretRef = (id: string) => `store/${id}/pey`;

beforeAll(async () => {
  await composed.ready;
  server = await listen(composed.app);
  api = client(server.baseUrl);
});

afterAll(async () => {
  await server.stop();
  await pey.close();
});

/** A shopper session with one product in the cart at the store under test. */
const shopperWithCart = async (): Promise<string> => {
  const session = SessionDto.parse((await api.post('/v1/sessions', { storeCode: store.entryCode })).body);
  const base = `/v1/sessions/${session.sessionId}`;
  const scanned = await api.post(`${base}/cart/items`, { barcode: BARCODES.ean13 });
  if (scanned.status >= 300) throw new Error(`scan failed: ${JSON.stringify(scanned.body)}`);
  return session.sessionId;
};

/** Creates a checkout and returns our checkout plus the provider charge it created. */
const buy = async (): Promise<{ checkoutId: string; requestId: string }> => {
  const sessionId = await shopperWithCart();
  const before = pey.calls.length;
  const checkout = CheckoutDto.parse(
    (await api.post(`/v1/sessions/${sessionId}/checkout`, { channel: { kind: 'push', phone: '5512345678' } }))
      .body,
  );
  const charge = pey.calls.slice(before).find((c) => c.path === '/codi/pn');
  if (!charge) throw new Error('pey never received the charge');
  const stored = await repos.checkouts.findById(checkout.id as never);
  const requestId = stored?.paymentRequest?.id;
  if (!requestId) throw new Error('checkout has no payment request');
  return { checkoutId: checkout.id, requestId: String(requestId) };
};

const deliver = async (webhook: { headers: Record<string, string | undefined>; body: string }) =>
  fetch(`${server.baseUrl}/v1/webhooks/payments/${encodeURIComponent(store.id)}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(webhook.headers as Record<string, string>) },
    body: webhook.body,
  });

describe('key and webhook-secret rotation (#109)', () => {
  it('connects the merchant store with the old key and goes live on the ACTIVE CoDi account', async () => {
    merchant = await signUpMerchant(api);
    const created = await api.post(
      '/v1/stores',
      { name: 'Abarrotes Rotación' },
      authorization(merchant.token),
    );
    if (created.status !== 200) throw new Error(`store creation failed: ${JSON.stringify(created.body)}`);
    store = created.body as { id: string; entryCode: string };

    const product = await createProduct({
      id: productId('p-rotation'),
      storeId: toStoreId(store.id),
      name: 'Leche entera 1 L',
      barcode: parseBarcode(BARCODES.ean13),
      pricing: { kind: 'unit', price: Money.of(2_650) },
    });
    if (!product.ok) throw new Error(product.error);
    await repos.catalog.save(product.value);

    // The merchant's CoDi account belongs to the key in force: the old one until the rotation.
    pey.setBankAccount({ apiKey: KEYS.old.apiKey, id: BANK_ACCOUNT_ID, codiStatus: 'ACTIVE' });

    const connected = await api.patch(
      `/v1/merchant/stores/${store.id}/payment-account`,
      {
        apiKey: KEYS.old.apiKey,
        webhookSecret: KEYS.old.webhookSecret,
        apiKeyId: KEYS.old.apiKeyId,
        bankAccountId: BANK_ACCOUNT_ID,
      },
      authorization(merchant.token),
    );
    if (connected.status !== 200) throw new Error(`connect failed: ${JSON.stringify(connected.body)}`);
    expect(PaymentAccountDto.parse(connected.body)).toMatchObject({
      connected: true,
      paymentMode: 'live',
      codiStatus: 'ACTIVE',
      webhookSecretRotatedAt: null,
      previousWebhookSecretExpiresAt: null,
    });
  });

  let inFlight: { checkoutId: string; requestId: string };
  let afterWindow: { checkoutId: string; requestId: string };
  let rotatedAt: Date;
  let callsAtRotation: number;

  it('creates charges with the old key before the rotation', async () => {
    inFlight = await buy();
    afterWindow = await buy();
    expect(pey.calls.filter((c) => c.path === '/codi/pn').at(-1)?.auth).toBe(`Bearer ${KEYS.old.apiKey}`);
  });

  it('rotates: the new key is current, the retired webhook secret is kept for the window', async () => {
    rotatedAt = clock.now();
    callsAtRotation = pey.calls.length;
    // At pey the merchant replaced the key: the CoDi account now belongs to the new key.
    pey.setBankAccount({ apiKey: KEYS.new.apiKey, id: BANK_ACCOUNT_ID, codiStatus: 'ACTIVE' });
    const rotated = await api.post(
      `/v1/merchant/stores/${store.id}/payment-account/rotate`,
      {
        apiKey: KEYS.new.apiKey,
        webhookSecret: KEYS.new.webhookSecret,
        apiKeyId: KEYS.new.apiKeyId,
      },
      authorization(merchant.token),
    );
    expect(rotated.status).toBe(200);
    expect(PaymentAccountDto.parse(rotated.body)).toMatchObject({
      connected: true,
      apiKeyId: KEYS.new.apiKeyId,
      bankAccountId: BANK_ACCOUNT_ID,
      codiStatus: 'ACTIVE',
      paymentMode: 'live',
      webhookSecretRotatedAt: rotatedAt.toISOString(),
      previousWebhookSecretExpiresAt: new Date(rotatedAt.getTime() + WEBHOOK_SECRET_OVERLAP_MS).toISOString(),
    });
    expect(await composed.secrets.get(`${secretRef(store.id)}/api-key`)).toEqual({
      ok: true,
      value: KEYS.new.apiKey,
    });
    expect(await composed.secrets.get(`${secretRef(store.id)}/webhook-secret`)).toEqual({
      ok: true,
      value: KEYS.new.webhookSecret,
    });
    expect(await composed.secrets.get(`${secretRef(store.id)}/webhook-secret.previous`)).toEqual({
      ok: true,
      value: KEYS.old.webhookSecret,
    });
  });

  it('charges new sales with the new key only', async () => {
    const after = await buy();
    expect(pey.calls.filter((c) => c.path === '/codi/pn').at(-1)?.auth).toBe(`Bearer ${KEYS.new.apiKey}`);
    // The post-rotation sale settles with the current secret immediately.
    const settled = await deliver(pey.settle(after.requestId));
    expect(settled.status).toBe(204);
  });

  it('settles the pre-rotation charge from a webhook signed with the retired secret', async () => {
    const webhook = pey.settle(inFlight.requestId);
    // pey signed it with the secret in force when the charge was created: the retired one.
    const settled = await deliver(webhook);
    expect(settled.status).toBe(204);

    const checkout = await repos.checkouts.findById(inFlight.checkoutId as never);
    expect(checkout?.status).toBe('paid');
    expect(await repos.receipts.findByCheckoutId(inFlight.checkoutId as never)).not.toBeNull();
    expect(
      logger.entries.some((e) => e.message === 'webhook verified with the previous webhook secret'),
    ).toBe(true);
    expect(logger.entries.some((e) => e.message === 'webhook from the previous payment key')).toBe(true);

    const logged = JSON.stringify(logger.entries);
    for (const secret of [KEYS.old.webhookSecret, KEYS.new.webhookSecret]) {
      expect(logged).not.toContain(secret);
    }
  });

  it('rejects the retired secret once the window closed, then the cleanup deletes it', async () => {
    clock.advance(WEBHOOK_SECRET_OVERLAP_MS);
    expect((await deliver(pey.settle(afterWindow.requestId))).status).toBe(401);
    // The sale was never settled by the retired secret.
    expect((await repos.checkouts.findById(afterWindow.checkoutId as never))?.status).toBe('requested');

    const maintenance = await composed.maintenance.execute();
    expect(maintenance.retiredSecretsDeleted).toBeGreaterThanOrEqual(1);
    expect(await composed.secrets.get(`${secretRef(store.id)}/webhook-secret.previous`)).toEqual({
      ok: false,
      error: 'not-found',
    });
    // The 12 h merchant session expired during the 24 h window: the same run purged the row.
    expect(maintenance.merchantSessionsDeleted).toBeGreaterThanOrEqual(1);
    // Idempotent: the next hourly run has nothing left to do for this store.
    expect((await composed.maintenance.execute()).retiredSecretsDeleted).toBe(0);

    // The 12 h merchant session expired during the 24 h window: sign in again to read the state.
    const signedIn = await api.post('/v1/merchant/sessions', {
      email: merchant.email,
      password: 'contrasena-segura',
    });
    if (signedIn.status !== 200) throw new Error(`sign-in failed: ${JSON.stringify(signedIn.body)}`);
    merchant = { ...merchant, token: (signedIn.body as { token: string }).token };

    const read = await api.get(
      `/v1/merchant/stores/${store.id}/payment-account`,
      authorization(merchant.token),
    );
    const account = PaymentAccountDto.parse(read.body);
    expect(account).toMatchObject({
      webhookSecretRotatedAt: rotatedAt.toISOString(),
      previousWebhookSecretExpiresAt: null,
      paymentMode: 'live',
    });
    // The retired key id still never routes a webhook; only the current key does.
    expect((await repos.stores.findByApiKeyId(KEYS.old.apiKeyId))?.id).not.toBe(store.id);
    expect((await repos.stores.findByApiKeyId(KEYS.new.apiKeyId))?.id).toBe(store.id);
  });

  it('never creates a charge with the retired key after the rotation', () => {
    // Every charge the provider received after the rotation carried the new key: the old one is
    // only a dead credential that still authenticates deliveries for the overlap window.
    const after = pey.calls.slice(callsAtRotation).filter((c) => c.path === '/codi/pn');
    expect(after.length).toBeGreaterThan(0);
    expect(new Set(after.map((c) => c.auth))).toEqual(new Set([`Bearer ${KEYS.new.apiKey}`]));
  });
});

function parseBarcode(raw: string) {
  const parsed = Barcode.parse(raw);
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.value;
}
