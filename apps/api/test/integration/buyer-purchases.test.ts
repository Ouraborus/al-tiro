import {
  BuyerPurchaseDetailDto,
  BuyerPurchasesDto,
  CheckoutDto,
  MerchantSessionDto,
  SessionDto,
} from '@al-tiro/contracts';
import { checkoutId, paymentRequestId, sessionId } from '@al-tiro/domain';
import { BARCODES } from '@al-tiro/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  authorization,
  client,
  errorCode,
  signUpMerchant,
  startTestServer,
  type TestServer,
} from './support.js';

const HOUR = 60 * 60 * 1_000;
const PHONE = '5512345678';
const PASSWORD = 'contrasena-segura';

/**
 * Buyer purchase history over HTTP (#342). A buyer signs in, buys in the demo store (simulated
 * bank), and reads the paid purchases back; the history carries no credential of the shopper and
 * is scoped to the account that paid.
 */
describe('buyer purchase history (GET /v1/buyer/purchases)', () => {
  let server: TestServer;
  let http: ReturnType<typeof client>;

  beforeEach(async () => {
    server = await startTestServer();
    http = client(server.baseUrl);
  });

  afterEach(async () => {
    await server.stop();
    server.close();
  });

  /**
   * Buys one unit of a product in the demo store with `token` (omitted for an anonymous visit) and
   * pays it through the simulated bank. Returns the paid checkout.
   */
  const buy = async (token?: string) => {
    const auth = token === undefined ? {} : authorization(token);
    const started = await http.post('/v1/sessions', { storeCode: 'demo' }, auth);
    expect(started.status).toBe(201);
    const session = SessionDto.parse(started.body);
    const base = `/v1/sessions/${session.sessionId}`;
    expect((await http.post(`${base}/cart/items`, { barcode: BARCODES.ean13 })).status).toBe(200);
    const created = await http.post(`${base}/checkout`, { channel: { kind: 'push', phone: PHONE } });
    expect(created.status).toBe(201);
    const checkout = CheckoutDto.parse(created.body);
    const stored = await server.repositories.checkouts.findById(checkoutId(checkout.id));
    const requestId = stored?.paymentRequest?.id ?? paymentRequestId('missing');
    expect((await http.post(`/v1/dev/payments/${requestId}/settle`, { outcome: 'paid' })).status).toBe(200);
    return { checkout, session };
  };

  it('lists only the buyer paid purchases, newest first, and reads the detail of one', async () => {
    const buyer = await signUpMerchant(http, { role: 'buyer' });
    const auth = authorization(buyer.token);

    const first = await buy(buyer.token);
    server.clock.advance(60_000);
    const second = await buy(buyer.token);

    const listed = await http.get('/v1/buyer/purchases', auth);
    expect(listed.status).toBe(200);
    const page = BuyerPurchasesDto.parse(listed.body);
    expect(page.purchases.map((purchase) => purchase.checkoutId)).toEqual([
      second.checkout.id,
      first.checkout.id,
    ]);
    expect(page.purchases[0]).toMatchObject({
      storeName: 'Súper Al Tiro Demo',
      // The history reports the amount the bank charged, not the shelf price (#329/#342): the debug
      // environment's demo discount charges the configured centavo amount, while the lines below
      // keep the real prices that were paid for.
      totalCentavos: second.checkout.totalCentavos,
      itemCount: 1,
      receiptStatus: 'valid',
    });
    expect(second.checkout).toMatchObject({ subtotalCentavos: 2_650, totalCentavos: 1 });
    expect(page.nextCursor).toBeNull();

    // The cursor is the previous page's last `paidAt`: an exclusive window into the older history.
    const older = await http.get(
      `/v1/buyer/purchases?before=${encodeURIComponent(page.purchases[0]?.paidAt ?? '')}`,
      auth,
    );
    expect(older.status).toBe(200);
    expect(BuyerPurchasesDto.parse(older.body).purchases.map((p) => p.checkoutId)).toEqual([
      first.checkout.id,
    ]);
    // A malformed cursor is a client error, not a silent restart from the top.
    const badCursor = await http.get('/v1/buyer/purchases?before=ayer', auth);
    expect([badCursor.status, errorCode(badCursor.body)]).toEqual([400, 'validation-failed']);

    const detail = await http.get(`/v1/buyer/purchases/${second.checkout.id}`, auth);
    expect(detail.status).toBe(200);
    const purchase = BuyerPurchaseDetailDto.parse(detail.body);
    expect(purchase.checkoutId).toBe(second.checkout.id);
    expect(purchase.lines).toEqual([
      expect.objectContaining({ kind: 'unit', name: 'Leche entera 1 L', quantity: 1, totalCentavos: 2_650 }),
    ]);
    // A malformed checkout id answers like an unknown purchase.
    const malformed = await http.get('/v1/buyer/purchases/not%20an%20id', auth);
    expect([malformed.status, errorCode(malformed.body)]).toEqual([404, 'not-found']);

    // A second buyer sees only their own (empty) history, and cannot read the first buyer's detail.
    const otherBuyer = await signUpMerchant(http, { role: 'buyer' });
    const otherList = await http.get('/v1/buyer/purchases', authorization(otherBuyer.token));
    expect(BuyerPurchasesDto.parse(otherList.body).purchases).toEqual([]);
    const foreign = await http.get(
      `/v1/buyer/purchases/${second.checkout.id}`,
      authorization(otherBuyer.token),
    );
    expect([foreign.status, errorCode(foreign.body)]).toEqual([404, 'not-found']);

    // Only a buyer: a seller is refused, and no session at all is unauthorized.
    const seller = await signUpMerchant(http, { role: 'seller' });
    const sellerList = await http.get('/v1/buyer/purchases', authorization(seller.token));
    expect([sellerList.status, errorCode(sellerList.body)]).toEqual([403, 'forbidden']);
    const anonymous = await http.get('/v1/buyer/purchases');
    expect([anonymous.status, errorCode(anonymous.body)]).toEqual([401, 'unauthorized']);
  });

  it('never lists a checkout created without a buyer account', async () => {
    const buyer = await signUpMerchant(http, { role: 'buyer' });
    const anonymousPurchase = await buy();

    const listed = await http.get('/v1/buyer/purchases', authorization(buyer.token));
    expect(listed.status).toBe(200);
    expect(BuyerPurchasesDto.parse(listed.body).purchases).toEqual([]);
    // The anonymous checkout exists, but it is nobody's purchase.
    expect(
      await server.repositories.checkouts.findById(checkoutId(anonymousPurchase.checkout.id)),
    ).not.toBeNull();
  });

  it('keeps the history after the shopping-session retention sweep (#105)', async () => {
    const buyer = await signUpMerchant(http, { role: 'buyer' });
    const purchase = await buy(buyer.token);

    // The visit TTL is 2 h and its row is kept 24 h: 27 h later the sweep deletes the session and
    // its cart, while the paid checkout and its receipt stay (the receipt window is one year).
    server.clock.advance(27 * HOUR);
    await server.maintenance.execute();
    expect(await server.repositories.sessions.findById(sessionId(purchase.session.sessionId))).toBeNull();
    expect(await server.repositories.checkouts.findById(checkoutId(purchase.checkout.id))).not.toBeNull();

    // The account session expired too: sign in again and the purchase is still there.
    const signedIn = await http.post('/v1/merchant/sessions', {
      email: buyer.email,
      password: PASSWORD,
    });
    expect(signedIn.status).toBe(200);
    const token = MerchantSessionDto.parse(signedIn.body).token;

    const listed = await http.get('/v1/buyer/purchases', authorization(token));
    expect(listed.status).toBe(200);
    expect(BuyerPurchasesDto.parse(listed.body).purchases.map((p) => p.checkoutId)).toEqual([
      purchase.checkout.id,
    ]);
  });
});
