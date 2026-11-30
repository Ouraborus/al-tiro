import {
  Barcode,
  err,
  ok,
  parseVariableMeasure,
  type Cart,
  type CartError,
  type Clock,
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
}

const CART_ERRORS: Record<CartError, ErrorCode> = {
  'cart-locked': 'cart-locked',
  'product-from-another-store': 'product-from-another-store',
  'quick-lane-limit-exceeded': 'quick-lane-limit-exceeded',
  'invalid-quantity': 'validation-failed',
  'invalid-weight': 'validation-failed',
  'wrong-pricing-kind': 'line-not-found',
  'line-not-found': 'line-not-found',
  'empty-cart': 'empty-cart',
};

/** Reading and editing the shopper's cart. */
export class ShopperCart {
  constructor(private readonly deps: ShopperCartDependencies) {}

  async get(sessionId: SessionId): Promise<AppResult<{ cart: Cart; store: StoreProfile }>> {
    const context = await loadShopperContext(this.deps, sessionId, { requireActive: false });
    return context.ok ? ok({ cart: context.value.cart, store: context.value.store }) : context;
  }

  /** A barcode from the camera: a packaged product, or an in-store scale label. */
  async scan(sessionId: SessionId, rawBarcode: string): Promise<AppResult<Cart>> {
    return this.change(sessionId, async (cart, store) => {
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
              Math.round((label.value.value * 1000) / product.pricing.pricePerKg.centavos);
        return mapCart(cart.addWeighed(product, grams));
      }

      const product = await this.deps.repos.catalog.findByBarcode(store.id, barcode);
      if (!product) return err('product-not-found');
      return mapCart(cart.addUnits(product));
    });
  }

  async setQuantity(sessionId: SessionId, lineKey: string, quantity: number): Promise<AppResult<Cart>> {
    return this.change(sessionId, async (cart) => mapCart(cart.setQuantity(lineKey, quantity)));
  }

  async remove(sessionId: SessionId, lineKey: string): Promise<AppResult<Cart>> {
    return this.change(sessionId, async (cart) => mapCart(cart.removeLine(lineKey)));
  }

  private async change(
    sessionId: SessionId,
    apply: (cart: Cart, store: StoreProfile) => Promise<AppResult<Cart>>,
  ): Promise<AppResult<Cart>> {
    const context = await loadShopperContext(this.deps, sessionId);
    if (!context.ok) return context;
    const changed = await apply(context.value.cart, context.value.store);
    if (changed.ok) await this.deps.repos.carts.save(changed.value);
    return changed;
  }
}

const mapCart = (result: Result<Cart, CartError>): AppResult<Cart> =>
  result.ok ? result : err(CART_ERRORS[result.error]);
