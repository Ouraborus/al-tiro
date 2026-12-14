import {
  AdminOverviewDto,
  CheckoutDto,
  ReceiptDto,
  ReceiptQrDto,
  SessionDto,
  StoreProfileDto,
  VerificationDto,
} from '@al-tiro/contracts';
import {
  Barcode,
  EntryCode,
  Money,
  Store,
  checkoutId,
  createProduct,
  paymentAccount,
  productId,
  storeId,
  type StoreId,
} from '@al-tiro/domain';
import { BARCODES, FixedClock, SequentialIds } from '@al-tiro/testing';
import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { ScryptPasswordHasher } from '../../src/adapters/crypto/scrypt-password-hasher.js';
import { MemoryLogger } from '../../src/adapters/logging/json-logger.js';
import { inMemoryRepositories } from '../../src/adapters/persistence/in-memory/in-memory-repositories.js';
import { ProvisionPlatformAdmin } from '../../src/application/use-cases/admin/provision-platform-admin.js';
import { composeApp } from '../../src/main/composition-root.js';
import { loadConfig } from '../../src/main/config.js';
import { FakePeyServer } from '../support/fake-pey-server.js';
import { authorization, client, errorCode, listen, signUpMerchant } from './support.js';

/**
 * The money path of the product rule (supersedes the #397 checkout choice): a live store always
 * charges real CoDi through its own pey account, and no request can turn that into a simulation;
 * only a store whose payments are simulated (here, a store registered at `/alta` that never
 * connected a pey account) runs the demo bank. The simulation is marked end to end and the
 * metrics/admin buckets never mix it with real money.
 *
 * The live store needs the production adapters and a FakePeyServer: the real money path is the
 * pey protocol, so the test speaks it instead of mocking the gateway.
 */
const clock = new FixedClock('2026-12-02T12:00:00.000Z');
const pey = await FakePeyServer.start(() => clock.now());

const LIVE_STORE = storeId('store-viva');
const LIVE_MERCHANT = {
  code: 'viva',
  apiKey: 'sk_live_viva_0001',
  apiKeyId: '01JKEYVIVA',
  bankAccountId: '01JBANKVIVA',
  webhookSecret: `whsec_${Buffer.from('viva-secret').toString('base64')}`,
} as const;
pey.addKey(LIVE_MERCHANT);

