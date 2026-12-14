import { ScanId } from '@al-tiro/contracts';
import type {
  BuyerPurchaseDetailDto,
  BuyerPurchaseDto,
  BuyerPurchasesDto,
  CartDto,
  CartLineDto,
  LandingVideoDto,
  LandingVideosResponse,
  CheckoutDto,
  PaymentChannelDto,
  ReceiptDto,
  ReceiptQrDto,
  SessionDto,
  StoreDirectoryEntryDto,
  StoreDirectoryResponse,
} from '@al-tiro/contracts';
import {
  Barcode,
  Cart,
  cartId,
  sessionId as toSessionId,
  storeId,
  type CartError,
  type CartLine,
  type Product,
} from '@al-tiro/domain';
import {
  failure,
  isSettled,
  success,
  type ApiErrorCode,
  type ApiResult,
  type PaymentOutcome,
  type ShopperApi,
} from './shopper-api';

export interface InMemoryStore {
  readonly id: string;
  readonly name: string;
  readonly entryCode: string;
  /** Defaults to `demo`: a screen test plays a deployment with the simulated provider. */
  readonly paymentMode?: 'live' | 'demo';
  readonly products: readonly Product[];
}

const CART_ERRORS: Record<CartError, ApiErrorCode> = {
  'cart-locked': 'cart-locked',
  'product-from-another-store': 'product-not-found',
  'invalid-quantity': 'validation-failed',
  'invalid-weight': 'validation-failed',
  'wrong-pricing-kind': 'line-not-found',
  'line-not-found': 'line-not-found',
  'empty-cart': 'empty-cart',
};

/** One paid purchase as the fake keeps it: the lines plus when its receipt stops being valid. */
interface StoredPurchase {
  readonly checkoutId: string;
  readonly storeName: string;
  readonly paidAt: string;
  readonly totalCentavos: number;
  readonly itemCount: number;
  readonly lines: readonly CartLineDto[];
  readonly receiptExpiresAt: string;
  /** The checkout's immutable mode (#397): a simulated purchase moves no money. */
  readonly simulated: boolean;
}

const SESSION_MINUTES = 90;
const PAYMENT_REQUEST_SECONDS = 300;
const RECEIPT_HOURS = 2;
/** Same rotation as the API's receipt QR. */
const QR_ROTATION_SECONDS = 15;

/**
 * Adapter: the shopper API in memory, built on the real domain `Cart`. For screen tests and
 * offline demos; it never touches the network. Packaged products only: scale labels for weighed
 * produce are added by staff (#20) and answer `product-not-found` here. Payments are settled by
 * hand with `settle()`, playing the shopper's bank.
 */
export class InMemoryShopperApi implements ShopperApi {
  private readonly carts = new Map<string, Cart>();
  private readonly expiries = new Map<string, Date>();
  private readonly checkouts = new Map<string, CheckoutDto>();
  private readonly receipts = new Map<string, ReceiptDto>();
  private readonly watchers = new Map<string, Set<(checkout: CheckoutDto) => void>>();
  /** Visits whose payment was confirmed: completed, not gone (the API's `visit-completed`, #292). */
  private readonly completed = new Set<string>();
  /** Paid purchases of the fake buyer, newest first (the history of #342/#343). */
  private readonly purchases = new Map<string, StoredPurchase>();
  /** Applied scan ids per session, for retry idempotency (#183). */
  private readonly appliedScans = new Map<string, Set<string>>();
  /** When set, opening a visit fails with this API code (a rejected buyer account, ADR-0020). */
  startSessionFail: ApiErrorCode | null = null;
  private sequence = 0;

  constructor(
    private readonly store: InMemoryStore,
    private readonly now: () => Date = () => new Date(),
    /** The buyer directory the home lists; this store by default, so a screen test sees itself. */
    private readonly directory: readonly StoreDirectoryEntryDto[] = [
      { name: store.name, entryCode: store.entryCode, paymentMode: store.paymentMode ?? 'demo' },
    ],
    /** The landing videos (#362); empty by default, like a deployment with no `MEDIA_PATH`. */
    private readonly landingVideos: readonly LandingVideoDto[] = [],
  ) {}

