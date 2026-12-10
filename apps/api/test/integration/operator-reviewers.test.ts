import {
  CheckoutDto,
  MerchantSessionDto,
  ReceiptQrDto,
  SessionDto,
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
} from '@al-tiro/domain';
import { BARCODES } from '@al-tiro/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { client, startTestServer, authorization, type TestServer } from './support.js';

/** The real-money store (#291) and the account configuration provisions for it. */
const KATIA = storeId('store-katia');
const REVIEWER_EMAIL = 'caja.katia@example.com';
const REVIEWER_PASSWORD = 'contrasena-de-la-caja';
/** The published demo account and its password (docs/OPERATIONS.md). */
const DEMO_REVIEWER_EMAIL = 'revisor@al-tiro.mx';
const DEMO_PASSWORD = 'al-tiro-demo';

const unwrap = <T>(result: { ok: true; value: T } | { ok: false; error: string }): T => {
  if (!result.ok) throw new Error(result.error);
  return result.value;
};

type HttpClient = ReturnType<typeof client>;

/** Signs an account in through the one login and returns its session. */
const signIn = async (api: HttpClient, email: string, password: string) => {
  const response = await api.post('/v1/merchant/sessions', { email, password });
  if (response.status !== 200) {
    throw new Error(`sign-in failed for ${email} (${response.status}): ${JSON.stringify(response.body)}`);
  }
  return MerchantSessionDto.parse(response.body);
};

/** A scannable product in the real store's catalog, so the visit can end in a receipt. */
const seedKatiaProduct = async (server: TestServer): Promise<string> => {
  const saved = await server.repositories.catalog.save(
    unwrap(
      createProduct({
        id: productId('p-katia-leche'),
        storeId: KATIA,
        name: 'Leche entera 1 L',
        barcode: unwrap(Barcode.parse(BARCODES.ean13)),
        pricing: { kind: 'unit', price: Money.of(2_650) },
      }),
    ),
  );
  if (!saved.ok) throw new Error(`could not seed the katia product (${saved.error})`);
  return BARCODES.ean13;
};

/** Shops and pays at the real store, and returns the rotating QR of the receipt it produced. */
const aKatiaReceiptQr = async (server: TestServer, api: HttpClient, barcode: string): Promise<string> => {
  const session = SessionDto.parse((await api.post('/v1/sessions', { storeCode: 'katia' })).body);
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
    // Every physical scan carries its own idempotency key (#298).
    { qrToken, scanId: crypto.randomUUID() },
    authorization(token),
  );
  expect(response.status).toBe(200);
  return VerificationDto.parse(response.body);
};

describe('operator reviewer accounts (#291)', () => {
  let server: TestServer;

  afterEach(async () => {
    await server.stop();
    server.close();
  });

  it('lets the configured reviewer verify a katia receipt, while the demo reviewer still cannot', async () => {
    // The public demo also seeds the four published accounts; the operator pair arrives from
    // configuration, which is what a deployment without shell access can set.
    server = await startTestServer({
      SEED_DEMO_SALES: 'true',
      // The real store's amounts are asserted below; the demo discount has its own suite (#330).
      DEMO_DISCOUNT: 'false',
      OPERATOR_REVIEWERS: `store-katia=${REVIEWER_EMAIL}`,
      OPERATOR_REVIEWER_PASSWORD: REVIEWER_PASSWORD,
    });
    const api = client(server.baseUrl);
    const barcode = await seedKatiaProduct(server);
    const qrToken = await aKatiaReceiptQr(server, api, barcode);

    const reviewer = await signIn(api, REVIEWER_EMAIL, REVIEWER_PASSWORD);
    expect(reviewer.merchant).toMatchObject({ role: 'reviewer', storeId: 'store-katia' });
    const verified = await verify(api, reviewer.token, qrToken);
    expect(verified.verdict).toBe('valid');
    expect(verified.receipt?.totalCentavos).toBe(2_650);
    expect(verified.check).not.toBeNull();

    // The published demo account is bound to `demo`: the same receipt is another store's.
    const demoReviewer = await signIn(api, DEMO_REVIEWER_EMAIL, DEMO_PASSWORD);
    expect(demoReviewer.merchant).toMatchObject({ role: 'reviewer', storeId: 'store-demo' });
    const refused = await verify(api, demoReviewer.token, qrToken);
    expect(refused.verdict).toBe('other-store');
    expect(refused.receipt).toBeNull();
  });

  it('signs in the configured reviewer even without the demo seed', async () => {
    server = await startTestServer({
      OPERATOR_REVIEWERS: `store-katia=${REVIEWER_EMAIL}`,
      OPERATOR_REVIEWER_PASSWORD: REVIEWER_PASSWORD,
    });
    const api = client(server.baseUrl);

    const reviewer = await signIn(api, REVIEWER_EMAIL, REVIEWER_PASSWORD);
    expect(reviewer.merchant).toMatchObject({ role: 'reviewer', storeId: 'store-katia' });

    // The reviewer reads the real store's staff surface.
    const staffSession = await api.get('/v1/staff/session', authorization(reviewer.token));
    expect(staffSession.status).toBe(200);
    expect(staffSession.body).toMatchObject({ store: { id: 'store-katia', name: 'Tienda de Katia' } });
  });
});
