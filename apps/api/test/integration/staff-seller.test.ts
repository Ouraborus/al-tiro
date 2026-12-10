import {
  CheckoutDto,
  ReceiptQrDto,
  SessionDto,
  StaffStoresDto,
  StoreProfileDto,
  VerificationDto,
} from '@al-tiro/contracts';
import {
  Barcode,
  Money,
  checkoutId,
  createProduct,
  merchantId,
  paymentAccount,
  paymentRequestId,
  productId,
  storeId,
  type StoreId,
} from '@al-tiro/domain';
import { BARCODES, FixedClock, ScriptedRandom, SequentialIds } from '@al-tiro/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MemoryLogger } from '../../src/adapters/logging/json-logger.js';
import { inMemoryRepositories } from '../../src/adapters/persistence/in-memory/in-memory-repositories.js';
import type { InMemoryAuditCheckRepository } from '../../src/adapters/persistence/in-memory/in-memory-audit-check-repository.js';
import { composeApp } from '../../src/main/composition-root.js';
import { loadConfig } from '../../src/main/config.js';
import { authorization, client, errorCode, listen, signUpMerchant, type TestServer } from './support.js';

const unwrap = <T>(result: { ok: true; value: T } | { ok: false; error: string }): T => {
  if (!result.ok) throw new Error(result.error);
  return result.value;
};

type HttpClient = ReturnType<typeof client>;

/**
 * The same fake-adapters app `startTestServer` boots, but with the audit draw scripted below the
 * spot-check rate so the exit check is required on every valid scan. `random` is the existing
 * composition seam for the risk-based policy (`RiskBasedAuditPolicy`), so the test never depends
 * on a real draw.
 */
const startServerWithForcedCheck = async (): Promise<TestServer> => {
  const clock = new FixedClock('2026-12-01T12:00:00.000Z');
  const logger = new MemoryLogger();
  const composed = composeApp(loadConfig({}), {
    clock,
    ids: new SequentialIds('t'),
    logger,
    repositories: inMemoryRepositories(),
    random: new ScriptedRandom([0.01]),
  });
  await composed.ready;
  return { ...composed, clock, logger, ...(await listen(composed.app)) };
};

/** Registers one store for the signed-in seller and returns its profile. */
const registerStore = async (api: HttpClient, token: string, name: string) => {
  const response = await api.post('/v1/stores', { name }, authorization(token));
  if (response.status !== 200) {
    throw new Error(`store registration failed (${response.status}): ${JSON.stringify(response.body)}`);
  }
  return StoreProfileDto.parse(response.body);
};

/** A scannable product in a store catalog, so a visit there can produce a receipt. */
const seedProduct = async (server: TestServer, id: StoreId): Promise<string> => {
  const saved = await server.repositories.catalog.save(
    unwrap(
      createProduct({
        id: productId(`p-${id}`),
        storeId: id,
        name: 'Leche entera 1 L',
        barcode: unwrap(Barcode.parse(BARCODES.ean13)),
        pricing: { kind: 'unit', price: Money.of(2_650) },
      }),
    ),
  );
  if (!saved.ok) throw new Error(`could not seed the product (${saved.error})`);
  return BARCODES.ean13;
};

/** Shops and pays in a store over the real API, and returns the rotating QR of its receipt. */
const aReceiptQr = async (
  server: TestServer,
  api: HttpClient,
  storeCode: string,
  barcode: string,
): Promise<string> => {
  const session = SessionDto.parse((await api.post('/v1/sessions', { storeCode })).body);
  const base = `/v1/sessions/${session.sessionId}`;
  expect((await api.post(`${base}/cart/items`, { barcode })).status).toBe(200);
  const checkout = CheckoutDto.parse(
    (await api.post(`${base}/checkout`, { channel: { kind: 'push', phone: '5512345678' } })).body,
  );
  const stored = await server.repositories.checkouts.findById(checkoutId(checkout.id));
  const requestId = stored?.paymentRequest?.id ?? paymentRequestId('missing');
  expect((await api.post(`/v1/dev/payments/${requestId}/settle`, { outcome: 'paid' })).status).toBe(200);
  return ReceiptQrDto.parse((await api.get(`${base}/receipt/qr`)).body).token;
};

