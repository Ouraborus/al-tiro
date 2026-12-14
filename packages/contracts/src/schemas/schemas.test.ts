import { describe, expect, it } from 'vitest';
import { CartDto, ScanItemRequest, UpdateQuantityRequest } from './cart.js';
import { SaveProductByBarcodeRequest } from './catalog.js';
import { CheckoutDto, CreateCheckoutRequest } from './checkout.js';
import { ErrorDto } from './errors.js';
import { GoogleSignInRequest } from './merchant.js';
import { MerchantMetricsQuery, StoreMetricsDto } from './metrics.js';
import {
  RECENT_DIFFERENCES_MAX_LIMIT,
  RecentDifferencesDto,
  RecentDifferencesQuery,
  ReceiptDto,
  ReceiptQrDto,
  StaffReceiptDto,
  VerificationDto,
  VerifyReceiptRequest,
} from './receipt.js';
import { MobilePhone } from './primitives.js';
import { SessionDto, StartSessionRequest } from './session.js';

const cart = {
  id: 'cart-1',
  status: 'open',
  lines: [
    {
      kind: 'unit',
      key: 'p-leche',
      productId: 'p-leche',
      name: 'Leche',
      unitPriceCentavos: 2650,
      quantity: 2,
      totalCentavos: 5300,
    },
    {
      kind: 'weighed',
      key: 'p-jitomate#1',
      productId: 'p-jitomate',
      name: 'Jitomate',
      pricePerKgCentavos: 3290,
      grams: 500,
      totalCentavos: 1645,
    },
  ],
  itemCount: 3,
  totalCentavos: 6945,
  discounts: [],
  payableCentavos: 6945,
};

describe('request schemas', () => {
  it('accepts valid requests', () => {
    expect(StartSessionRequest.safeParse({ storeCode: 'store-demo' }).success).toBe(true);
    expect(ScanItemRequest.safeParse({ barcode: '4006381333931' }).success).toBe(true);
    expect(
      ScanItemRequest.safeParse({
        barcode: '4006381333931',
        scanId: '2f4b54c8-7d0a-4f0e-9a1b-1c2d3e4f5a6b',
      }).success,
    ).toBe(true);
    expect(UpdateQuantityRequest.safeParse({ quantity: 0 }).success).toBe(true);
    expect(CreateCheckoutRequest.safeParse({ channel: { kind: 'push', phone: '5512345678' } }).success).toBe(
      true,
    );
    expect(CreateCheckoutRequest.safeParse({ channel: { kind: 'link' } }).success).toBe(true);
    // A scan retried after a lost response reuses its idempotency key (#298).
    expect(VerifyReceiptRequest.safeParse({ qrToken: 'AT1.a.b', scanId: 'scan-1' }).success).toBe(true);
    expect(
      VerifyReceiptRequest.safeParse({ qrToken: 'AT1.a.b', scanId: 'f47ac10b-58cc-4372-a567-0e02b2c3d479' })
        .success,
    ).toBe(true);
  });

  it('accepts a request without the idempotency key during rollout (#183)', () => {
    expect(ScanItemRequest.safeParse({ barcode: '4006381333931' }).success).toBe(true);
  });

  it('strips the retired simulated checkout flag: the client cannot choose the payment mode', () => {
    // #397 superseded: a live store always charges real CoDi, so a client that still sends the
    // old field gets it dropped and the server derives the immutable mode from the store.
    expect(CreateCheckoutRequest.parse({ channel: { kind: 'link' }, simulated: true })).toEqual({
      channel: { kind: 'link' },
    });
  });

  it.each([
    [StartSessionRequest, { storeCode: '../etc' }],
    [StartSessionRequest, {}],
    [ScanItemRequest, { barcode: 'abc' }],
    [ScanItemRequest, { barcode: '123' }],
    [ScanItemRequest, { barcode: '4006381333931', scanId: 'not-a-uuid' }],
    [ScanItemRequest, { barcode: '4006381333931', scanId: 'c232ab00-9414-11ec-b3c8-9f6bdeced846' }],
    [UpdateQuantityRequest, { quantity: -1 }],
    [UpdateQuantityRequest, { quantity: 1.5 }],
    [UpdateQuantityRequest, { quantity: 100 }],
    [CreateCheckoutRequest, { channel: { kind: 'push', phone: '55 1234 5678' } }],
    [CreateCheckoutRequest, { channel: { kind: 'card' } }],
    // The retry key is required and bounded (#298).
    [VerifyReceiptRequest, { qrToken: 'AT1.a.b' }],
    [VerifyReceiptRequest, { qrToken: 'AT1.a.b', scanId: '' }],
    [VerifyReceiptRequest, { qrToken: 'AT1.a.b', scanId: 'x'.repeat(65) }],
    [VerifyReceiptRequest, { scanId: 'scan-1' }],
  ])('rejects invalid request %#', (schema, input) => {
    expect(schema.safeParse(input).success).toBe(false);
  });
});

