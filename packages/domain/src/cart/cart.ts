import type { Product } from '../catalog/product.js';
import { MAX_GRAMS, Money } from '../money/money.js';
import type { CartId, ProductId, SessionId, StoreId } from '../shared/ids.js';
import { err, ok, type Result } from '../shared/result.js';

export type CartLine =
  | {
      readonly kind: 'unit';
      readonly key: string;
      readonly productId: ProductId;
      readonly name: string;
      readonly unitPrice: Money;
      readonly quantity: number;
      readonly total: Money;
    }
  | {
      readonly kind: 'weighed';
      readonly key: string;
      readonly productId: ProductId;
      readonly name: string;
      readonly pricePerKg: Money;
      readonly grams: number;
      readonly total: Money;
    };

export interface CartRules {
  /** Quick-lane limit: maximum items (units + weighed lines) a self-checkout cart may hold. */
  readonly maxItems: number;
}

export const DEFAULT_CART_RULES: CartRules = { maxItems: 10 };

export type CartStatus = 'open' | 'locked';

export type CartError =
  | 'cart-locked'
  | 'product-from-another-store'
  | 'quick-lane-limit-exceeded'
  | 'invalid-quantity'
  | 'invalid-weight'
  | 'wrong-pricing-kind'
  | 'line-not-found'
  | 'empty-cart';

export interface CartSnapshot {
  readonly id: CartId;
  readonly storeId: StoreId;
  readonly sessionId: SessionId;
  readonly rules: CartRules;
  readonly lines: readonly CartLine[];
  readonly status: CartStatus;
  /** Last weighed-line sequence used, so line keys are never reused. */
  readonly weighedSequence: number;
}

export interface OpenCartProps {
  readonly id: CartId;
  readonly storeId: StoreId;
  readonly sessionId: SessionId;
  readonly rules?: CartRules;
}

/**
 * The shopper's basket. Immutable aggregate: every change returns a new `Cart`.
 *
 * Invariants:
 * - only products of the cart's store can be added;
 * - item count never exceeds the quick-lane limit;
 * - a locked cart (checkout in progress) cannot change.
 */
export class Cart {
  private constructor(
    readonly id: CartId,
    readonly storeId: StoreId,
    readonly sessionId: SessionId,
    readonly rules: CartRules,
    readonly lines: readonly CartLine[],
    readonly status: CartStatus,
    private readonly weighedSequence: number,
  ) {}

  static open({ id, storeId, sessionId, rules = DEFAULT_CART_RULES }: OpenCartProps): Cart {
    if (!Number.isInteger(rules.maxItems) || rules.maxItems < 1) {
      throw new Error(`Invalid quick-lane limit ${rules.maxItems}`);
    }
    return new Cart(id, storeId, sessionId, rules, [], 'open', 0);
  }

  /** Rebuilds a cart from persistence. Trusts the snapshot (written by `toSnapshot`). */
  static restore(s: CartSnapshot): Cart {
    return new Cart(s.id, s.storeId, s.sessionId, s.rules, s.lines, s.status, s.weighedSequence);
  }

  toSnapshot(): CartSnapshot {
    return {
      id: this.id,
      storeId: this.storeId,
      sessionId: this.sessionId,
      rules: this.rules,
      lines: this.lines,
      status: this.status,
      weighedSequence: this.weighedSequence,
    };
  }

  /** Units of unit-priced lines plus one per weighed line. */
  get itemCount(): number {
    return this.lines.reduce((count, line) => count + (line.kind === 'unit' ? line.quantity : 1), 0);
  }

  get total(): Money {
    return Money.sum(this.lines.map((line) => line.total));
  }

  get isEmpty(): boolean {
    return this.lines.length === 0;
  }