const verify = async (api: HttpClient, token: string, qrToken: string, scanId: string) => {
  const response = await api.post('/v1/staff/receipts/verify', { qrToken, scanId }, authorization(token));
  expect(response.status).toBe(200);
  return VerificationDto.parse(response.body);
};

/** Suspends a registered store the way a failed payment account would be suspended (#337). */
const suspendStore = async (server: TestServer, id: string): Promise<void> => {
  const stored = await server.repositories.stores.findById(storeId(id));
  if (stored === null) throw new Error(`store ${id} was not persisted`);
  const account = paymentAccount({
    provider: 'pey',
    apiKeyId: null,
    secretRef: `store/${id}/pey`,
    connectedAt: server.clock.now(),
  });
  if (!account.ok) throw new Error(`could not build the payment account: ${account.error}`);
  await server.repositories.stores.save(
    stored.connectPaymentAccount(account.value).suspend('merchant', server.clock.now()),
  );
};

describe('sellers verify receipts at their own stores (#337)', () => {
  let server: TestServer;
  let api: HttpClient;

  beforeEach(async () => {
    server = await startServerWithForcedCheck();
    api = client(server.baseUrl);
  });

  afterEach(async () => {
    await server.stop();
    server.close();
  });

  it('lists every store the seller owns and verifies a receipt there with the exit check', async () => {
    const seller = await signUpMerchant(api);
    const norte = await registerStore(api, seller.token, 'Abarrotes Norte');
    const sur = await registerStore(api, seller.token, 'Abarrotes Sur');
    // Another seller's store is never part of this seller's staff identity.
    const otherSeller = await signUpMerchant(api);
    const foreign = await registerStore(api, otherSeller.token, 'Tienda Ajena');

    const session = await api.get('/v1/staff/session', authorization(seller.token));
    expect(session.status).toBe(200);
    expect(StaffStoresDto.parse(session.body)).toEqual({
      stores: [
        { id: norte.id, name: 'Abarrotes Norte' },
        { id: sur.id, name: 'Abarrotes Sur' },
      ],
    });
    expect(JSON.stringify(session.body)).not.toContain(foreign.id);

    // With several own stores, a store-scoped read must name one, exactly like a reviewer's.
    const missing = await api.get('/v1/staff/checks', authorization(seller.token));
    expect([missing.status, errorCode(missing.body)]).toEqual([400, 'store-required']);
    expect(
      (await api.get(`/v1/staff/checks?storeId=${encodeURIComponent(norte.id)}`, authorization(seller.token)))
        .status,
    ).toBe(200);

    const barcode = await seedProduct(server, storeId(norte.id));
    const qr = await aReceiptQr(server, api, norte.entryCode, barcode);
    const verification = await verify(api, seller.token, qr, 'scan-seller-1');
    expect(verification.verdict).toBe('valid');
    // The debug demo discount charges 1 centavo for the basket (#330); the subtotal keeps the
    // product's real price. The seller's check is about the receipt being valid and owned.
    expect(verification.receipt?.subtotalCentavos).toBe(2_650);
    expect(verification.receipt?.totalCentavos).toBe(1);
    // The exit check the reviewer gets is the seller's too: the forced draw makes it required.
    expect(verification.check).toEqual({ required: true, reason: 'spot-check' });
  });

  it('answers other-store for another seller’s receipt and 403 for its store reads', async () => {
    const seller = await signUpMerchant(api);
    const own = await registerStore(api, seller.token, 'Abarrotes Propios');
    const otherSeller = await signUpMerchant(api);
    const foreign = await registerStore(api, otherSeller.token, 'Abarrotes Ajenos');

    const foreignBarcode = await seedProduct(server, storeId(foreign.id));
    const foreignQr = await aReceiptQr(server, api, foreign.entryCode, foreignBarcode);
    const refused = await verify(api, seller.token, foreignQr, 'scan-seller-foreign');
    expect(refused).toEqual({ verdict: 'other-store', receipt: null, check: null });

    const foreignChecks = await api.get(
      `/v1/staff/checks?storeId=${encodeURIComponent(foreign.id)}`,
      authorization(seller.token),
    );
    expect([foreignChecks.status, errorCode(foreignChecks.body)]).toEqual([403, 'forbidden']);

    // The seller's own store still verifies: only the foreign one is refused.
    const ownBarcode = await seedProduct(server, storeId(own.id));
    const ownQr = await aReceiptQr(server, api, own.entryCode, ownBarcode);
    expect((await verify(api, seller.token, ownQr, 'scan-seller-own')).verdict).toBe('valid');
  });

  it('records the seller account as the verifier of the audit check', async () => {
    const seller = await signUpMerchant(api);
    const store = await registerStore(api, seller.token, 'Abarrotes Norte');
    const barcode = await seedProduct(server, storeId(store.id));
    const qr = await aReceiptQr(server, api, store.entryCode, barcode);

    const verification = await verify(api, seller.token, qr, 'scan-seller-audit');
    expect(verification.verdict).toBe('valid');
    const receiptId = verification.receipt?.receiptId;
    if (receiptId === undefined) throw new Error('verification returned no receipt');

    const recorded = await api.post(
      '/v1/staff/checks',
      { receiptId, outcome: 'matched' },
      authorization(seller.token),
    );
    expect(recorded.status).toBe(200);
    expect(recorded.body).toEqual({ checks: 1, mismatches: 0 });

    // `reviewer_account_id` records who verified, so a seller is stamped like a reviewer.
    const stored = (server.repositories.auditChecks as InMemoryAuditCheckRepository).all();
    expect(stored).toHaveLength(1);
    expect(stored[0]?.reviewerAccountId).toBe(merchantId(seller.merchantId));
    expect(stored[0]?.staffTokenId ?? null).toBeNull();
  });

  it('keeps a suspended store in the seller’s list so its paid receipt still verifies', async () => {
    const seller = await signUpMerchant(api);
    const store = await registerStore(api, seller.token, 'Abarrotes Norte');
    const barcode = await seedProduct(server, storeId(store.id));
    const qr = await aReceiptQr(server, api, store.entryCode, barcode);
    // The store stops charging after the shopper paid but before the exit check.
    await suspendStore(server, store.id);

    const session = await api.get('/v1/staff/session', authorization(seller.token));
    expect(session.status).toBe(200);
    expect(StaffStoresDto.parse(session.body).stores).toEqual([{ id: store.id, name: 'Abarrotes Norte' }]);

    const verification = await verify(api, seller.token, qr, 'scan-seller-suspended');
    expect(verification.verdict).toBe('valid');
    expect(verification.receipt?.receiptId).toBeTruthy();
  });

  it("records the quick check of a multi-store account under the receipt's own store (#339)", async () => {
    const seller = await signUpMerchant(api);
    const norte = await registerStore(api, seller.token, 'Abarrotes Norte');
    const sur = await registerStore(api, seller.token, 'Abarrotes Sur');
    const barcode = await seedProduct(server, storeId(sur.id));
    const qr = await aReceiptQr(server, api, sur.entryCode, barcode);

    const verification = await verify(api, seller.token, qr, 'scan-seller-multi-check');
    expect(verification.verdict).toBe('valid');
    const receiptId = verification.receipt?.receiptId;
    if (receiptId === undefined) throw new Error('verification returned no receipt');

    // The seller has two stores and sends no `?storeId=`: the receipt scopes its own check, so the
    // quick check the exit panel records must not fail with `store-required`.
    const recorded = await api.post(
      '/v1/staff/checks',
      { receiptId, outcome: 'matched' },
      authorization(seller.token),
    );
    expect(recorded.status).toBe(200);
    expect(recorded.body).toEqual({ checks: 1, mismatches: 0 });

    const stored = (server.repositories.auditChecks as InMemoryAuditCheckRepository).all();
    expect(stored.at(-1)?.storeId).toBe(storeId(sur.id));
    expect(stored.at(-1)?.reviewerAccountId).toBe(merchantId(seller.merchantId));
    // The other store is untouched.
    expect(stored.filter((check) => check.storeId === storeId(norte.id))).toHaveLength(0);
  });
});
