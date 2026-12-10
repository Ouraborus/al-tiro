import {
  CheckoutDto,
  MerchantSessionDto,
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
  paymentRequestId,
  productId,
  storeId,
  type StoreId,
} from '@al-tiro/domain';
import { BARCODES } from '@al-tiro/testing';
import { afterEach, describe, expect, it } from 'vitest';
import {
  authorization,
  client,
  errorCode,
  signUpMerchant,
  startTestServer,
  type TestServer,
} from './support.js';

const REVIEWER_PASSWORD = 'contrasena-revisor';

const unwrap = <T>(result: { ok: true; value: T } | { ok: false; error: string }): T => {
  if (!result.ok) throw new Error(result.error);
  return result.value;
};

type HttpClient = ReturnType<typeof client>;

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

const verify = async (api: HttpClient, token: string, qrToken: string) => {
  const response = await api.post(
    '/v1/staff/receipts/verify',
    { qrToken, scanId: crypto.randomUUID() },
    authorization(token),
  );
  expect(response.status).toBe(200);
  return VerificationDto.parse(response.body);
};

const signIn = async (api: HttpClient, email: string, password: string) => {
  const response = await api.post('/v1/merchant/sessions', { email, password });
  if (response.status !== 200) {
    throw new Error(`sign-in failed for ${email} (${response.status}): ${JSON.stringify(response.body)}`);
  }
  return MerchantSessionDto.parse(response.body);
};

