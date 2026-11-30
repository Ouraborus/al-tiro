import type { Barcode } from '../barcode/barcode.js';
import type { Money } from '../money/money.js';
import type { ProductId, StoreId } from '../shared/ids.js';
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
}

export type ProductError = 'empty-name' | 'zero-price' | 'missing-barcode' | 'invalid-item-code';

export interface ProductProps {
  readonly id: ProductId;
  readonly storeId: StoreId;
  readonly name: string;
  readonly barcode: Barcode | null;
  readonly pricing: Pricing;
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

  return ok({ ...props, name });
}
