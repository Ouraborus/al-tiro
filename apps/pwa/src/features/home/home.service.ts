import type { StoreDirectoryEntryDto } from '@al-tiro/contracts';
import { apiError, type AppError } from '../../app/errors';
import type { AppServices } from '../../app/composition-root';

/** What the landing page learned about the buyer's store directory (#341). */
export type StoreDirectoryResult =
  | { readonly ok: true; readonly stores: readonly StoreDirectoryEntryDto[] }
  | { readonly ok: false; readonly error: AppError };

/** The landing page's use of the app services. No DOM. */
export class HomeService {
  constructor(private readonly services: AppServices) {}

  /**
   * The public directory: every store a buyer can enter. A failure is reported instead of
   * hidden: the page still tells the shopper to scan the store's QR, and the list can be retried.
   */
  async storeDirectory(): Promise<StoreDirectoryResult> {
    const result = await this.services.api.listStoreDirectory();
    if (result.ok) return { ok: true, stores: result.value.stores };
    return { ok: false, error: apiError(result.error, result.status, result) };
  }
}
