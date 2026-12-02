import type {
  CartDto,
  CheckoutDto,
  DemoStoresResponse,
  ErrorCode,
  PaymentChannelDto,
  ReceiptDto,
  ReceiptQrDto,
  SessionDto,
} from '@al-tiro/contracts';
import type { Result } from '@al-tiro/domain';

/**
 * Why a call failed. `code` is the API's stable error code (packages/contracts), or one of two
 * client-side codes:
 * - `network-unavailable`: no response (offline, DNS, timeout). Safe to retry later.
 * - `invalid-response`: the server answered something the contract does not allow.
 */
export type ApiErrorCode = ErrorCode | 'network-unavailable' | 'invalid-response';

/** A result plus the HTTP status (0 when there was no response). */
export type ApiResult<T> = Result<T, ApiErrorCode> & { readonly status: number };

/**
 * Port: the shopper side of the Al Tiro API. Every method resolves (never rejects) with a
 * result, so screens handle failures as values. Screens extend this port as they need more of
 * the API (checkout #17, receipt #18), adding the method to every adapter.
 */
export interface ShopperApi {
  /**
   * The demonstration stores seeded at boot, for the landing page. A merchant's own store is
   * never listed here.
   */
  listDemoStores(): Promise<ApiResult<DemoStoresResponse>>;
  startSession(storeCode: string): Promise<ApiResult<SessionDto>>;
  getCart(sessionId: string): Promise<ApiResult<CartDto>>;
  scanItem(sessionId: string, barcode: string): Promise<ApiResult<CartDto>>;
  updateQuantity(sessionId: string, lineKey: string, quantity: number): Promise<ApiResult<CartDto>>;
  removeItem(sessionId: string, lineKey: string): Promise<ApiResult<CartDto>>;
  /** Freezes the cart and sends a CoDi payment request to the shopper's bank. */
  createCheckout(sessionId: string, channel: PaymentChannelDto): Promise<ApiResult<CheckoutDto>>;
  /** The visit's latest checkout (`checkout-not-found` before the first one). */
  getCheckout(sessionId: string): Promise<ApiResult<CheckoutDto>>;
  /**
   * Live updates of the visit's checkout until it is settled (paid with a receipt, expired or
   * failed). `onUpdate` also receives the current state first. Returns the stop function.
   */
  watchCheckout(sessionId: string, onUpdate: (checkout: CheckoutDto) => void): () => void;
  /** The digital receipt; `receipt-not-ready` until the payment is confirmed. */
  getReceipt(sessionId: string): Promise<ApiResult<ReceiptDto>>;
  /** The current signed QR of the receipt. Fetch a new one at `refreshAt`. */
  getReceiptQr(sessionId: string): Promise<ApiResult<ReceiptQrDto>>;
}

/** How the shopper's bank answered a CoDi request (used by demo adapters). */
export type PaymentOutcome = 'paid' | 'expired' | 'failed';

/** A checkout that will not change any more. */
export const isSettled = (checkout: CheckoutDto): boolean =>
  checkout.status === 'expired' ||
  checkout.status === 'failed' ||
  (checkout.status === 'paid' && checkout.receiptId !== null);

/** Failures worth retrying later without telling the shopper the item was rejected. */
export const isTransient = (code: ApiErrorCode): boolean =>
  code === 'network-unavailable' || code === 'internal-error' || code === 'payment-provider-unavailable';

export const success = <T>(value: T, status = 200): ApiResult<T> => ({ ok: true, value, status });
export const failure = <T>(error: ApiErrorCode, status: number): ApiResult<T> => ({
  ok: false,
  error,
  status,
});
