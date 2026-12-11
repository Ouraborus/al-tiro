import type { Barcode, Product, ProductId, Result, StoreId } from '@al-tiro/domain';

export type CatalogSaveError = 'duplicate-barcode' | 'duplicate-item-code';

/**
 * Port: a store's product catalog. Lookups are always scoped by store (multi-tenancy).
 * Within a store, a barcode or a scale item code identifies at most one product.
 */
export interface CatalogRepository {
  /** Still returns a removed product: past carts, receipts and metrics resolve by id. */
  findById(id: ProductId): Promise<Product | null>;
  /**
   * The live product for a barcode. Removed products are hidden unless `includeRemoved` is set,
   * which only the save use case does to reactivate a product the merchant loads again (#386).
   */
  findByBarcode(
    storeId: StoreId,
    barcode: Barcode,
    options?: { readonly includeRemoved?: boolean },
  ): Promise<Product | null>;
  /** Always hides removed products: this is a scanning path. */
  findByItemCode(storeId: StoreId, itemCode: string): Promise<Product | null>;
  /** All live products of a store, sorted by name. Removed products are excluded. */
  listByStore(storeId: StoreId): Promise<readonly Product[]>;
  /** Inserts or replaces by id. */
  save(product: Product): Promise<Result<void, CatalogSaveError>>;
}
