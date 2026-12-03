import {
  confirmProductTax,
  createTaxProfile,
  err,
  ok,
  type MerchantId,
  type Product,
  type ProductId,
  type Result,
  type StoreId,
  type TaxProfileError,
} from '@al-tiro/domain';
import type { Clock } from '../../ports/clock.js';
import type { CatalogRepository } from '../../ports/repositories/catalog-repository.js';
import type { StoreRepository } from '../../ports/repositories/store-repository.js';
import { findOwnedStore } from '../merchant/store-access.js';

export interface MerchantProductList {
  readonly products: readonly Product[];
  /** Products of the store without tax data, whatever the filter. */
  readonly missingTax: number;
}

export interface ListMerchantProductsDependencies {
  readonly stores: StoreRepository;
  readonly catalog: CatalogRepository;
}

/**
 * The store's catalog for its owner, with tax data (#135). `missingTaxOnly` keeps the products
 * that cannot be invoiced yet, which is what the merchant has to fix.
 */
export class ListMerchantProducts {
  constructor(private readonly deps: ListMerchantProductsDependencies) {}

  async execute(input: {
    readonly merchantId: MerchantId;
    readonly storeId: StoreId;
    readonly missingTaxOnly: boolean;
  }): Promise<Result<MerchantProductList, 'store-not-found'>> {
    const owned = await findOwnedStore(this.deps.stores, input.merchantId, input.storeId);
    if (!owned.ok) return owned;
    const all = await this.deps.catalog.listByStore(input.storeId);
    const missing = all.filter((product) => product.tax === undefined);
    return ok({ products: input.missingTaxOnly ? missing : all, missingTax: missing.length });
  }
}

export type ConfirmProductTaxError = 'store-not-found' | 'product-not-found' | TaxProfileError;

export interface ConfirmProductTaxDependencies {
  readonly stores: StoreRepository;
  readonly catalog: CatalogRepository;
  readonly clock: Clock;
}

/**
 * The merchant confirms a product's tax data (#135): validated by `createTaxProfile`, stamped
 * with who and when. Sales already made keep the data they were sold with (#141).
 */
export class ConfirmProductTax {
  constructor(private readonly deps: ConfirmProductTaxDependencies) {}

  async execute(input: {
    readonly merchantId: MerchantId;
    readonly storeId: StoreId;
    readonly productId: ProductId;
    readonly productKey: string;
    readonly unitKey: string;
    readonly iva: string;
  }): Promise<Result<Product, ConfirmProductTaxError>> {
    const owned = await findOwnedStore(this.deps.stores, input.merchantId, input.storeId);
    if (!owned.ok) return owned;
    const product = await this.deps.catalog.findById(input.productId);
    // Another store's product answers exactly like an unknown one.
    if (!product || product.storeId !== input.storeId) return err('product-not-found');
    const tax = createTaxProfile(input);
    if (!tax.ok) return tax;

    const confirmed = confirmProductTax(product, tax.value, input.merchantId, this.deps.clock.now());
    const saved = await this.deps.catalog.save(confirmed);
    // Only the tax data changed, so barcode and item code cannot collide with another product.
    if (!saved.ok) throw new Error(`Catalog refused a tax-only update: ${saved.error}`);
    return ok(confirmed);
  }
}