describe('Google sign-in request (#301)', () => {
  it('lets a first-time shopper ask for a buyer account, and never for a privileged role', () => {
    const idToken = 'x'.repeat(20);
    expect(GoogleSignInRequest.safeParse({ idToken, role: 'buyer' }).success).toBe(true);
    expect(GoogleSignInRequest.safeParse({ idToken, role: 'seller' }).success).toBe(true);
    expect(GoogleSignInRequest.safeParse({ idToken }).success).toBe(true);
    // Reviewer and admin are provisioned, never self-assigned through the login.
    expect(GoogleSignInRequest.safeParse({ idToken, role: 'admin' }).success).toBe(false);
    expect(GoogleSignInRequest.safeParse({ idToken, role: 'reviewer' }).success).toBe(false);
  });
});

describe('mobile phone primitive (#302)', () => {
  it('accepts a real Mexican mobile and rejects numbers that cannot exist', () => {
    expect(MobilePhone.safeParse('5512345678').success).toBe(true);
    // Mexican numbers never start with 0 or 1; the old /^\d{10}$/ rule let a charge go to them.
    expect(MobilePhone.safeParse('0000000000').success).toBe(false);
    expect(MobilePhone.safeParse('1234567890').success).toBe(false);
    expect(MobilePhone.safeParse('551234567').success).toBe(false);
  });
});

describe('response schemas', () => {
  it('validate representative payloads', () => {
    expect(CartDto.safeParse(cart).success).toBe(true);
    expect(
      SessionDto.safeParse({
        sessionId: 'session-abc',
        expiresAt: '2026-12-01T14:00:00.000Z',
        store: { id: 'store-demo', name: 'Súper Demo', paymentMode: 'demo' },
        cart,
      }).success,
    ).toBe(true);
    expect(
      CheckoutDto.safeParse({
        id: 'co-1',
        status: 'requested',
        totalCentavos: 6945,
        subtotalCentavos: 6945,
        discounts: [],
        paymentRequest: {
          channel: 'push',
          expiresAt: '2026-12-01T12:05:00.000Z',
          link: null,
          qrPayload: null,
        },
        receiptId: null,
        failureReason: null,
        simulated: false,
      }).success,
    ).toBe(true);
    expect(ReceiptQrDto.safeParse({ token: 'AT1.a.b', refreshAt: '2026-12-01T12:05:15.000Z' }).success).toBe(
      true,
    );
    expect(VerificationDto.safeParse({ verdict: 'forged', receipt: null, check: null }).success).toBe(true);
    // The verdict names the receipt's store so the door can see whose pass it is (#339).
    const verified = {
      receiptId: 'r-1',
      storeName: 'Súper Al Tiro Demo',
      lines: [
        {
          kind: 'unit',
          key: 'p-leche',
          productId: 'p-leche',
          name: 'Leche entera 1 L',
          unitPriceCentavos: 2_650,
          quantity: 1,
          totalCentavos: 2_650,
        },
      ],
      totalCentavos: 2_650,
      subtotalCentavos: 2_650,
      discounts: [],
      paidAt: '2026-12-01T12:01:00.000Z',
      paymentReference: null,
      verificationCount: 0,
      firstVerifiedAt: null,
      simulated: false,
    };
    expect(VerificationDto.safeParse({ verdict: 'valid', receipt: verified, check: null }).success).toBe(
      true,
    );
    // Omitted storeName is a staff receipt shape this client cannot label: reject it.
    const withoutStore = Object.fromEntries(Object.entries(verified).filter(([key]) => key !== 'storeName'));
    expect(VerificationDto.safeParse({ verdict: 'valid', receipt: withoutStore, check: null }).success).toBe(
      false,
    );
    expect(ErrorDto.safeParse({ error: { code: 'cart-locked', message: 'Cart is locked' } }).success).toBe(
      true,
    );
    // The server request id is optional, so cached/older payloads keep parsing (#171).
    expect(
      ErrorDto.safeParse({
        error: { code: 'cart-locked', message: 'Cart is locked', requestId: 'req-123' },
      }).success,
    ).toBe(true);
  });

  it('rejects floats for money and unknown error codes', () => {
    expect(CartDto.safeParse({ ...cart, totalCentavos: 69.45 }).success).toBe(false);
    expect(ErrorDto.safeParse({ error: { code: 'oops', message: '' } }).success).toBe(false);
  });
});