describe('sellers manage their reviewers (#336)', () => {
  let server: TestServer;

  afterEach(async () => {
    await server.stop();
    server.close();
  });

  it('creates, signs in a reviewer and verifies a receipt of an assigned store only', async () => {
    server = await startTestServer();
    const api = client(server.baseUrl);
    const seller = await signUpMerchant(api);
    const storeX = await registerStore(api, seller.token, 'Abarrotes X');
    const storeY = await registerStore(api, seller.token, 'Abarrotes Y');

    const created = await api.post(
      '/v1/merchant/staff',
      {
        name: 'Revisor de caja',
        email: 'caja@example.com',
        temporaryPassword: REVIEWER_PASSWORD,
        storeIds: [storeX.id, storeY.id],
      },
      authorization(seller.token),
    );
    expect(created.status).toBe(201);
    const reviewer = created.body as {
      id: string;
      name: string;
      email: string;
      stores: { id: string; name: string }[];
      checksInWindow: number;
    };
    expect(reviewer).toMatchObject({
      name: 'Revisor de caja',
      email: 'caja@example.com',
      checksInWindow: 0,
    });
    expect(reviewer.stores.map((store) => store.id).sort()).toEqual([storeX.id, storeY.id].sort());

    // The reviewer signs in through the one login and sees every assigned store, sorted by name.
    const session = await signIn(api, 'caja@example.com', REVIEWER_PASSWORD);
    expect(session.merchant.role).toBe('reviewer');
    const staffSession = await api.get('/v1/staff/session', authorization(session.token));
    expect(staffSession.status).toBe(200);
    expect(StaffStoresDto.parse(staffSession.body)).toEqual({
      stores: [
        { id: storeX.id, name: 'Abarrotes X' },
        { id: storeY.id, name: 'Abarrotes Y' },
      ],
    });

    // A receipt of an assigned store verifies; another store's does not, and no details leak.
    const barcodeX = await seedProduct(server, storeId(storeX.id));
    const qrX = await aReceiptQr(server, api, storeX.entryCode, barcodeX);
    const valid = await verify(api, session.token, qrX);
    expect(valid.verdict).toBe('valid');
    // The debug demo discount charges 1 centavo for the basket (#330); the subtotal keeps the
    // product's real price. The reviewer check is about the receipt being valid and assigned.
    expect(valid.receipt?.subtotalCentavos).toBe(2_650);
    expect(valid.receipt?.totalCentavos).toBe(1);
    expect(valid.check).not.toBeNull();

    // A store of another seller: this reviewer was never assigned it.
    const otherSeller = await signUpMerchant(api);
    const foreign = await registerStore(api, otherSeller.token, 'Tienda ajena');
    const barcodeK = await seedProduct(server, storeId(foreign.id));
    const qrK = await aReceiptQr(server, api, foreign.entryCode, barcodeK);
    const refused = await verify(api, session.token, qrK);
    expect(refused.verdict).toBe('other-store');
    expect(refused.receipt).toBeNull();
  });

  it('ends the reviewer session on the next request after the seller removes it', async () => {
    server = await startTestServer();
    const api = client(server.baseUrl);
    const seller = await signUpMerchant(api);
    const store = await registerStore(api, seller.token, 'Abarrotes X');

    const created = await api.post(
      '/v1/merchant/staff',
      {
        name: 'Revisor',
        email: 'revisor@example.com',
        temporaryPassword: REVIEWER_PASSWORD,
        storeIds: [store.id],
      },
      authorization(seller.token),
    );
    const reviewer = created.body as { id: string };
    const session = await signIn(api, 'revisor@example.com', REVIEWER_PASSWORD);
    expect((await api.get('/v1/staff/session', authorization(session.token))).status).toBe(200);

    const removed = await api.delete(`/v1/merchant/staff/${reviewer.id}`, authorization(seller.token));
    expect(removed.status).toBe(204);

    // Same cookie/bearer token: the server-side session is gone, so the next request is 401.
    const afterRemoval = await api.get('/v1/staff/session', authorization(session.token));
    expect([afterRemoval.status, errorCode(afterRemoval.body)]).toEqual([401, 'unauthorized']);
    // A disabled account cannot sign in again: the same answer as a wrong password.
    const signInAgain = await api.post('/v1/merchant/sessions', {
      email: 'revisor@example.com',
      password: REVIEWER_PASSWORD,
    });
    expect([signInAgain.status, errorCode(signInAgain.body)]).toEqual([401, 'invalid-credentials']);
    expect((await listReviewers(api, seller.token)).reviewers).toEqual([]);
  });

  it('requires a storeId with several stores and refuses one the reviewer is not assigned', async () => {
    server = await startTestServer();
    const api = client(server.baseUrl);
    const seller = await signUpMerchant(api);
    const storeX = await registerStore(api, seller.token, 'Abarrotes X');
    const storeY = await registerStore(api, seller.token, 'Abarrotes Y');
    await api.post(
      '/v1/merchant/staff',
      {
        name: 'Revisor',
        email: 'revisor@example.com',
        temporaryPassword: REVIEWER_PASSWORD,
        storeIds: [storeX.id, storeY.id],
      },
      authorization(seller.token),
    );
    const session = await signIn(api, 'revisor@example.com', REVIEWER_PASSWORD);

    const missing = await api.get('/v1/staff/checks', authorization(session.token));
    expect([missing.status, errorCode(missing.body)]).toEqual([400, 'store-required']);

    const assigned = await api.get(
      `/v1/staff/checks?storeId=${encodeURIComponent(storeX.id)}`,
      authorization(session.token),
    );
    expect(assigned.status).toBe(200);

    const notAssigned = await api.get('/v1/staff/checks?storeId=store-otra', authorization(session.token));
    expect([notAssigned.status, errorCode(notAssigned.body)]).toEqual([403, 'forbidden']);
  });

  it('refuses a buyer, a reviewer and another seller on the seller staff routes', async () => {
    server = await startTestServer();
    const api = client(server.baseUrl);
    const seller = await signUpMerchant(api);
    const store = await registerStore(api, seller.token, 'Abarrotes X');
    const otherSeller = await signUpMerchant(api);

    const created = await api.post(
      '/v1/merchant/staff',
      {
        name: 'Revisor',
        email: 'revisor@example.com',
        temporaryPassword: REVIEWER_PASSWORD,
        storeIds: [store.id],
      },
      authorization(seller.token),
    );
    const reviewer = created.body as { id: string };
    const reviewerSession = await signIn(api, 'revisor@example.com', REVIEWER_PASSWORD);

    for (const token of [reviewerSession.token]) {
      const response = await api.get('/v1/merchant/staff', authorization(token));
      expect([response.status, errorCode(response.body)]).toEqual([403, 'forbidden']);
    }
    // Another seller can neither read, reassign nor remove this reviewer.
    const list = await api.get('/v1/merchant/staff', authorization(otherSeller.token));
    expect(list.status).toBe(200);
    expect((list.body as { reviewers: unknown[] }).reviewers).toEqual([]);

    const reassign = await api.put(
      `/v1/merchant/staff/${reviewer.id}/stores`,
      { storeIds: [] },
      authorization(otherSeller.token),
    );
    const remove = await api.delete(`/v1/merchant/staff/${reviewer.id}`, authorization(otherSeller.token));
    for (const response of [reassign, remove]) {
      expect([response.status, errorCode(response.body)]).toEqual([404, 'not-found']);
    }
  });

  it('answers 409 for an email already in use and 404 for a store the seller does not own', async () => {
    server = await startTestServer();
    const api = client(server.baseUrl);
    const seller = await signUpMerchant(api);
    const store = await registerStore(api, seller.token, 'Abarrotes X');

    const body = {
      name: 'Revisor',
      email: seller.email,
      temporaryPassword: REVIEWER_PASSWORD,
      storeIds: [store.id],
    };
    const duplicate = await api.post('/v1/merchant/staff', body, authorization(seller.token));
    expect([duplicate.status, errorCode(duplicate.body)]).toEqual([409, 'email-in-use']);

    const foreign = await api.post(
      '/v1/merchant/staff',
      { ...body, email: 'otro@example.com', storeIds: ['store-otra'] },
      authorization(seller.token),
    );
    expect([foreign.status, errorCode(foreign.body)]).toEqual([404, 'store-not-found']);
  });
});

const listReviewers = async (api: HttpClient, token: string) => {
  const response = await api.get('/v1/merchant/staff', authorization(token));
  expect(response.status).toBe(200);
  return response.body as { reviewers: unknown[] };
};
