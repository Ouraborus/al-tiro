import { AdminOverviewDto, CheckoutDto, ReceiptDto, SessionDto } from '@al-tiro/contracts';
import {
  Barcode,
  EntryCode,
  Money,
  Store,
  createProduct,
  paymentAccount,
  productId,
  storeId,
} from '@al-tiro/domain';
import { BARCODES, FixedClock, SequentialIds } from '@al-tiro/testing';
import { afterAll, describe, expect, it } from 'vitest';
import { MemoryLogger } from '../../src/adapters/logging/json-logger.js';
import { inMemoryRepositories } from '../../src/adapters/persistence/in-memory/in-memory-repositories.js';
import { ProvisionPlatformAdmin } from '../../src/application/use-cases/admin/provision-platform-admin.js';
import { ScryptPasswordHasher } from '../../src/adapters/crypto/scrypt-password-hasher.js';
import { composeApp } from '../../src/main/composition-root.js';
import { loadConfig } from '../../src/main/config.js';
import { FakePeyServer } from '../support/fake-pey-server.js';
import { client, errorCode, listen } from './support.js';

/**
 * #397: the money path of the two checkout modes of a **live** store. With the production
 * adapters and the store inside `LIVE_PAYMENT_STORES`, a shopper can ask for a simulated
 * payment: it is marked end to end, settles through the demo-bank dev route, never reaches the
 * merchant's pey account, and never counts as a real sale. A real checkout can never be settled
 * by that route.
 */
const clock = new FixedClock('2026-12-02T12:00:00.000Z');
const pey = await FakePeyServer.start(() => clock.now());

const STORE = storeId('store-simulada');
const MERCHANT = {
  code: 'simulada',
  apiKey: 'sk_live_simulada_0001',
  apiKeyId: '01JKEYSIMULADA',
  bankAccountId: '01JBANKSIMULADA',
  webhookSecret: `whsec_${Buffer.from('simulada-secret').toString('base64')}`,
} as const;
pey.addKey(MERCHANT);