describe('pricing contract (#330)', () => {
  const discount = { code: 'demo', amountCentavos: 6_849 } as const;

  it('carries the real subtotal, the discounts and the payable amount without touching the lines', () => {
    const discountedCart = {
      ...cart,
      discounts: [discount],
      payableCentavos: 96,
      // The line prices are the store's real ones: a discount is not a fake "before" price.
      lines: cart.lines,
    };
    expect(CartDto.safeParse(discountedCart).success).toBe(true);
    expect(
      CheckoutDto.safeParse({
        id: 'co-1',
        status: 'requested',
        totalCentavos: 96,
        subtotalCentavos: 6_945,
        discounts: [discount],
        paymentRequest: null,
        receiptId: null,
        failureReason: null,
        simulated: true,
      }).success,
    ).toBe(true);
    const receipt = {
      id: 'r-1',
      storeId: 'store-demo',
      lines: cart.lines,
      totalCentavos: 96,
      subtotalCentavos: 6_945,
      discounts: [discount],
      paidAt: '2026-12-01T12:01:00.000Z',
      paymentReference: null,
      issuedAt: '2026-12-01T12:01:00.000Z',
      expiresAt: '2026-12-01T12:31:00.000Z',
      simulated: true,
    };
    expect(ReceiptDto.safeParse(receipt).success).toBe(true);
    expect(
      StaffReceiptDto.safeParse({
        receiptId: 'r-1',
        lines: cart.lines,
        totalCentavos: 96,
        subtotalCentavos: 6_945,
        discounts: [discount],
        simulated: true,
      }).success,
    ).toBe(true);
  });

  it('rejects an unknown discount code, a non-integer amount and missing fields', () => {
    expect(
      CartDto.safeParse({ ...cart, discounts: [{ code: 'employee', amountCentavos: 100 }] }).success,
    ).toBe(false);
    expect(CartDto.safeParse({ ...cart, discounts: [{ code: 'demo', amountCentavos: 68.49 }] }).success).toBe(
      false,
    );
    // A client written before #330 does not validate against the new cart: the fields are required
    // because the API always sends them (the server never relies on client defaults).
    expect(
      CartDto.safeParse({
        id: 'cart-1',
        status: 'open',
        lines: cart.lines,
        itemCount: 3,
        totalCentavos: 6_945,
      }).success,
    ).toBe(false);
  });
});

describe('merchant metrics schemas', () => {
  const metrics = {
    storeId: 'store-ejemplo',
    storeName: 'Abarrotes de Katia',
    from: '2026-12-02T06:00:00.000Z',
    to: '2026-12-03T06:00:00.000Z',
    timezone: 'America/Mexico_City',
    salesCentavos: 10_600,
    transactions: 2,
    simulatedSalesCentavos: 0,
    simulatedTransactions: 0,
    averageTicketCentavos: 5_300,
    byHour: Array.from({ length: 24 }, (_, hour) => ({
      hour,
      transactions: hour === 6 ? 2 : 0,
      salesCentavos: hour === 6 ? 10_600 : 0,
    })),
    checks: { total: 1, matched: 1, mismatch: 0 },
    checkRate: 50,
    demoData: false,
  };

  it('accepts a full metrics payload and requires the query window', () => {
    expect(StoreMetricsDto.safeParse(metrics).success).toBe(true);
    expect(
      MerchantMetricsQuery.safeParse({
        storeId: 'store-ejemplo',
        from: '2026-12-02T06:00:00.000Z',
        to: '2026-12-03T06:00:00.000Z',
      }).success,
    ).toBe(true);
    expect(MerchantMetricsQuery.safeParse({ storeId: 'store-ejemplo' }).success).toBe(false);
    expect(
      MerchantMetricsQuery.safeParse({ storeId: 'store kátia', from: metrics.from, to: metrics.to }).success,
    ).toBe(false);
  });

  it('rejects floats, wrong bucket counts and impossible rates', () => {
    expect(StoreMetricsDto.safeParse({ ...metrics, salesCentavos: 106.5 }).success).toBe(false);
    expect(StoreMetricsDto.safeParse({ ...metrics, byHour: metrics.byHour.slice(0, 23) }).success).toBe(
      false,
    );
    expect(StoreMetricsDto.safeParse({ ...metrics, checkRate: 101 }).success).toBe(false);
    expect(StoreMetricsDto.safeParse({ ...metrics, demoData: 'yes' }).success).toBe(false);
    // The zone is one of Mexico's, never an arbitrary IANA name (#146, #153).
    expect(StoreMetricsDto.safeParse({ ...metrics, timezone: 'America/Cancun' }).success).toBe(true);
    expect(StoreMetricsDto.safeParse({ ...metrics, timezone: 'UTC' }).success).toBe(false);
  });
});