  async listStoreDirectory(): Promise<ApiResult<StoreDirectoryResponse>> {
    return success({ stores: [...this.directory] });
  }

  async listLandingVideos(): Promise<ApiResult<LandingVideosResponse>> {
    return success(this.landingVideos.map((video) => ({ ...video })));
  }

  async startSession(storeCode: string): Promise<ApiResult<SessionDto>> {
    if (this.startSessionFail !== null) {
      return failure(this.startSessionFail, this.startSessionFail === 'unauthorized' ? 401 : 500);
    }
    if (storeCode !== this.store.entryCode) return failure('store-not-found', 404);
    this.sequence += 1;
    const id = `session-${this.sequence}`;
    const cart = Cart.open({
      id: cartId(`cart-${this.sequence}`),
      storeId: storeId(this.store.id),
      sessionId: toSessionId(id),
    });
    this.carts.set(id, cart);
    const expiresAt = new Date(this.now().getTime() + SESSION_MINUTES * 60_000);
    this.expiries.set(id, expiresAt);
    const store = {
      id: this.store.id,
      name: this.store.name,
      paymentMode: this.store.paymentMode ?? ('demo' as const),
    };
    return success({ sessionId: id, expiresAt: expiresAt.toISOString(), store, cart: toDto(cart) }, 201);
  }

  async getCart(sessionId: string): Promise<ApiResult<CartDto>> {
    return this.withCart(sessionId, false, (cart) => ({ ok: true, value: cart }));
  }

  async scanItem(sessionId: string, raw: string, scanId?: string): Promise<ApiResult<CartDto>> {
    // Mirror the API contract: an id sent must be a UUID v4 (#183).
    if (scanId !== undefined && !ScanId.safeParse(scanId).success) {
      return failure('validation-failed', 400);
    }
    // The real use case loads the session before reading the barcode: a paid visit answers
    // `visit-completed` and never pretends the product is missing or the visit expired (#292).
    const found = this.sessionState(sessionId);
    if (!found.ok) return failure(found.error, found.status);
    const barcode = Barcode.parse(raw);
    if (!barcode.ok) return failure('invalid-barcode', 422);
    const product = this.store.products.find((p) => p.barcode?.equals(barcode.value));
    if (!product) return failure('product-not-found', 404);

    const cart = found.cart;
    // The scan was already applied and the response was lost: answer with the current cart.
    if (scanId !== undefined && this.appliedScans.get(sessionId)?.has(scanId)) return success(toDto(cart));

    const result = this.withCart(sessionId, true, (current) => current.addUnits(product));
    if (result.ok && scanId !== undefined) {
      const applied = this.appliedScans.get(sessionId) ?? new Set<string>();
      applied.add(scanId);
      this.appliedScans.set(sessionId, applied);
    }
    return result;
  }

  async updateQuantity(sessionId: string, lineKey: string, quantity: number): Promise<ApiResult<CartDto>> {
    return this.withCart(sessionId, true, (cart) => cart.setQuantity(lineKey, quantity));
  }

  async removeItem(sessionId: string, lineKey: string): Promise<ApiResult<CartDto>> {
    return this.withCart(sessionId, true, (cart) => cart.removeLine(lineKey));
  }

  async createCheckout(sessionId: string, channel: PaymentChannelDto): Promise<ApiResult<CheckoutDto>> {
    // Same rule as the API (#397): the payment mode comes from the store, never from the client.
    // A store whose payments are simulated always produces a simulated checkout; a live store
    // always charges real CoDi.
    const simulated = (this.store.paymentMode ?? 'demo') === 'demo';
    const found = this.sessionState(sessionId);
    if (!found.ok) return failure(found.error, found.status);
    const cart = found.cart;
    if (this.checkouts.get(sessionId)?.status === 'requested') return failure('checkout-in-progress', 409);
    const locked = cart.lock();
    if (!locked.ok) return failure(CART_ERRORS[locked.error], 409);
    this.carts.set(sessionId, locked.value);
    this.sequence += 1;
    const checkout: CheckoutDto = {
      id: `checkout-${this.sequence}`,
      status: 'requested',
      totalCentavos: locked.value.total.centavos,
      // The simulated deployment charges the real total: no discounts (the demo discount is
      // decided by the API and its debug environment, #330).
      subtotalCentavos: locked.value.total.centavos,
      discounts: [],
      paymentRequest: {
        channel: channel.kind,
        expiresAt: new Date(this.now().getTime() + PAYMENT_REQUEST_SECONDS * 1000).toISOString(),
        link: channel.kind === 'link' ? `https://banco.example/codi/${this.sequence}` : null,
        qrPayload: null,
      },
      receiptId: null,
      failureReason: null,
      simulated,
    };
    this.publish(sessionId, checkout);
    return success(checkout, 201);
  }

