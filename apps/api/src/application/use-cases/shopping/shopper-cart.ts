import {
  Barcode,
  Money,
  err,
  ok,
  parseVariableMeasure,
  priceBasket,
  type Cart,
  type CartError,
  type Clock,
  type DiscountPolicy,
  type PricedBasket,
  type Result,
  type SessionId,
} from '@al-tiro/domain';
import type { ErrorCode } from '@al-tiro/contracts';
import type { Repositories } from '../../ports/repositories/index.js';
import type { StoreDirectory, StoreProfile } from '../../ports/store-directory.js';
import type { AppResult } from '../app-result.js';
import { loadShopperContext } from './session-access.js';

export interface ShopperCartDependencies {
  readonly repos: Repositories;
  readonly stores: StoreDirectory;
  readonly clock: Clock;
  /**
   * The deployment's discount policy (#330): the demo discount in a debug environment, no
   * discounts in production. The cart is priced with it before checkout, so the shopper sees the
   * discount and the amount to pay before tapping "Pagar".
   */
  readonly discounts: DiscountPolicy;
}

const CART_ERRORS: Record<CartError, ErrorCode> = {
  'cart-locked': 'cart-locked',
  'product-from-another-store': 'product-from-another-store',
  'invalid-quantity': 'validation-failed',
  'invalid-weight': 'validation-failed',
  'wrong-pricing-kind': 'line-not-found',
  'line-not-found': 'line-not-found',
  'empty-cart': 'empty-cart',
};

/** A cart plus the priced view of the same basket (`subtotal`, discounts and payable total). */
export interface PricedCart {
  readonly cart: Cart;
  readonly basket: PricedBasket;
}

/** Reading and editing the shopper's cart. */
export class ShopperCart {
  constructor(private readonly deps: ShopperCartDependencies) {}

  async get(
    sessionId: SessionId,
  ): Promise<AppResult<{ cart: Cart; store: StoreProfile; basket: PricedBasket }>> {
    const context = await loadShopperContext(this.deps, sessionId, { requireActive: false });
    if (!context.ok) return context;
    const { cart, store } = context.value;
    return ok({ cart, store, basket: this.price(cart) });
  }

  /**
   * A barcode from the camera: a packaged product, or an in-store scale label.
   *
   * `scanId` is the client-generated idempotency key (#183): retrying the same scan (the response
   * was lost on the way back) returns the cart without adding the product a second time. It is
   * optional only for clients written before #183.
   */
  async scan(sessionId: SessionId, rawBarcode: string, scanId?: string): Promise<AppResult<PricedCart>> {
    return this.change(
      sessionId,
      async (cart, store) => {
        const parsed = Barcode.parse(rawBarcode);
        if (!parsed.ok) return err('invalid-barcode');
        const barcode = parsed.value;

        if (barcode.isVariableMeasure()) {
          const label = parseVariableMeasure(barcode, store.scaleLabels);
          if (!label.ok) return err('invalid-barcode');
          const product = await this.deps.repos.catalog.findByItemCode(store.id, label.value.itemCode);
          if (product?.pricing.kind !== 'weighted') return err('product-not-found');
          const grams =
            label.value.kind === 'weight'
              ? label.value.value
              : // Price label: derive the weight the scale used, so the line total matches the label.
                Money.of(label.value.value).gramsAt(product.pricing.pricePerKg);
          return mapCart(cart.addWeighed(product, grams));
        }

        const product = await this.deps.repos.catalog.findByBarcode(store.id, barcode);
        if (!product) return err('product-not-found');
        return mapCart(cart.addUnits(product));
      },
      scanId,
    );
  }

  async setQuantity(sessionId: SessionId, lineKey: string, quantity: number): Promise<AppResult<PricedCart>> {
    return this.change(sessionId, async (cart) => mapCart(cart.setQuantity(lineKey, quantity)));
  }

  async remove(sessionId: SessionId, lineKey: string): Promise<AppResult<PricedCart>> {
    return this.change(sessionId, async (cart) => mapCart(cart.removeLine(lineKey)));
  }

  /** The priced view of a cart: the only place the policy meets the shopper's basket. */
  private price(cart: Cart): PricedBasket {
    return priceBasket(cart.total, this.deps.discounts);
  }

  /**
   * Load → apply → versioned save (#175). A writer that loses the version race reloads the cart
   * and applies its change to the fresh snapshot once; a second conflict is reported instead of
   * overwriting the other shopper action.
   */
  private async change(
    sessionId: SessionId,
    apply: (cart: Cart, store: StoreProfile) => Promise<AppResult<Cart>>,
    scanId?: string,
  ): Promise<AppResult<PricedCart>> {
    let context = await loadShopperContext(this.deps, sessionId);
    if (!context.ok) return context;
    for (let attempt = 0; ; attempt += 1) {
      // The first attempt applied this scan but its response was lost: answer with the cart as
      // it is now instead of adding the product again. The id lives in the cart snapshot, so the
      // check survives reloads and works for both persistence adapters (#183).
      if (scanId !== undefined && context.value.cart.hasAppliedScan(scanId)) {
        return ok({ cart: context.value.cart, basket: this.price(context.value.cart) });
      }
      const changed = await apply(context.value.cart, context.value.store);
      if (!changed.ok) return changed;
      // Recording the id in the same snapshot as the line is what makes dedupe atomic with the
      // scan: a crash cannot leave the scan applied but unrecorded.
      const next = scanId === undefined ? changed.value : changed.value.recordScan(scanId);
      const saved = await this.deps.repos.carts.save(next, context.value.cart.version);
      if (saved === 'saved') return ok({ cart: next, basket: this.price(next) });
      if (attempt > 0) return err('internal-error');
      // Another edit won the race (#175): reload and apply this change on the fresh cart once.
      const fresh = await loadShopperContext(this.deps, sessionId);
      if (!fresh.ok) return fresh;
      context = fresh;
    }
  }
}

const mapCart = (result: Result<Cart, CartError>): AppResult<Cart> =>
  result.ok ? result : err(CART_ERRORS[result.error]);