describe('recent differences contract (#85)', () => {
  it('accepts the documented evidence shape and nothing personal', () => {
    const difference = {
      receiptId: 'r-1',
      totalCentavos: 2_650,
      checkedAt: '2026-12-01T12:03:00.000Z',
      outcome: 'mismatch',
    };
    expect(RecentDifferencesDto.safeParse({ storeId: 'store-demo', differences: [difference] }).success).toBe(
      true,
    );
    // An amount is integer centavos, never a float, and the receipt id is the only reference.
    expect(
      RecentDifferencesDto.safeParse({
        storeId: 'store-demo',
        differences: [{ ...difference, totalCentavos: 26.5 }],
      }).success,
    ).toBe(false);
    expect(
      RecentDifferencesDto.safeParse({
        storeId: 'store-demo',
        differences: [{ ...difference, shopperId: 'sh-1' }],
      }).success,
    ).toBe(true);
    expect(
      StaffReceiptDto.safeParse({
        receiptId: 'r-1',
        totalCentavos: 2_650,
        subtotalCentavos: 2_650,
        discounts: [],
        simulated: false,
        lines: [
          {
            kind: 'unit',
            key: 'p-leche',
            productId: 'p-leche',
            name: 'Leche entera 1 L',
            unitPriceCentavos: 2_650,
            quantity: 1,
            totalCentavos: 2_650,
          },
        ],
      }).success,
    ).toBe(true);
  });

  it('coerces the limit from the query string and bounds it', () => {
    expect(RecentDifferencesQuery.safeParse({}).success).toBe(true);
    expect(RecentDifferencesQuery.safeParse({ limit: '20' }).data).toEqual({ limit: 20 });
    expect(RecentDifferencesQuery.safeParse({ limit: '1' }).success).toBe(true);
    expect(RecentDifferencesQuery.safeParse({ limit: String(RECENT_DIFFERENCES_MAX_LIMIT) }).success).toBe(
      true,
    );
    for (const limit of ['0', '51', 'abc', '2.5']) {
      expect(RecentDifferencesQuery.safeParse({ limit }).success).toBe(false);
    }
  });
});

describe('product by barcode contract (#333)', () => {
  it('accepts a name of 1 to 80 characters and a positive price up to MXN 99,999.99', () => {
    expect(SaveProductByBarcodeRequest.safeParse({ name: 'Leche', priceCentavos: 1 }).success).toBe(true);
    expect(
      SaveProductByBarcodeRequest.safeParse({ name: 'x'.repeat(80), priceCentavos: 9_999_999 }).success,
    ).toBe(true);
    // A name of only blanks is the use case's `empty-name`, but the field still needs content.
    expect(SaveProductByBarcodeRequest.safeParse({ name: '', priceCentavos: 2_650 }).success).toBe(false);
  });

  it('rejects an 81-character name and a zero, negative, fractional or too-large price', () => {
    for (const body of [
      { name: 'x'.repeat(81), priceCentavos: 2_650 },
      { name: 'Leche', priceCentavos: 0 },
      { name: 'Leche', priceCentavos: 10_000_000 },
      { name: 'Leche', priceCentavos: -1 },
      { name: 'Leche', priceCentavos: 26.5 },
      { name: 'Leche', priceCentavos: '2650' },
    ]) {
      expect(SaveProductByBarcodeRequest.safeParse(body).success).toBe(false);
    }
  });
});
