import type { MerchantProductDto, MerchantStoreDto } from '@al-tiro/contracts';
import { apiError, type AppError } from '../../app/errors';
import type { AppServices } from '../../app/composition-root';
import { clearMerchantState } from '../../services/merchant-state';
import { isSessionInvalid } from '../../services/merchant-session';
import type { ParsedPrice } from './merchant-products-state';

export type ListStoresResult =
  | { readonly ok: true; readonly stores: readonly MerchantStoreDto[] }
  | { readonly ok: false; readonly error: 'session' }
  | { readonly ok: false; readonly error: 'failed'; readonly failure: AppError };

export type ListProductsResult =
  | {
      readonly ok: true;
      readonly products: readonly MerchantProductDto[];
      /** Products without tax data, whatever the list shows (they still block invoicing). */
      readonly missingTax: number;
    }
  | { readonly ok: false; readonly error: 'session' }
  | { readonly ok: false; readonly error: 'failed'; readonly failure: AppError };

export type LookupResult =
  | { readonly kind: 'found'; readonly product: MerchantProductDto }
  | { readonly kind: 'not-found' }
  | { readonly kind: 'invalid-code' }
  | { readonly kind: 'session' }
  | { readonly kind: 'failed'; readonly failure: AppError };

export type SaveResult =
  | { readonly kind: 'saved'; readonly product: MerchantProductDto; readonly created: boolean }
  | { readonly kind: 'session' }
  | { readonly kind: 'failed'; readonly failure: AppError };

export type RemoveResult =
  | { readonly kind: 'removed' }
  | { readonly kind: 'session' }
  | { readonly kind: 'failed'; readonly failure: AppError };

/**
 * The catalog screen's use of the app services (#334): the seller's own stores, a product by its
 * barcode, the full list and the idempotent save. No DOM and no copy: the view decides what to say.
 *
 * The seller never types a store: the list comes from the API and every call is scoped to a store
 * from that list, so a foreign or stale id in the address is ignored instead of trusted.
 */
export class MerchantProductsService {
  constructor(private readonly services: AppServices) {}

  session(): boolean {
    return this.services.merchantSession.load() !== null;
  }

  /** Every store the session owns, oldest first. */
  async listStores(): Promise<ListStoresResult> {
    if (!this.services.merchantSession.load()) return { ok: false, error: 'session' };
    const result = await this.services.merchantApi.listStores();
    if (!result.ok) {
      if (isSessionInvalid(result.error)) {
        clearMerchantState(this.services);
        return { ok: false, error: 'session' };
      }
      return { ok: false, error: 'failed', failure: apiError(result.error, result.status, result) };
    }
    return { ok: true, stores: result.value.stores };
  }

  /** The store id `/panel` used last on this device: a preference, never store data. */
  selectedStoreId(): string | null {
    return this.services.merchantStoreRecord.loadSelectedId();
  }

  rememberStore(storeId: string): void {
    this.services.merchantStoreRecord.saveSelectedId(storeId);
  }

  /** The store's product for one code, or the reason the seller has to keep scanning. */
  async getByBarcode(storeId: string, barcode: string): Promise<LookupResult> {
    if (!this.services.merchantSession.load()) return { kind: 'session' };
    const result = await this.services.merchantApi.getProductByBarcode(storeId, barcode);
    if (!result.ok) {
      if (isSessionInvalid(result.error)) {
        clearMerchantState(this.services);
        return { kind: 'session' };
      }
      if (result.error === 'product-not-found') return { kind: 'not-found' };
      if (result.error === 'invalid-barcode') return { kind: 'invalid-code' };
      return {
        kind: 'failed',
        failure: apiError(result.error, result.status, result),
      };
    }
    return { kind: 'found', product: result.value };
  }

  /** Creates the product or updates its name and price: one `PUT`, idempotent by barcode. */
  async save(
    storeId: string,
    barcode: string,
    name: string,
    price: Extract<ParsedPrice, { readonly ok: true }>,
  ): Promise<SaveResult> {
    if (!this.services.merchantSession.load()) return { kind: 'session' };
    const result = await this.services.merchantApi.saveProductByBarcode(storeId, barcode, {
      name: name.trim(),
      priceCentavos: price.centavos,
    });
    if (!result.ok) {
      if (isSessionInvalid(result.error)) {
        clearMerchantState(this.services);
        return { kind: 'session' };
      }
      return { kind: 'failed', failure: apiError(result.error, result.status, result) };
    }
    // The API answers 201 for a product it created and 200 for one it repriced.
    return { kind: 'saved', product: result.value, created: result.status === 201 };
  }

  /**
   * Removes the product from the store's catalog (#386). Soft delete: past sales keep resolving
   * and saving the same barcode again reactivates it. A product the API already does not have is
   * treated as removed, so a double tap and a retry stay idempotent.
   */
  async remove(storeId: string, barcode: string): Promise<RemoveResult> {
    if (!this.services.merchantSession.load()) return { kind: 'session' };
    const result = await this.services.merchantApi.removeProductByBarcode(storeId, barcode);
    if (!result.ok) {
      if (isSessionInvalid(result.error)) {
        clearMerchantState(this.services);
        return { kind: 'session' };
      }
      if (result.error === 'product-not-found') return { kind: 'removed' };
      return { kind: 'failed', failure: apiError(result.error, result.status, result) };
    }
    return { kind: 'removed' };
  }

  /** Every product of the store, sorted by name by the API. */
  async listProducts(storeId: string): Promise<ListProductsResult> {
    if (!this.services.merchantSession.load()) return { ok: false, error: 'session' };
    const result = await this.services.merchantApi.listProducts(storeId);
    if (!result.ok) {
      if (isSessionInvalid(result.error)) {
        clearMerchantState(this.services);
        return { ok: false, error: 'session' };
      }
      return { ok: false, error: 'failed', failure: apiError(result.error, result.status, result) };
    }
    return { ok: true, products: result.value.products, missingTax: result.value.missingTax };
  }
}