  addUnits(product: Product, quantity = 1): Result<Cart, CartError> {
    const guard = this.guardChange(product);
    if (guard) return err(guard);
    if (product.pricing.kind !== 'unit') return err('wrong-pricing-kind');
    if (!isPositiveInteger(quantity)) return err('invalid-quantity');

    const existing = this.lines.find((line) => line.kind === 'unit' && line.productId === product.id);
    const newQuantity = (existing?.kind === 'unit' ? existing.quantity : 0) + quantity;
    if (this.itemCount + quantity > this.rules.maxItems) return err('quick-lane-limit-exceeded');

    const line: CartLine = {
      kind: 'unit',
      key: product.id,
      productId: product.id,
      name: product.name,
      unitPrice: product.pricing.price,
      quantity: newQuantity,
      total: product.pricing.price.times(newQuantity),
    };
    const lines = existing
      ? this.lines.map((l) => (l.key === existing.key ? line : l))
      : [...this.lines, line];
    return ok(this.with(lines));
  }

  /** Each weighing is its own line (two bags of apples are two lines). */
  addWeighed(product: Product, grams: number): Result<Cart, CartError> {
    const guard = this.guardChange(product);
    if (guard) return err(guard);
    if (product.pricing.kind !== 'weighted') return err('wrong-pricing-kind');
    if (!isPositiveInteger(grams) || grams > MAX_GRAMS) return err('invalid-weight');
    if (this.itemCount + 1 > this.rules.maxItems) return err('quick-lane-limit-exceeded');

    const sequence = this.weighedSequence + 1;
    const line: CartLine = {
      kind: 'weighed',
      key: `${product.id}#${sequence}`,
      productId: product.id,
      name: product.name,
      pricePerKg: product.pricing.pricePerKg,
      grams,
      total: product.pricing.pricePerKg.forGrams(grams),
    };
    return ok(this.with([...this.lines, line], sequence));
  }

  /** Sets the quantity of a unit line. Zero removes the line. */
  setQuantity(lineKey: string, quantity: number): Result<Cart, CartError> {
    if (this.status === 'locked') return err('cart-locked');
    if (!Number.isInteger(quantity) || quantity < 0) return err('invalid-quantity');

    const line = this.lines.find((l) => l.key === lineKey);
    if (!line) return err('line-not-found');
    if (line.kind !== 'unit') return err('wrong-pricing-kind');
    if (quantity === 0) return this.removeLine(lineKey);
    if (this.itemCount - line.quantity + quantity > this.rules.maxItems)
      return err('quick-lane-limit-exceeded');

    const updated: CartLine = { ...line, quantity, total: line.unitPrice.times(quantity) };
    return ok(this.with(this.lines.map((l) => (l.key === lineKey ? updated : l))));
  }

  removeLine(lineKey: string): Result<Cart, CartError> {
    if (this.status === 'locked') return err('cart-locked');
    if (!this.lines.some((l) => l.key === lineKey)) return err('line-not-found');
    return ok(this.with(this.lines.filter((l) => l.key !== lineKey)));
  }

  /** Freezes the cart while a checkout is in progress. */
  lock(): Result<Cart, CartError> {
    if (this.status === 'locked') return err('cart-locked');
    if (this.isEmpty) return err('empty-cart');
    return ok(
      new Cart(this.id, this.storeId, this.sessionId, this.rules, this.lines, 'locked', this.weighedSequence),
    );
  }

  /** Reopens the cart after a payment request expired or failed, so the shopper can edit or retry. */
  unlock(): Cart {
    return new Cart(
      this.id,
      this.storeId,
      this.sessionId,
      this.rules,
      this.lines,
      'open',
      this.weighedSequence,
    );
  }

  private guardChange(product: Product): CartError | null {
    if (this.status === 'locked') return 'cart-locked';
    if (product.storeId !== this.storeId) return 'product-from-another-store';
    return null;
  }

  private with(lines: readonly CartLine[], weighedSequence = this.weighedSequence): Cart {
    return new Cart(this.id, this.storeId, this.sessionId, this.rules, lines, this.status, weighedSequence);
  }
}

const isPositiveInteger = (n: number): boolean => Number.isInteger(n) && n > 0;
