import type { Barcode } from '../barcode/barcode.js';
import type { Money } from '../money/money.js';
import type { MerchantId, ProductId, StoreId } from '../shared/ids.js';
import type { TaxProfile } from '../invoicing/tax-profile.js';
import { err, ok, type Result } from '../shared/result.js';

/** Sold by the piece, or by weight (fruits and vegetables) with a price per kilogram. */
export type Pricing =
  | { readonly kind: 'unit'; readonly price: Money }
  | { readonly kind: 'weighted'; readonly pricePerKg: Money; readonly itemCode: string };

export interface Product {
  readonly id: ProductId;
  readonly storeId: StoreId;
  readonly name: string;
  /** Present for packaged products; weighed products are identified by `itemCode` instead. */
  readonly barcode: Barcode | null;
  readonly pricing: Pricing;
  /**
   * Whether a basket containing this product gets a quick check at the exit even when the random
   * draw says no. The store flags what is worth losing (alcohol, electronics, the expensive
   * staples); a *targeted* check costs one bag, not every bag.
   */
  readonly requiresCheck: boolean;
  /**
   * Tax data confirmed by the merchant for CFDI (#123). Absent until confirmed, and absent in
   * snapshots stored before invoicing existed: such a product can be sold but not invoiced.
   */
  readonly tax?: TaxProfile;
  /** Who confirmed `tax` and when (#135). Absent for data that came from a seed or an import. */
  readonly taxConfirmation?: TaxConfirmation;
  /**
   * When the merchant removed the product (#386), if they did. Soft delete: history keeps
   * resolving the product by id, but it is hidden from scanning and listing. Loading its barcode
   * again reactivates it.
   */
  readonly removedAt?: Date;
}

export interface TaxConfirmation {
  readonly by: MerchantId;
  readonly at: Date;
}

export type ProductError = 'empty-name' | 'zero-price' | 'missing-barcode' | 'invalid-item-code';

export interface ProductProps {
  readonly id: ProductId;
  readonly storeId: StoreId;
  readonly name: string;
  readonly barcode: Barcode | null;
  readonly pricing: Pricing;
  /** Defaults to `false`: most products are not worth a manual count. */
  readonly requiresCheck?: boolean;
  /** Merchant-confirmed tax data; see `createTaxProfile`. */
  readonly tax?: TaxProfile;
}

/** Validates and creates a product. Prices of zero are rejected: every item must be paid for. */
export function createProduct(props: ProductProps): Result<Product, ProductError> {
  const name = props.name.trim();
  if (name.length === 0) return err('empty-name');

  if (props.pricing.kind === 'unit') {
    if (props.pricing.price.isZero()) return err('zero-price');
    if (props.barcode === null) return err('missing-barcode');
  } else {
    if (props.pricing.pricePerKg.isZero()) return err('zero-price');
    if (!/^\d{5}$/.test(props.pricing.itemCode)) return err('invalid-item-code');
  }

  const { tax, ...rest } = props;
  const product: Product = { ...rest, name, requiresCheck: props.requiresCheck ?? false };
  return ok(tax ? { ...product, tax } : product);
}

/**
 * Records the merchant's confirmation of a product's tax data (#135). Validate the data with
 * `createTaxProfile` first; this only stamps who confirmed it and when. Lines already sold keep
 * the data they were sold with (#141).
 */
export function confirmProductTax(product: Product, tax: TaxProfile, by: MerchantId, at: Date): Product {
  return { ...product, tax, taxConfirmation: { by, at } };
}

/** Whether a product can appear on a CFDI: it needs merchant-confirmed tax data. */
export function isInvoiceable(product: Product): boolean {
  return product.tax !== undefined;
}

/**
 * Removes a product from the store's catalog (#386). Soft delete: the product stays so past
 * carts, receipts and metrics keep resolving it by id; scanning and listing skip it.
 */
export function removeProduct(product: Product, at: Date): Product {
  return { ...product, removedAt: at };
}

/** Whether a product was soft-deleted and must stay out of scanning and listing (#386). */
export function isRemoved(product: Product): boolean {
  return product.removedAt !== undefined;
}
