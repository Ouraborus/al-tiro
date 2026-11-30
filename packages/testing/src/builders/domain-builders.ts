import {
  Barcode,
  Cart,
  Checkout,
  Money,
  cartId,
  checkoutId,
  createProduct,
  paymentRequestId,
  productId,
  sessionId,
  storeId,
  type CartRules,
  type Product,
  type StoreId,
} from '@al-tiro/domain';

/** Known-valid barcodes (check digits verified against public GS1 examples). */
export const BARCODES = {
  ean13: '4006381333931',
  upcA: '036000291452',
  ean8: '96385074',
} as const;

export const DEMO_STORE = storeId('store-demo');
export const OTHER_STORE = storeId('store-other');

const unwrap = <T>(result: { ok: true; value: T } | { ok: false; error: string }): T => {
  if (!result.ok) throw new Error(`Builder produced an invalid object: ${result.error}`);
  return result.value;
};

export function aUnitProduct(
  overrides: { id?: string; name?: string; priceCentavos?: number; barcode?: string; store?: StoreId } = {},
): Product {
  return unwrap(
    createProduct({
      id: productId(overrides.id ?? 'p-leche'),
      storeId: overrides.store ?? DEMO_STORE,
      name: overrides.name ?? 'Leche entera 1 L',
      barcode: unwrap(Barcode.parse(overrides.barcode ?? BARCODES.ean13)),
      pricing: { kind: 'unit', price: Money.of(overrides.priceCentavos ?? 2_650) },
    }),
  );
}

export function aWeighedProduct(
  overrides: {
    id?: string;
    name?: string;
    pricePerKgCentavos?: number;
    itemCode?: string;
    store?: StoreId;
  } = {},
): Product {
  return unwrap(
    createProduct({
      id: productId(overrides.id ?? 'p-jitomate'),
      storeId: overrides.store ?? DEMO_STORE,
      name: overrides.name ?? 'Jitomate saladet',
      barcode: null,
      pricing: {
        kind: 'weighted',
        pricePerKg: Money.of(overrides.pricePerKgCentavos ?? 3_290),
        itemCode: overrides.itemCode ?? '00042',
      },
    }),
  );
}

export function anOpenCart(overrides: { store?: StoreId; rules?: CartRules } = {}): Cart {
  return Cart.open({
    id: cartId('cart-1'),
    storeId: overrides.store ?? DEMO_STORE,
    sessionId: sessionId('session-1'),
    ...(overrides.rules ? { rules: overrides.rules } : {}),
  });
}

/** A locked cart with two units of milk (MXN 53.00). */
export function aLockedCart(): Cart {
  return unwrap(unwrap(anOpenCart().addUnits(aUnitProduct(), 2)).lock());
}

export const PAYMENT_REQUEST = paymentRequestId('pr-1');

/** A checkout whose CoDi request was created and is waiting for confirmation. */
export function aRequestedCheckout(now = new Date('2026-12-01T12:00:00.000Z')): Checkout {
  const created = unwrap(Checkout.open({ id: checkoutId('co-1'), cart: aLockedCart(), now }));
  const expiresAt = new Date(now.getTime() + 5 * 60 * 1000);
  return unwrap(
    created.markRequested(
      { id: PAYMENT_REQUEST, expiresAt, channel: 'push', link: null, qrPayload: null },
      now,
    ),
  ).checkout;
}

/** A checkout confirmed by the payment provider. */
export function aPaidCheckout(now = new Date('2026-12-01T12:01:00.000Z')): Checkout {
  const requested = aRequestedCheckout();
  return unwrap(
    requested.confirmPayment(
      { paymentRequestId: PAYMENT_REQUEST, amount: requested.amount, reference: 'SPEI-TRACK-1', paidAt: now },
      now,
    ),
  ).checkout;
}
