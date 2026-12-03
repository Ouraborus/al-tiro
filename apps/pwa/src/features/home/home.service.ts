import type { DemoStoreDto } from '@al-tiro/contracts';
import { apiError, type AppError } from '../../app/errors';
import type { AppServices } from '../../app/composition-root';

/** What the landing page learned about the demonstration stores. */
export type DemoStoresResult =
  | { readonly ok: true; readonly stores: readonly DemoStoreDto[] }
  | { readonly ok: false; readonly error: AppError };

/** The landing page's use of the app services. No DOM. */
export class HomeService {
  constructor(private readonly services: AppServices) {}

  /**
   * The demonstration stores the deployment offers. A failure is reported instead of hidden:
   * the page still tells the shopper to scan the store's QR, and the list can be retried.
   */
  async demoStores(): Promise<DemoStoresResult> {
    const result = await this.services.api.listDemoStores();
    if (result.ok) return { ok: true, stores: result.value.stores };
    return { ok: false, error: apiError(result.error, result.status, result) };
  }
}
