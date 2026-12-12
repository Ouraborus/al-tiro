import type {
  BuyerPurchaseDetailDto,
  BuyerPurchasesDto,
  CartDto,
  CheckoutDto,
  ErrorCode,
  LandingVideosResponse,
  PaymentChannelDto,
  ReceiptDto,
  ReceiptQrDto,
  SessionDto,
  StoreDirectoryResponse,
} from '@al-tiro/contracts';
import type { Result } from '@al-tiro/domain';

/**
 * Why a call failed. `code` is the API's stable error code (packages/contracts), or one of two
 * client-side codes:
 * - `network-unavailable`: no response (offline, DNS, timeout). Safe to retry later.
 * - `invalid-response`: the server answered something the contract does not allow.
 */
export type ApiErrorCode = ErrorCode | 'network-unavailable' | 'invalid-response';

/** What the API told us about a response, besides the body: the support handles (#171). */
export interface ApiResponseMeta {
  /** `x-request-id`: the id this request has in the API logs, or `null` when absent. */
  readonly requestId: string | null;
  /** `Retry-After` on a `429`, in whole seconds, or `null`. */
  readonly retryAfterSeconds: number | null;
}

/**
 * A result plus the HTTP status (0 when there was no response) and the response metadata.
 * The metadata is captured on failures, which is when the user needs a reference; success
 * payloads leave it out.
 */
export type ApiResult<T> = Result<T, ApiErrorCode> & {
  readonly status: number;
  readonly requestId?: string | null;
  readonly retryAfterSeconds?: number | null;
};

/**
 * Port: the shopper side of the Al Tiro API. Every method resolves (never rejects) with a
 * result, so screens handle failures as values. Screens extend this port as they need more of
 * the API (checkout #17, receipt #18), adding the method to every adapter.
 */
export interface ShopperApi {
  /**
   * The public buyer directory (#341): every non-suspended store, sorted by name, with the name,
   * the entry code and the payment mode. Never ids, owners or payment accounts.
   */
  listStoreDirectory(): Promise<ApiResult<StoreDirectoryResponse>>;
  /**
   * The public landing videos (#362): self-hosted on the deployment disk under `/media/landing/`,
   * already resolved to same-origin paths. `[]` when the deployment has no media.
   */
  listLandingVideos(): Promise<ApiResult<LandingVideosResponse>>;
  startSession(storeCode: string): Promise<ApiResult<SessionDto>>;
  getCart(sessionId: string): Promise<ApiResult<CartDto>>;
  /**
   * Adds a scanned barcode. `scanId` (#183) is the client-generated idempotency key: retrying a
   * scan with the same id returns the cart instead of adding the product again. Every new scan
   * gets a new id; omit it only for clients written before #183.
   */
  scanItem(sessionId: string, barcode: string, scanId?: string): Promise<ApiResult<CartDto>>;
  updateQuantity(sessionId: string, lineKey: string, quantity: number): Promise<ApiResult<CartDto>>;
  removeItem(sessionId: string, lineKey: string): Promise<ApiResult<CartDto>>;
  /**
   * Freezes the cart and opens a checkout (#397). `simulated` asks for the simulated bank: no
   * money moves and the server marks the checkout, receipt and exit pass as simulated. Omitted,
   * the checkout is real CoDi for a live store (the server forces simulated where payments are).
   */
  createCheckout(
    sessionId: string,
    channel: PaymentChannelDto,
    simulated?: boolean,
  ): Promise<ApiResult<CheckoutDto>>;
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
  /**
   * The signed-in buyer's paid purchases, newest first, one page of 20 (#343). `before` is the
   * `nextCursor` of the page already read; omit it for the newest page.
   */
  listPurchases(before?: string): Promise<ApiResult<BuyerPurchasesDto>>;
  /** One paid purchase of the signed-in buyer, with the basket lines that were paid (#343). */
  getPurchase(checkoutId: string): Promise<ApiResult<BuyerPurchaseDetailDto>>;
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

export const failure = <T>(
  error: ApiErrorCode,
  status: number,
  meta: Partial<ApiResponseMeta> = {},
): ApiResult<T> => ({
  ok: false,
  error,
  status,
  // Only when the response said something: failures without a response stay the same shape.
  ...(meta.requestId === undefined || meta.requestId === null ? {} : { requestId: meta.requestId }),
  ...(meta.retryAfterSeconds === undefined || meta.retryAfterSeconds === null
    ? {}
    : { retryAfterSeconds: meta.retryAfterSeconds }),
});

/**
 * The support metadata of a response: the request id the API assigned and, on a rate limit, how
 * long `Retry-After` asks the client to wait. Both are optional on the wire.
 */
export function responseMeta(response: Response): ApiResponseMeta {
  const requestId = response.headers.get('x-request-id')?.trim() ?? '';
  const retryAfter = Number.parseInt(response.headers.get('retry-after') ?? '', 10);
  return {
    requestId: requestId.length > 0 ? requestId : null,
    retryAfterSeconds: Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : null,
  };
}
