import type { Barcode, Product, ProductId, Result, StoreId } from '@al-tiro/domain';

export type CatalogSaveError = 'duplicate-barcode' | 'duplicate-item-code';

/**
 * Port: a store's product catalog. Lookups are always scoped by store (multi-tenancy).
 * Within a store, a barcode or a scale item code identifies at most one product.
 */
export interface CatalogRepository {
  findById(id: ProductId): Promise<Product | null>;
  findByBarcode(storeId: StoreId, barcode: Barcode): Promise<Product | null>;
  findByItemCode(storeId: StoreId, itemCode: string): Promise<Product | null>;
  /** All products of a store, sorted by name. */
  listByStore(storeId: StoreId): Promise<readonly Product[]>;
  /** Inserts or replaces by id. */
  save(product: Product): Promise<Result<void, CatalogSaveError>>;
}
