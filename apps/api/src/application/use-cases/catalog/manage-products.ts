import {
  Barcode,
  createProduct,
  err,
  ok,
  productId,
  type MerchantId,
  type Money,
  type Product,
  type ProductError,
  type Result,
  type StoreId,
} from '@al-tiro/domain';
import type { CatalogRepository } from '../../ports/repositories/catalog-repository.js';
import type { StoreRepository } from '../../ports/repositories/store-repository.js';
import { findOwnedStore } from '../merchant/store-access.js';

export type FindMerchantProductByBarcodeError = 'store-not-found' | 'invalid-barcode';

export interface FindMerchantProductByBarcodeDependencies {
  readonly stores: StoreRepository;
  readonly catalog: CatalogRepository;
}

/**
 * The store's product for an exact barcode (#333), or `null` when nobody loaded it yet: the
 * seller screen reads it before deciding between "update the price" and "new product". The store
 * must belong to the signed-in merchant; another merchant's store answers `store-not-found`,
 * exactly like an unknown id.
 */
export class FindMerchantProductByBarcode {
  constructor(private readonly deps: FindMerchantProductByBarcodeDependencies) {}

  async execute(input: {
    readonly merchantId: MerchantId;
    readonly storeId: StoreId;
    readonly barcode: string;
  }): Promise<Result<Product | null, FindMerchantProductByBarcodeError>> {
    const owned = await findOwnedStore(this.deps.stores, input.merchantId, input.storeId);
    if (!owned.ok) return owned;
    const barcode = Barcode.parse(input.barcode);
    if (!barcode.ok) return err('invalid-barcode');
    return ok(await this.deps.catalog.findByBarcode(input.storeId, barcode.value));
  }
}

export type SaveMerchantProductByBarcodeError =
  | 'store-not-found'
  | 'invalid-barcode'
  | ProductError
  /** `duplicate-barcode` after the lookup: only a lost race can reach it, so it is unexpected. */
  | 'internal-error';

export interface SaveMerchantProductByBarcodeDependencies {
  readonly stores: StoreRepository;
  readonly catalog: CatalogRepository;
}

/**
 * Loads or reprices the store's product for one barcode (#333): the seller scans the code, types
 * the name and the real price, and the shopper can scan it right away.
 *
 * - The barcode is validated by the domain (EAN-13/EAN-8/UPC-A with its check digit); an
 *   invalid one answers `invalid-barcode`.
 * - A barcode already on a **unit** product is the same product: its id, barcode, tax data (and
 *   who/when confirmed it) and `requiresCheck` are kept, only the name and the price change.
 *   Weighted products have no barcode, so one can never hold this code.
 * - A new barcode gets a deterministic id (`<storeId>-bc-<barcode>`), so a retry of the same load
 *   is not a duplicate: `PUT` is idempotent by barcode.
 * - No tax data is invented: a new product shows up in the existing "missing tax" list, which is
 *   what the merchant still has to complete for CFDI.
 *
 * Carts already holding the product keep their line prices (lines are snapshots); only new scans
 * use the new price. When a product-write MCP tool arrives it must call this same use case.
 */
export class SaveMerchantProductByBarcode {
  constructor(private readonly deps: SaveMerchantProductByBarcodeDependencies) {}

  async execute(input: {
    readonly merchantId: MerchantId;
    readonly storeId: StoreId;
    readonly barcode: string;
    readonly name: string;
    readonly price: Money;
  }): Promise<Result<{ product: Product; created: boolean }, SaveMerchantProductByBarcodeError>> {
    const owned = await findOwnedStore(this.deps.stores, input.merchantId, input.storeId);
    if (!owned.ok) return owned;
    const barcode = Barcode.parse(input.barcode);
    if (!barcode.ok) return err('invalid-barcode');

    const existing = await this.deps.catalog.findByBarcode(input.storeId, barcode.value);
    const unit =
      existing !== null && existing.pricing.kind === 'unit'
        ? this.reprice(existing, input.storeId, input.name, input.price)
        : this.createNew(input.storeId, barcode.value, input.name, input.price);
    if (!unit.ok) return unit;

    const saved = await this.deps.catalog.save(unit.value.product);
    if (!saved.ok) {
      // The lookup above already established the barcode is free (or owned by this id): reaching
      // this is the documented race with another load, never a second product for the same code.
      return err('internal-error');
    }
    return ok(unit.value);
  }

  /** The same product, relabelled and repriced: identity, tax data and `requiresCheck` stay. */
  private reprice(
    existing: Product,
    storeId: StoreId,
    name: string,
    price: Money,
  ): Result<{ product: Product; created: boolean }, ProductError> {
    const rebuilt = createProduct({
      id: existing.id,
      storeId,
      name,
      barcode: existing.barcode,
      pricing: { kind: 'unit', price },
      requiresCheck: existing.requiresCheck,
      ...(existing.tax ? { tax: existing.tax } : {}),
    });
    if (!rebuilt.ok) return rebuilt;
    // `createProduct` does not take the audit stamp; a repriced product keeps who/when
    // confirmed its tax data instead of silently dropping the CFDI trail (#135).
    return ok({
      product: existing.taxConfirmation
        ? { ...rebuilt.value, taxConfirmation: existing.taxConfirmation }
        : rebuilt.value,
      created: false,
    });
  }

  /** A product the store did not have: no tax data, and a deterministic id for the barcode. */
  private createNew(
    storeId: StoreId,
    barcode: Barcode,
    name: string,
    price: Money,
  ): Result<{ product: Product; created: boolean }, ProductError> {
    const created = createProduct({
      id: productId(`${storeId}-bc-${barcode.value}`),
      storeId,
      name,
      barcode,
      pricing: { kind: 'unit', price },
      requiresCheck: false,
    });
    return created.ok ? ok({ product: created.value, created: true }) : created;
  }
}
