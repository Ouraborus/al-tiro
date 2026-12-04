declare const brand: unique symbol;

/** Nominal string type: a `StoreId` cannot be passed where a `CartId` is expected. */
export type Id<Name extends string> = string & { readonly [brand]: Name };

export type StoreId = Id<'StoreId'>;
export type MerchantId = Id<'MerchantId'>;
export type ProductId = Id<'ProductId'>;
export type SessionId = Id<'SessionId'>;
export type CartId = Id<'CartId'>;
export type CheckoutId = Id<'CheckoutId'>;
export type ReceiptId = Id<'ReceiptId'>;
export type PaymentRequestId = Id<'PaymentRequestId'>;
export type StaffTokenId = Id<'StaffTokenId'>;

const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

/** Creates a typed id after validating its shape. Throws on invalid input (programming error). */
export function id<Name extends string>(value: string): Id<Name> {
  if (!ID_PATTERN.test(value)) {
    throw new Error(`Invalid id "${value}": expected 1-64 characters [A-Za-z0-9_-]`);
  }
  return value as Id<Name>;
}

export const storeId = (value: string): StoreId => id<'StoreId'>(value);
export const merchantId = (value: string): MerchantId => id<'MerchantId'>(value);
export const productId = (value: string): ProductId => id<'ProductId'>(value);
export const sessionId = (value: string): SessionId => id<'SessionId'>(value);
export const cartId = (value: string): CartId => id<'CartId'>(value);
export const checkoutId = (value: string): CheckoutId => id<'CheckoutId'>(value);
export const receiptId = (value: string): ReceiptId => id<'ReceiptId'>(value);
export const paymentRequestId = (value: string): PaymentRequestId => id<'PaymentRequestId'>(value);
export const staffTokenId = (value: string): StaffTokenId => id<'StaffTokenId'>(value);
