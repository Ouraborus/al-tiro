import type { CartDto, CartLineDto, SessionDto } from '@al-tiro/contracts';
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
import { failure, success, type ApiErrorCode, type ApiResult, type ShopperApi } from './shopper-api';

export interface InMemoryStore {
  readonly id: string;
  readonly name: string;
  readonly entryCode: string;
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

const SESSION_MINUTES = 90;

/**
 * Adapter: the shopper API in memory, built on the real domain `Cart`. For screen tests and
 * offline demos; it never touches the network. Packaged products only: scale labels for weighed
 * produce are added by staff (#20) and answer `product-not-found` here.
 */
export class InMemoryShopperApi implements ShopperApi {
  private readonly carts = new Map<string, Cart>();
  private readonly expiries = new Map<string, Date>();
  private sequence = 0;

  constructor(
    private readonly store: InMemoryStore,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async startSession(storeCode: string): Promise<ApiResult<SessionDto>> {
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
    const store = { id: this.store.id, name: this.store.name };
    return success({ sessionId: id, expiresAt: expiresAt.toISOString(), store, cart: toDto(cart) }, 201);
  }

  async getCart(sessionId: string): Promise<ApiResult<CartDto>> {
    return this.withCart(sessionId, false, (cart) => ({ ok: true, value: cart }));
  }

  async scanItem(sessionId: string, raw: string): Promise<ApiResult<CartDto>> {
    const barcode = Barcode.parse(raw);
    if (!barcode.ok) return failure('invalid-barcode', 422);
    const product = this.store.products.find((p) => p.barcode?.equals(barcode.value));
    if (!product) return failure('product-not-found', 404);
    return this.withCart(sessionId, true, (cart) => cart.addUnits(product));
  }

  async updateQuantity(sessionId: string, lineKey: string, quantity: number): Promise<ApiResult<CartDto>> {
    return this.withCart(sessionId, true, (cart) => cart.setQuantity(lineKey, quantity));
  }

  async removeItem(sessionId: string, lineKey: string): Promise<ApiResult<CartDto>> {
    return this.withCart(sessionId, true, (cart) => cart.removeLine(lineKey));
  }

  private withCart(
    sessionId: string,
    requireActive: boolean,
    change: (cart: Cart) => { ok: true; value: Cart } | { ok: false; error: CartError },
  ): ApiResult<CartDto> {
    const cart = this.carts.get(sessionId);
    const expiresAt = this.expiries.get(sessionId);
    if (!cart || !expiresAt) return failure('session-not-found', 404);
    if (requireActive && expiresAt <= this.now()) return failure('session-expired', 410);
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
});
