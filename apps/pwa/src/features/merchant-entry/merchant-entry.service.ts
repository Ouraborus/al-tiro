import type { MerchantStoreDto } from '@al-tiro/contracts';
import { apiError, appError, type AppError } from '../../app/errors';
import type { AppServices } from '../../app/composition-root';
import { clearMerchantState } from '../../services/merchant-state';
import { isSessionInvalid } from '../../services/merchant-session';

/** What the read-only entry preview needs: one of the seller's own stores, or the reason it failed. */
export type MerchantEntryState =
  | { readonly kind: 'ready'; readonly store: MerchantStoreDto }
  /** The account session is gone: the view sends the seller to the one login. */
  | { readonly kind: 'session' }
  | { readonly kind: 'error'; readonly error: AppError };

/**
 * Resolves the store behind `/alta/tienda/:storeId/entrada`. The API scopes `listStores` to the
 * signed-in seller, so an id that is not theirs is simply absent: the preview never fetches a
 * store by id and never trusts the address. No shopper session is started: this is a preview.
 */
export class MerchantEntryService {
  constructor(private readonly services: AppServices) {}

  async load(storeId: string): Promise<MerchantEntryState> {
    const result = await this.services.merchantApi.listStores();
    if (!result.ok) {
      // A dead cookie cannot list stores: clear the shared-device traces and re-authenticate.
      if (isSessionInvalid(result.error)) {
        clearMerchantState(this.services);
        return { kind: 'session' };
      }
      return { kind: 'error', error: apiError(result.error, result.status, result) };
    }
    const store = result.value.stores.find((candidate) => candidate.id === storeId);
    // A store that is not in the caller's list is either gone or someone else's: same answer.
    if (!store) return { kind: 'error', error: appError({ kind: 'not-found', code: 'store-not-found' }) };
    return { kind: 'ready', store };
  }
}
