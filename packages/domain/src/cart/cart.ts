import type { Product } from '../catalog/product.js';
import type { TaxProfile } from '../invoicing/tax-profile.js';
import { MAX_GRAMS, Money } from '../money/money.js';
import type { CartId, ProductId, SessionId, StoreId } from '../shared/ids.js';
import { err, ok, type Result } from '../shared/result.js';

/**
 * A line of the basket. `tax` is the product's merchant-confirmed tax data at the moment it was
 * added (#141), so an invoice uses the rate in force at the sale even if the catalog changes later.
 * Absent when the product had none, and on lines stored before #141 (callers then fall back to the
 * catalog's current data).
 */
export type CartLine =
  | {
      readonly kind: 'unit';
      readonly key: string;
      readonly productId: ProductId;
      readonly name: string;
      readonly unitPrice: Money;
      readonly quantity: number;
      readonly total: Money;
      readonly tax?: TaxProfile;
    }
  | {
      readonly kind: 'weighed';
      readonly key: string;
      readonly productId: ProductId;
      readonly name: string;
      readonly pricePerKg: Money;
      readonly grams: number;
      readonly total: Money;
      readonly tax?: TaxProfile;
    };

export type CartStatus = 'open' | 'locked';

/**
 * How many applied scan ids a cart remembers for retry dedupe (#183). A retry arrives within
 * seconds or minutes of the original scan, so a small recent window is enough; capping keeps
 * the JSON snapshot bounded for very long baskets.
 */
export const MAX_REMEMBERED_SCANS = 50;

export type CartError =
  | 'cart-locked'
  | 'product-from-another-store'
  | 'invalid-quantity'
  | 'invalid-weight'
  | 'wrong-pricing-kind'
  | 'line-not-found'
  | 'empty-cart';

export interface CartSnapshot {
  readonly id: CartId;
  readonly storeId: StoreId;
  readonly sessionId: SessionId;
  readonly lines: readonly CartLine[];
  readonly status: CartStatus;
  /** Last weighed-line sequence used, so line keys are never reused. */
  readonly weighedSequence: number;
  /** Monotonic write version (#175): a save must state the version it loaded. */
  readonly version?: number;
  /**
   * Client-generated ids of the scans already applied, newest last (#183). A retried request
   * with a remembered id returns the cart instead of adding the product again. Absent in
   * snapshots written before #183.
   */
  readonly appliedScans?: readonly string[];
}

export interface OpenCartProps {
  readonly id: CartId;
  readonly storeId: StoreId;
  readonly sessionId: SessionId;
}

/**
 * The shopper's basket. Immutable aggregate: every change returns a new `Cart`.
 *
 * There is deliberately no limit on how many items a cart holds: Al Tiro replaces the till, not
 * the express lane. Loss prevention is the job of the risk-based exit check (`AuditPolicy`, #21),
 * not of a cap that would push big baskets back to the cashier.
 *
 * Invariants:
 * - only products of the cart's store can be added;
 * - a locked cart (checkout in progress) cannot change.
 */
export class Cart {
  private constructor(
    readonly id: CartId,
    readonly storeId: StoreId,
    readonly sessionId: SessionId,
    readonly lines: readonly CartLine[],
    readonly status: CartStatus,
    private readonly weighedSequence: number,
    private readonly appliedScans: readonly string[] = [],
    private readonly versionState = 0,
  ) {}

  static open({ id, storeId, sessionId }: OpenCartProps): Cart {
    return new Cart(id, storeId, sessionId, [], 'open', 0);
  }

  /**
   * Rebuilds a cart from persistence. Trusts the snapshot (written by `toSnapshot`). Snapshots
   * written before the item limit was removed still carry a `rules` field; it is ignored.
   */
  static restore(s: CartSnapshot): Cart {
    return new Cart(
      s.id,
      s.storeId,
      s.sessionId,
      s.lines,
      s.status,
      s.weighedSequence,
      s.appliedScans ?? [],
      s.version ?? 0,
    );
  }