  async getCheckout(sessionId: string): Promise<ApiResult<CheckoutDto>> {
    const checkout = this.checkouts.get(sessionId);
    return checkout ? success(checkout) : failure('checkout-not-found', 404);
  }

  watchCheckout(sessionId: string, onUpdate: (checkout: CheckoutDto) => void): () => void {
    const watchers = this.watchers.get(sessionId) ?? new Set();
    this.watchers.set(sessionId, watchers);
    const listener = (checkout: CheckoutDto) => {
      onUpdate(checkout);
      if (isSettled(checkout)) watchers.delete(listener);
    };
    watchers.add(listener);
    const current = this.checkouts.get(sessionId);
    if (current) queueMicrotask(() => watchers.has(listener) && listener(current));
    return () => watchers.delete(listener);
  }

  /** Plays the shopper's bank: settles the visit's pending payment request. */
  settle(sessionId: string, outcome: PaymentOutcome): boolean {
    const checkout = this.checkouts.get(sessionId);
    const cart = this.carts.get(sessionId);
    if (checkout?.status !== 'requested' || !cart) return false;
    this.sequence += 1;
    if (outcome !== 'paid') this.carts.set(sessionId, cart.unlock());
    const receiptId = outcome === 'paid' ? `receipt-${this.sequence}` : null;
    if (receiptId) {
      const now = this.now();
      const receipt: ReceiptDto = {
        id: receiptId,
        storeId: this.store.id,
        lines: toDto(cart).lines,
        totalCentavos: cart.total.centavos,
        subtotalCentavos: cart.total.centavos,
        discounts: [],
        paidAt: now.toISOString(),
        paymentReference: `DEMO${String(this.sequence).padStart(6, '0')}`,
        issuedAt: now.toISOString(),
        simulated: checkout.simulated,
        expiresAt: new Date(now.getTime() + RECEIPT_HOURS * 3_600_000).toISOString(),
      };
      this.receipts.set(sessionId, receipt);
      this.purchases.set(checkout.id, {
        checkoutId: checkout.id,
        storeName: this.store.name,
        paidAt: receipt.paidAt,
        totalCentavos: receipt.totalCentavos,
        itemCount: cart.itemCount,
        lines: receipt.lines,
        receiptExpiresAt: receipt.expiresAt,
        simulated: checkout.simulated,
      });
    }
    if (outcome === 'paid') this.completed.add(sessionId);
    this.publish(sessionId, {
      ...checkout,
      status: outcome,
      receiptId,
      failureReason: outcome === 'failed' ? 'rejected-by-bank' : null,
    });
    return true;
  }

  /** The signed-in buyer's history; this fake has one implicit buyer (the demo account). */
  async listPurchases(before?: string): Promise<ApiResult<BuyerPurchasesDto>> {
    const all = [...this.purchases.values()]
      .toSorted((a, b) => b.paidAt.localeCompare(a.paidAt))
      .filter((purchase) => before === undefined || purchase.paidAt < before);
    const page = all.slice(0, 20);
    return success({
      purchases: page.map((purchase) => this.purchaseSummary(purchase)),
      nextCursor:
        all.length > page.length && page.length > 0 ? (page[page.length - 1]?.paidAt ?? null) : null,
    });
  }

  async getPurchase(checkoutId: string): Promise<ApiResult<BuyerPurchaseDetailDto>> {
    const purchase = this.purchases.get(checkoutId);
    if (!purchase) return failure('not-found', 404);
    return success({ ...this.purchaseSummary(purchase), lines: [...purchase.lines] });
  }

