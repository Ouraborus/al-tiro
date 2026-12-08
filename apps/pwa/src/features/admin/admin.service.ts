import type { AdminOverviewDto } from '@al-tiro/contracts';
import { apiError, type AppError } from '../../app/errors';
import type { AppServices } from '../../app/composition-root';
import { clearMerchantState } from '../../services/merchant-state';
import { isSessionInvalid } from '../../services/merchant-session';

export type OverviewResult =
  | { readonly ok: true; readonly overview: AdminOverviewDto }
  /** The API rejected the account session: the screen sends the admin back to sign in. */
  | { readonly ok: false; readonly error: 'session' }
  | { readonly ok: false; readonly error: 'failed'; readonly failure: AppError };

/**
 * Reads the read-only platform overview from the API (ADR-0020).
 *
 * The screen never computes or caches a platform number itself: totals, per-store rows and
 * account counts all come from one `GET /v1/admin/overview` over the API's default window. The
 * API validates the account role on every call; a rejected session clears the local hint so the
 * next visit starts at the unified sign-in instead of retrying a dead cookie.
 */
export class AdminService {
  constructor(private readonly services: AppServices) {}

  async overview(): Promise<OverviewResult> {
    const result = await this.services.adminApi.overview();
    if (!result.ok) {
      if (isSessionInvalid(result.error)) {
        clearMerchantState(this.services);
        return { ok: false, error: 'session' };
      }
      return { ok: false, error: 'failed', failure: apiError(result.error, result.status, result) };
    }
    return { ok: true, overview: result.value };
  }
}