  toSnapshot(): CartSnapshot {
    return {
      id: this.id,
      storeId: this.storeId,
      sessionId: this.sessionId,
      lines: this.lines,
      status: this.status,
      weighedSequence: this.weighedSequence,
      version: this.version,
      ...(this.appliedScans.length > 0 ? { appliedScans: this.appliedScans } : {}),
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

  /** The write version loaded with this snapshot; a versioned save must pass it back (#175). */
  get version(): number {
    return this.versionState;
  }

  /** Whether this scan id was already applied to this cart (a retried request is a no-op). */
  hasAppliedScan(scanId: string): boolean {
    return this.appliedScans.includes(scanId);
  }

  /**
   * Remembers that `scanId` was applied, so a retry with the same id returns this cart instead
   * of adding the product again (#183). Keeps only the most recent ids.
   */
  recordScan(scanId: string): Cart {
    if (this.hasAppliedScan(scanId)) return this;
    return this.with({ appliedScans: [...this.appliedScans, scanId].slice(-MAX_REMEMBERED_SCANS) });
  }

  addUnits(product: Product, quantity = 1): Result<Cart, CartError> {
    const guard = this.guardChange(product);
    if (guard) return err(guard);
    if (product.pricing.kind !== 'unit') return err('wrong-pricing-kind');
    if (!isPositiveInteger(quantity)) return err('invalid-quantity');

    const existing = this.lines.find((line) => line.kind === 'unit' && line.productId === product.id);
    const newQuantity = (existing?.kind === 'unit' ? existing.quantity : 0) + quantity;

    const line: CartLine = {
      kind: 'unit',
      key: product.id,
      productId: product.id,
      name: product.name,
      unitPrice: product.pricing.price,
      quantity: newQuantity,
      total: product.pricing.price.times(newQuantity),
      ...taxOf(product),
    };
    const lines = existing
      ? this.lines.map((l) => (l.key === existing.key ? line : l))
      : [...this.lines, line];
    return ok(this.with({ lines }));
  }

  /** Each weighing is its own line (two bags of apples are two lines). */
  addWeighed(product: Product, grams: number): Result<Cart, CartError> {
    const guard = this.guardChange(product);
    if (guard) return err(guard);
    if (product.pricing.kind !== 'weighted') return err('wrong-pricing-kind');
    if (!isPositiveInteger(grams) || grams > MAX_GRAMS) return err('invalid-weight');

    const sequence = this.weighedSequence + 1;
    const line: CartLine = {
      kind: 'weighed',
      key: `${product.id}#${sequence}`,
      productId: product.id,
      name: product.name,
      pricePerKg: product.pricing.pricePerKg,
      grams,
      total: product.pricing.pricePerKg.forGrams(grams),
      ...taxOf(product),
    };
    return ok(this.with({ lines: [...this.lines, line], weighedSequence: sequence }));
  }

  /** Sets the quantity of a unit line. Zero removes the line. */
  setQuantity(lineKey: string, quantity: number): Result<Cart, CartError> {
    if (this.status === 'locked') return err('cart-locked');
    if (!Number.isInteger(quantity) || quantity < 0) return err('invalid-quantity');

    const line = this.lines.find((l) => l.key === lineKey);
    if (!line) return err('line-not-found');
    if (line.kind !== 'unit') return err('wrong-pricing-kind');
    if (quantity === 0) return this.removeLine(lineKey);

    const updated: CartLine = { ...line, quantity, total: line.unitPrice.times(quantity) };
    return ok(this.with({ lines: this.lines.map((l) => (l.key === lineKey ? updated : l)) }));
  }

  removeLine(lineKey: string): Result<Cart, CartError> {
    if (this.status === 'locked') return err('cart-locked');
    if (!this.lines.some((l) => l.key === lineKey)) return err('line-not-found');
    return ok(this.with({ lines: this.lines.filter((l) => l.key !== lineKey) }));
  }

  /** Freezes the cart while a checkout is in progress. */
  lock(): Result<Cart, CartError> {
    if (this.status === 'locked') return err('cart-locked');
    if (this.isEmpty) return err('empty-cart');
    return ok(
      new Cart(
        this.id,
        this.storeId,
        this.sessionId,
        this.lines,
        'locked',
        this.weighedSequence,
        this.appliedScans,
        this.versionState + 1,
      ),
    );
  }

  /** Reopens the cart after a payment request expired or failed, so the shopper can edit or retry. */
  unlock(): Cart {
    return new Cart(
      this.id,
      this.storeId,
      this.sessionId,
      this.lines,
      'open',
      this.weighedSequence,
      this.appliedScans,
      this.versionState + 1,
    );
  }

  private guardChange(product: Product): CartError | null {
    if (this.status === 'locked') return 'cart-locked';
    if (product.storeId !== this.storeId) return 'product-from-another-store';
    return null;
  }

  private with(changes: {
    readonly lines?: readonly CartLine[];
    readonly weighedSequence?: number;
    readonly appliedScans?: readonly string[];
  }): Cart {
    return new Cart(
      this.id,
      this.storeId,
      this.sessionId,
      changes.lines ?? this.lines,
      this.status,
      changes.weighedSequence ?? this.weighedSequence,
      changes.appliedScans ?? this.appliedScans,
      this.versionState + 1,
    );
  }
}

/** Copies the product's tax data onto a line only when it has some, so lines without it stay as before. */
const taxOf = (product: Product): { tax?: TaxProfile } => (product.tax ? { tax: product.tax } : {});

const isPositiveInteger = (n: number): boolean => Number.isInteger(n) && n > 0;