const logger = new MemoryLogger();
const repos = inMemoryRepositories();
const composed = composeApp(
  loadConfig({
    ADAPTERS: 'production',
    // The store may charge real money; the shopper still chooses whether this checkout does.
    LIVE_PAYMENT_STORES: '*',
    RECEIPT_HMAC_SECRET: 'x'.repeat(40),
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

// A live store connected to its own pey account, seeded the way `/alta` persists it.
const registered = unwrap(
  Store.register({
    id: STORE,
    name: 'Tienda Simulada',
    branch: null,
    entryCode: unwrap(EntryCode.parse(MERCHANT.code)),
    paymentMode: 'live',
    now: clock.now(),
  }),
);
const account = unwrap(
  paymentAccount({
    provider: 'pey',
    apiKeyId: MERCHANT.apiKeyId,
    bankAccountId: MERCHANT.bankAccountId,
    secretRef: `store/${STORE}/pey`,
    connectedAt: clock.now(),
  }),
);
await repos.stores.save(registered.connectPaymentAccount(account));
await composed.secrets.put(`store/${STORE}/pey/api-key`, MERCHANT.apiKey);
await composed.secrets.put(`store/${STORE}/pey/webhook-secret`, MERCHANT.webhookSecret);
await repos.catalog.save(
  unwrap(
    createProduct({
      id: productId('p-simulada'),
      storeId: STORE,
      name: 'Producto simulado',
      barcode: unwrap(Barcode.parse(BARCODES.ean13)),
      pricing: { kind: 'unit', price: Money.of(2_650) },
    }),
  ),
);

const server = await listen(composed.app);
const api = client(server.baseUrl);

afterAll(async () => {
  await server.stop();
  await pey.close();
});

/** Opens a visit of the live store with one product in the cart. */
const visit = async (): Promise<string> => {
  const session = SessionDto.parse((await api.post('/v1/sessions', { storeCode: MERCHANT.code })).body);
  await api.post(`/v1/sessions/${session.sessionId}/cart/items`, { barcode: BARCODES.ean13 });
  return session.sessionId;
};

const openCheckout = async (sessionId: string, simulated: boolean) => {
  const before = pey.calls.length;
  const response = await api.post(`/v1/sessions/${sessionId}/checkout`, {
    channel: { kind: 'qr' as const },
    simulated,
  });
  return {
    response,
    calls: pey.calls.slice(before),
    checkout: CheckoutDto.parse(response.body),
  };
};

describe('a live store with both checkout modes (#397)', () => {
  it('creates the simulated checkout without a pey request, settles it through the demo bank and marks the receipt', async () => {
    const sessionId = await visit();
    const opened = await openCheckout(sessionId, true);

    expect(opened.response.status).toBe(201);
    expect(opened.checkout.simulated).toBe(true);
    expect(opened.checkout.status).toBe('requested');
    // A simulated checkout never calls the merchant's provider: no money can move.
    expect(opened.calls.filter((call) => call.path === '/codi/qr')).toHaveLength(0);

    const settle = await api.post(`/v1/dev/sessions/${sessionId}/checkout/settle`, { outcome: 'paid' });
    expect(settle.status).toBe(200);
    expect((settle.body as { status: string }).status).toBe('applied');

    const checkout = CheckoutDto.parse((await api.get(`/v1/sessions/${sessionId}/checkout`)).body);
    expect(checkout.simulated).toBe(true);
    expect(checkout.status).toBe('paid');
    expect(checkout.receiptId).not.toBeNull();

    const receipt = ReceiptDto.parse((await api.get(`/v1/sessions/${sessionId}/receipt`)).body);
    expect(receipt.simulated).toBe(true);
    expect(receipt.totalCentavos).toBe(2_650);
  });

  it('refuses to settle a real checkout with the demo bank, exactly as the route did before (#397)', async () => {
    const sessionId = await visit();
    const opened = await openCheckout(sessionId, false);
    expect(opened.checkout.simulated).toBe(false);
    // The real checkout went to the store's own pey account.
    expect(opened.calls.filter((call) => call.path === '/codi/qr')).toHaveLength(1);

    const settle = await api.post(`/v1/dev/sessions/${sessionId}/checkout/settle`, { outcome: 'paid' });
    expect(settle.status).toBe(409);
    expect(errorCode(settle.body)).toBe('checkout-in-progress');
    // The typed refusal, not the fake bank's "unknown request": the guard read the checkout flag.
    expect((settle.body as { error: { message: string } }).error.message).toContain(
      'Only a checkout created as simulated can be settled by the demo bank',
    );
    // Nothing settled: the checkout keeps waiting for the real provider.
    const checkout = CheckoutDto.parse((await api.get(`/v1/sessions/${sessionId}/checkout`)).body);
    expect(checkout.status).toBe('requested');
    expect(checkout.receiptId).toBeNull();
    expect(await repos.receipts.findByCheckoutId(checkout.id as never)).toBeNull();
  });

  it('counts the real sale only, keeping the simulated payment in its own bucket', async () => {
    // One real sale, settled by its own signed pey webhook.
    const sessionId = await visit();
    const real = await openCheckout(sessionId, false);
    await repos.checkouts.findById(real.checkout.id as never);
    const stored = await repos.checkouts.findById(real.checkout.id as never);
    const requestId = String(stored?.paymentRequest?.id);
    const webhook = pey.settle(requestId);
    const delivered = await fetch(`${server.baseUrl}/v1/webhooks/payments`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(webhook.headers as Record<string, string>) },
      body: webhook.body,
    });
    expect(delivered.status).toBe(204);

    // One simulated sale, settled by the demo bank.
    const simulatedSession = await visit();
    await openCheckout(simulatedSession, true);
    await api.post(`/v1/dev/sessions/${simulatedSession}/checkout/settle`, { outcome: 'paid' });

    // The merchant metrics read excludes the simulated receipt (#397).
    const window = {
      from: new Date('2026-12-02T06:00:00.000Z'),
      to: new Date('2026-12-03T06:00:00.000Z'),
    };
    const sample = await repos.metrics.read(STORE, window, 'America/Mexico_City');
    expect(sample.salesCentavos).toBe(2_650);
    expect(sample.transactions).toBe(1);
    // The suite shares one server: the first test's simulated sale is still in the bucket.
    expect(sample.simulatedSalesCentavos).toBe(5_300);
    expect(sample.simulatedTransactions).toBe(2);

    // The overview's default window ends at "now"; move it past the sale just settled, or the
    // half-open window would exclude it.
    clock.advance(60_000);
    // The admin overview exposes the same split over HTTP, never mixing the buckets.
    await new ProvisionPlatformAdmin({
      merchants: repos.merchants,
      sessions: repos.merchantSessions,
      passwords: new ScryptPasswordHasher(),
      ids: new SequentialIds('admin'),
      clock,
      logger,
    }).execute({ email: 'admin@al-tiro.mx', password: 'al-tiro-demo' });
    const signIn = await api.post('/v1/merchant/sessions', {
      email: 'admin@al-tiro.mx',
      password: 'al-tiro-demo',
    });
    expect(signIn.status).toBe(200);
    const token = (signIn.body as { token: string }).token;
    const overview = AdminOverviewDto.parse(
      (
        await api.get('/v1/admin/overview', {
          authorization: `Bearer ${token}`,
        })
      ).body,
    );
    expect(overview.totals.real.salesCentavos).toBe(2_650);
    expect(overview.totals.real.transactions).toBe(1);
    expect(overview.totals.demonstration.salesCentavos).toBe(0);
    // Both simulated sales appear together, in their own bucket, never in the real one.
    expect(overview.totals.simulated.salesCentavos).toBe(5_300);
    expect(overview.totals.simulated.transactions).toBe(2);
  });
});
