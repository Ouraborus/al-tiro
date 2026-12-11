import {
  err,
  isRemoved,
  ok,
  type Barcode,
  type Product,
  type ProductId,
  type Result,
  type StoreId,
} from '@al-tiro/domain';
import type {
  CatalogRepository,
  CatalogSaveError,
} from '../../../application/ports/repositories/catalog-repository.js';

export class InMemoryCatalogRepository implements CatalogRepository {
  private readonly products = new Map<ProductId, Product>();

  async findById(id: ProductId): Promise<Product | null> {
    return this.products.get(id) ?? null;
  }

  async findByBarcode(
    storeId: StoreId,
    barcode: Barcode,
    options?: { readonly includeRemoved?: boolean },
  ): Promise<Product | null> {
    return this.find(
      (p) =>
        p.storeId === storeId &&
        p.barcode?.value === barcode.value &&
        (options?.includeRemoved === true || !isRemoved(p)),
    );
  }

  async findByItemCode(storeId: StoreId, itemCode: string): Promise<Product | null> {
    return this.find((p) => p.storeId === storeId && itemCodeOf(p) === itemCode && !isRemoved(p));
  }

  async listByStore(storeId: StoreId): Promise<readonly Product[]> {
    return [...this.products.values()]
      .filter((p) => p.storeId === storeId && !isRemoved(p))
      .sort((a, b) => a.name.localeCompare(b.name, 'es-MX'));
  }

  async save(product: Product): Promise<Result<void, CatalogSaveError>> {
    const clash = (predicate: (p: Product) => boolean) =>
      [...this.products.values()].some(
        (p) => p.id !== product.id && p.storeId === product.storeId && predicate(p),
      );

    if (product.barcode && clash((p) => p.barcode?.value === product.barcode?.value))
      return err('duplicate-barcode');
    const code = itemCodeOf(product);
    if (code && clash((p) => itemCodeOf(p) === code)) return err('duplicate-item-code');

    this.products.set(product.id, product);
    return ok(undefined);
  }

  private find(predicate: (p: Product) => boolean): Product | null {
    for (const product of this.products.values()) if (predicate(product)) return product;
    return null;
  }
}

const itemCodeOf = (p: Product): string | null => (p.pricing.kind === 'weighted' ? p.pricing.itemCode : null);