  private purchaseSummary(purchase: StoredPurchase): BuyerPurchaseDto {
    const receiptStatus = this.now() >= new Date(purchase.receiptExpiresAt) ? 'expired' : 'valid';
    return {
      checkoutId: purchase.checkoutId,
      storeName: purchase.storeName,
      paidAt: purchase.paidAt,
      totalCentavos: purchase.totalCentavos,
      itemCount: purchase.itemCount,
      receiptStatus,
      simulated: purchase.simulated,
    };
  }

  async getReceipt(sessionId: string): Promise<ApiResult<ReceiptDto>> {
    if (!this.carts.has(sessionId)) return failure('session-not-found', 404);
    const receipt = this.receipts.get(sessionId);
    return receipt ? success(receipt) : failure('receipt-not-ready', 409);
  }

  /** A fake but rotating token: `AT1.<receipt>.<window>`, new every 15 s. */
  async getReceiptQr(sessionId: string): Promise<ApiResult<ReceiptQrDto>> {
    const receipt = await this.getReceipt(sessionId);
    if (!receipt.ok) return failure(receipt.error, receipt.status);
    const seconds = Math.floor(this.now().getTime() / 1000);
    const window = Math.floor(seconds / QR_ROTATION_SECONDS);
    return success({
      token: `AT1.${receipt.value.id}.${window}`,
      refreshAt: new Date((window + 1) * QR_ROTATION_SECONDS * 1000).toISOString(),
    });
  }

  private publish(sessionId: string, checkout: CheckoutDto): void {
    this.checkouts.set(sessionId, checkout);
    for (const watcher of [...(this.watchers.get(sessionId) ?? [])]) watcher(checkout);
  }

  /**
   * The visit a mutation may still change: unknown is `session-not-found`, expired is
   * `session-expired`, and paid is `visit-completed` (never the same as gone, #292).
   */
  private sessionState(
    sessionId: string,
  ): { ok: true; cart: Cart } | { ok: false; error: ApiErrorCode; status: number } {
    const cart = this.carts.get(sessionId);
    const expiresAt = this.expiries.get(sessionId);
    if (!cart || !expiresAt) return { ok: false, error: 'session-not-found', status: 404 };
    if (this.completed.has(sessionId)) return { ok: false, error: 'visit-completed', status: 409 };
    if (expiresAt <= this.now()) return { ok: false, error: 'session-expired', status: 410 };
    return { ok: true, cart };
  }

  private withCart(
    sessionId: string,
    requireActive: boolean,
    change: (cart: Cart) => { ok: true; value: Cart } | { ok: false; error: CartError },
  ): ApiResult<CartDto> {
    if (requireActive) {
      const found = this.sessionState(sessionId);
      if (!found.ok) return failure(found.error, found.status);
    }
    const cart = this.carts.get(sessionId);
    const expiresAt = this.expiries.get(sessionId);
    if (!cart || !expiresAt) return failure('session-not-found', 404);
    const result = change(cart);
    if (!result.ok) return failure(CART_ERRORS[result.error], 409);
    this.carts.set(sessionId, result.value);
    return success(toDto(result.value));
  }
}

const lineToDto = (line: CartLine): CartLineDto =>
  line.kind === 'unit'
    ? {
        kind: 'unit',
        key: line.key,
        productId: line.productId,
        name: line.name,
        unitPriceCentavos: line.unitPrice.centavos,
        quantity: line.quantity,
        totalCentavos: line.total.centavos,
      }
    : {
        kind: 'weighed',
        key: line.key,
        productId: line.productId,
        name: line.name,
        pricePerKgCentavos: line.pricePerKg.centavos,
        grams: line.grams,
        totalCentavos: line.total.centavos,
      };

const toDto = (cart: Cart): CartDto => ({
  id: cart.id,
  status: cart.status,
  lines: cart.lines.map(lineToDto),
  itemCount: cart.itemCount,
  totalCentavos: cart.total.centavos,
  // The in-memory deployment never discounts: the demo discount lives in the API's debug
  // environment (#330), so the fake keeps the payable amount equal to the real total.
  discounts: [],
  payableCentavos: cart.total.centavos,
});