const logger = new MemoryLogger();
const repos = inMemoryRepositories();
const composed = composeApp(
  loadConfig({
    ADAPTERS: 'production',
    // The store may charge real money; the shopper cannot choose not to.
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

/** A scannable product in a store catalog, so a visit there can produce a checkout. */
const seedProduct = async (id: StoreId, lineId: string): Promise<void> => {
  const saved = await repos.catalog.save(
    unwrap(
      createProduct({
        id: productId(lineId),
        storeId: id,
        name: 'Leche entera 1 L',
        barcode: unwrap(Barcode.parse(BARCODES.ean13)),
        pricing: { kind: 'unit', price: Money.of(2_650) },
      }),
    ),
  );
  if (!saved.ok) throw new Error(`could not seed the product (${saved.error})`);
};

// A live store connected to its own pey account, seeded the way `/alta` persists it.
const registered = unwrap(
  Store.register({
    id: LIVE_STORE,
    name: 'Tienda Viva',
    branch: null,
    entryCode: unwrap(EntryCode.parse(LIVE_MERCHANT.code)),
    paymentMode: 'live',
    now: clock.now(),
  }),
);
const account = unwrap(
  paymentAccount({
    provider: 'pey',
    apiKeyId: LIVE_MERCHANT.apiKeyId,
    bankAccountId: LIVE_MERCHANT.bankAccountId,
    secretRef: `store/${LIVE_STORE}/pey`,
    connectedAt: clock.now(),
  }),
);
await repos.stores.save(registered.connectPaymentAccount(account));
await composed.secrets.put(`store/${LIVE_STORE}/pey/api-key`, LIVE_MERCHANT.apiKey);
await composed.secrets.put(`store/${LIVE_STORE}/pey/webhook-secret`, LIVE_MERCHANT.webhookSecret);
await seedProduct(LIVE_STORE, 'p-viva');

const server = await listen(composed.app);
const api = client(server.baseUrl);

afterAll(async () => {
  await server.stop();
  await pey.close();
});

/** Opens a visit of a store with one product in the cart. */
const visit = async (storeCode: string): Promise<string> => {
  const session = SessionDto.parse((await api.post('/v1/sessions', { storeCode })).body);
  await api.post(`/v1/sessions/${session.sessionId}/cart/items`, { barcode: BARCODES.ean13 });
  return session.sessionId;
};

const checkoutOf = async (sessionId: string): Promise<CheckoutDto> =>
  CheckoutDto.parse((await api.get(`/v1/sessions/${sessionId}/checkout`)).body);

/**
 * A store registered at `/alta` that never connected a pey account: the deployment serves it
 * with the simulated provider, so its payments are simulated (the demo-store behavior).
 */
const aSimulatedStore = async (): Promise<{ code: string; id: StoreId; token: string }> => {
  const seller = await signUpMerchant(api, { name: 'Abarrotes Simulados' });
  const created = await api.post(
    '/v1/stores',
    { name: `Simulada ${randomUUID().slice(0, 8)}` },
    authorization(seller.token),
  );
  expect(created.status).toBe(200);
  const store = StoreProfileDto.parse(created.body);
  expect(store.paymentMode).toBe('demo');
  await seedProduct(storeId(store.id), `p-${store.id}`);
  return { code: store.entryCode, id: storeId(store.id), token: seller.token };
};

describe('live stores always charge real CoDi; only simulated stores use the demo bank', () => {
  it('creates a real CoDi checkout for a live store and the demo bank refuses to settle it', async () => {
    const sessionId = await visit(LIVE_MERCHANT.code);
    const before = pey.calls.length;
    // The old client flag is now an unknown field: the contract strips it and the server decides.
    const response = await api.post(`/v1/sessions/${sessionId}/checkout`, {
      channel: { kind: 'qr' as const },
      simulated: true,
    });
    const checkout = CheckoutDto.parse(response.body);

    expect(response.status).toBe(201);
    expect(checkout.simulated).toBe(false);
    expect(checkout.status).toBe('requested');
    // The store's own pey account received the charge; the simulated provider never saw it.
    expect(pey.calls.slice(before).filter((call) => call.path === '/codi/qr')).toHaveLength(1);

    const settle = await api.post(`/v1/dev/sessions/${sessionId}/checkout/settle`, { outcome: 'paid' });
    expect(settle.status).toBe(409);
    expect(errorCode(settle.body)).toBe('checkout-in-progress');
    // The typed refusal, not the fake bank's "unknown request": the guard read the checkout flag.
    expect((settle.body as { error: { message: string } }).error.message).toContain(
      'Only a checkout created as simulated can be settled by the demo bank',
    );
    // Nothing settled: the checkout keeps waiting for the real provider.
    const waiting = await checkoutOf(sessionId);
    expect(waiting.status).toBe('requested');
    expect(waiting.receiptId).toBeNull();
    expect(await repos.receipts.findByCheckoutId(checkoutId(checkout.id))).toBeNull();
  });

  it('opens a simulated checkout for a simulated store, settles it through the demo bank and marks it for staff', async () => {
    const simulated = await aSimulatedStore();
    const sessionId = await visit(simulated.code);
    const before = pey.calls.length;
    const response = await api.post(`/v1/sessions/${sessionId}/checkout`, {
      channel: { kind: 'push' as const, phone: '5512345678' },
    });
    const checkout = CheckoutDto.parse(response.body);

    expect(response.status).toBe(201);
    expect(checkout.simulated).toBe(true);
    // A simulated checkout never calls a merchant provider: no money can move.
    expect(pey.calls.length).toBe(before);

    const settle = await api.post(`/v1/dev/sessions/${sessionId}/checkout/settle`, { outcome: 'paid' });
    expect(settle.status).toBe(200);
    expect((settle.body as { status: string }).status).toBe('applied');

    const paid = await checkoutOf(sessionId);
    expect(paid.simulated).toBe(true);
    expect(paid.status).toBe('paid');
    expect(paid.receiptId).not.toBeNull();

    const receipt = ReceiptDto.parse((await api.get(`/v1/sessions/${sessionId}/receipt`)).body);
    expect(receipt.simulated).toBe(true);
    expect(receipt.totalCentavos).toBe(2_650);

    // The staff pass carries the same mark: the exit proves a simulated purchase, not a charge.
    const qr = ReceiptQrDto.parse((await api.get(`/v1/sessions/${sessionId}/receipt/qr`)).body);
    const verify = await api.post(
      '/v1/staff/receipts/verify',
      { qrToken: qr.token, scanId: randomUUID() },
      authorization(simulated.token),
    );
    expect(verify.status).toBe(200);
    const verification = VerificationDto.parse(verify.body);
    expect(verification.verdict).toBe('valid');
    expect(verification.receipt?.simulated).toBe(true);
    expect(verification.receipt?.totalCentavos).toBe(2_650);
  });

  it('keeps real and simulated money apart in the store metrics and the admin overview', async () => {
    // Move the clock so this test's window contains only the receipts it creates: the earlier
    // tests leave a simulated receipt behind, and a window anchored at their clock would leak it in.
    clock.advance(60_000);
    const from = clock.now();
    const window = { from, to: new Date(from.getTime() + 60 * 60_000) };

    // One real sale of the live store, settled by its own signed pey webhook.
    const sessionId = await visit(LIVE_MERCHANT.code);
    const real = CheckoutDto.parse(
      (
        await api.post(`/v1/sessions/${sessionId}/checkout`, {
          channel: { kind: 'push' as const, phone: '5512345678' },
        })
      ).body,
    );
    expect(real.simulated).toBe(false);
    const stored = await repos.checkouts.findById(checkoutId(real.id));
    const webhook = pey.settle(String(stored?.paymentRequest?.id));
    const delivered = await fetch(`${server.baseUrl}/v1/webhooks/payments`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(webhook.headers as Record<string, string>) },
      body: webhook.body,
    });
    expect(delivered.status).toBe(204);

    // One simulated sale in a store whose payments are simulated, created here so the assertions
    // do not depend on another test.
    const simulated = await aSimulatedStore();
    const simulatedSession = await visit(simulated.code);
    const beforePey = pey.calls.length;
    const opened = CheckoutDto.parse(
      (
        await api.post(`/v1/sessions/${simulatedSession}/checkout`, {
          channel: { kind: 'push' as const, phone: '5512345678' },
        })
      ).body,
    );
    expect(opened.simulated).toBe(true);
    expect(pey.calls.length).toBe(beforePey);
    const settled = await api.post(`/v1/dev/sessions/${simulatedSession}/checkout/settle`, {
      outcome: 'paid',
    });
    expect(settled.status).toBe(200);

    const live = await repos.metrics.read(LIVE_STORE, window, 'America/Mexico_City');
    expect(live.salesCentavos).toBe(2_650);
    expect(live.transactions).toBe(1);
    expect(live.simulatedSalesCentavos).toBe(0);
    expect(live.simulatedTransactions).toBe(0);

    // A simulated receipt is never part of a live store's sales; its own store's dashboard keeps
    // its numbers (a demo store only makes simulated sales).
    const demoReal = await repos.metrics.read(simulated.id, window, 'America/Mexico_City');
    expect(demoReal.salesCentavos).toBe(0);
    expect(demoReal.transactions).toBe(0);
    expect(demoReal.simulatedSalesCentavos).toBe(2_650);
    expect(demoReal.simulatedTransactions).toBe(1);
    const demoIncluded = await repos.metrics.read(simulated.id, window, 'America/Mexico_City', {
      includeSimulated: true,
    });
    expect(demoIncluded.salesCentavos).toBe(2_650);
    expect(demoIncluded.transactions).toBe(1);

    // The admin overview exposes the same split over HTTP, over the same explicit window, never
    // mixing the buckets.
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
    const query = `?from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(window.to.toISOString())}`;
    const overview = AdminOverviewDto.parse(
      (await api.get(`/v1/admin/overview${query}`, { authorization: `Bearer ${token}` })).body,
    );
    expect(overview.from).toBe(from.toISOString());
    // Real money is exactly the live store's sale.
    expect(overview.totals.real.salesCentavos).toBe(2_650);
    expect(overview.totals.real.transactions).toBe(1);
    // The simulated store is demonstration data as a whole, never real money.
    expect(overview.totals.demonstration.salesCentavos).toBe(2_650);
    expect(overview.totals.demonstration.transactions).toBe(1);
    // With no live store able to simulate, the honest simulated bucket stays empty.
    expect(overview.totals.simulated.salesCentavos).toBe(0);
    expect(overview.totals.simulated.transactions).toBe(0);
  });
});
