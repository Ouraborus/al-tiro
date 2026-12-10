import { CartDto, CheckoutDto, ReceiptDto, SessionDto, StaffReceiptDto } from '@al-tiro/contracts';
import { Barcode, Money, checkoutId, createProduct, productId, type PaymentRequestId } from '@al-tiro/domain';
import { BARCODES, DEMO_STORE } from '@al-tiro/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { client, startTestServer, type TestServer } from './support.js';
import { reviewerHeaders, signUpReviewer } from './reviewer.js';

/**
 * The demo discount (#330, ADR-0024): in a debug deployment every basket is charged
 * `DEMO_DISCOUNT_CHARGE` instead of its total, the real subtotal and the discount travel to the
 * PWA, and the CoDi request (not just the screen) asks the bank for the discounted amount.
 */

const unwrap = <T>(result: { ok: true; value: T } | { ok: false; error: string }): T => {
  if (!result.ok) throw new Error(result.error);
  return result.value;
};

/** Enters the simulated demo store and returns its session base path. */
const enter = async (api: ReturnType<typeof client>): Promise<string> => {
  const res = await api.post('/v1/sessions', { storeCode: 'demo' });
  expect(res.status).toBe(201);
  return `/v1/sessions/${SessionDto.parse(res.body).sessionId}`;
};

const scan = async (api: ReturnType<typeof client>, base: string, barcode: string): Promise<CartDto> => {
  const res = await api.post(`${base}/cart/items`, { barcode });
  expect(res.status).toBe(200);
  return CartDto.parse(res.body);
};

/** The amount the simulated bank received for a checkout's CoDi request. */
const chargedCentavos = async (server: TestServer, dto: CheckoutDto): Promise<number> => {
  const stored = await server.repositories.checkouts.findById(checkoutId(dto.id));
  const request = stored?.paymentRequest;
  if (!stored || !request) throw new Error('the checkout was not requested');
  const status = await server.fakeGateway.getStatus({
    paymentRequestId: request.id,
    checkoutId: stored.id,
    amount: stored.amount,
    channel: 'push',
  });
  if (!status.ok) throw new Error(`the simulated bank does not know the request: ${status.error}`);
  return status.value.amount.centavos;
};

const checkoutWithPush = async (
  api: ReturnType<typeof client>,
  base: string,
  server: TestServer,
): Promise<{ readonly dto: CheckoutDto; readonly requestId: PaymentRequestId }> => {
  const res = await api.post(`${base}/checkout`, { channel: { kind: 'push', phone: '5512345678' } });
  expect(res.status).toBe(201);
  const dto = CheckoutDto.parse(res.body);
  const stored = await server.repositories.checkouts.findById(checkoutId(dto.id));
  const requestId = stored?.paymentRequest?.id;
  if (!requestId) throw new Error('the checkout was not requested');
  return { dto, requestId };
};

describe('demo discount in the debug environment (#330)', () => {
  let server: TestServer;

  afterEach(async () => {
    await server.stop();
    server.close();
  });

  it('charges the discount while exposing the real prices on cart, checkout, receipt and staff receipt', async () => {
    // No DEMO_DISCOUNT: this is the debug default the public demo runs with.
    server = await startTestServer();
    const api = client(server.baseUrl);
    const base = await enter(api);
    await scan(api, base, BARCODES.ean13);
    const cart = await scan(api, base, BARCODES.ean8);

    // The real prices keep travelling unchanged; the payable amount is the discount setting.
    expect(cart).toMatchObject({
      totalCentavos: 6_850,
      discounts: [{ code: 'demo', amountCentavos: 6_849 }],
      payableCentavos: 1,
    });

    const { dto, requestId } = await checkoutWithPush(api, base, server);
    expect(dto).toMatchObject({ totalCentavos: 1, subtotalCentavos: 6_850 });
    expect(dto.discounts).toEqual([{ code: 'demo', amountCentavos: 6_849 }]);

    // The bank is asked for the discounted amount, not just the screen: the fake gateway saw it.
    expect(await chargedCentavos(server, dto)).toBe(1);
    expect(server.logger.entries).toContainEqual(
      expect.objectContaining({
        level: 'info',
        message: 'demo discount applied',
        context: expect.objectContaining({
          storeId: DEMO_STORE,
          checkoutId: dto.id,
          subtotalCentavos: 6_850,
          chargedCentavos: 1,
        }),
      }),
    );

    expect((await api.post(`/v1/dev/payments/${requestId}/settle`, { outcome: 'paid' })).body).toEqual({
      status: 'applied',
    });

    const receipt = ReceiptDto.parse((await api.get(`${base}/receipt`)).body);
    expect(receipt).toMatchObject({ totalCentavos: 1, subtotalCentavos: 6_850 });
    expect(receipt.discounts).toEqual([{ code: 'demo', amountCentavos: 6_849 }]);

    // The staff screen must see why the pass is MXN 0.01 for MXN 68.50 of goods.
    const reviewer = await signUpReviewer(server);
    const staffReceipt = StaffReceiptDto.parse(
      (await api.get(`/v1/staff/receipts/${receipt.id}`, reviewerHeaders(reviewer))).body,
    );
    expect(staffReceipt).toMatchObject({ totalCentavos: 1, subtotalCentavos: 6_850 });
    expect(staffReceipt.discounts).toEqual([{ code: 'demo', amountCentavos: 6_849 }]);
  });

  it('charges the real total and sends no discounts with DEMO_DISCOUNT=false', async () => {
    server = await startTestServer({ DEMO_DISCOUNT: 'false' });
    const api = client(server.baseUrl);
    const base = await enter(api);
    await scan(api, base, BARCODES.ean13);
    const cart = await scan(api, base, BARCODES.ean8);
    expect(cart).toMatchObject({ totalCentavos: 6_850, discounts: [], payableCentavos: 6_850 });

    const { dto } = await checkoutWithPush(api, base, server);
    expect(dto).toMatchObject({ totalCentavos: 6_850, subtotalCentavos: 6_850, discounts: [] });
    expect(await chargedCentavos(server, dto)).toBe(6_850);
  });

  it('never raises the price when the basket is worth less than the setting', async () => {
    server = await startTestServer({ DEMO_DISCOUNT_CHARGE: '1.00' });
    // The seeded catalog has nothing under MXN 1.00; this product exists only in this test.
    await server.repositories.catalog.save(
      unwrap(
        createProduct({
          id: productId('p-chicle'),
          storeId: DEMO_STORE,
          name: 'Chicle',
          barcode: unwrap(Barcode.parse(BARCODES.upcA)),
          pricing: { kind: 'unit', price: Money.of(50) },
        }),
      ),
    );
    const api = client(server.baseUrl);
    const base = await enter(api);
    const cart = await scan(api, base, BARCODES.upcA);
    expect(cart).toMatchObject({ totalCentavos: 50, discounts: [], payableCentavos: 50 });

    const { dto } = await checkoutWithPush(api, base, server);
    expect(dto).toMatchObject({ totalCentavos: 50, subtotalCentavos: 50, discounts: [] });
    expect(await chargedCentavos(server, dto)).toBe(50);
  });
});
