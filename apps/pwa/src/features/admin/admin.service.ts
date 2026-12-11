import type { AdminAccountsDto, AdminOverviewDto, ArchivedStoreDto } from '@al-tiro/contracts';
import { apiError, type AppError } from '../../app/errors';
import type { AppServices } from '../../app/composition-root';
import { clearMerchantState } from '../../services/merchant-state';
import { isSessionInvalid } from '../../services/merchant-session';

export type OverviewResult =
  | { readonly ok: true; readonly overview: AdminOverviewDto }
  /** The API rejected the account session: the screen sends the admin back to sign in. */
  | { readonly ok: false; readonly error: 'session' }
  | { readonly ok: false; readonly error: 'failed'; readonly failure: AppError };

export type AccountsResult =
  | { readonly ok: true; readonly accounts: AdminAccountsDto }
  | { readonly ok: false; readonly error: 'session' }
  | { readonly ok: false; readonly error: 'failed'; readonly failure: AppError };

/**
 * Reads the read-only admin side of the API (ADR-0020, #344).
 *
 * The screen never computes or caches a platform number itself: totals, per-store rows and
 * account counts all come from one `GET /v1/admin/overview` over the API's default window; the
 * account directory (sellers with their stores, reviewers with their employer) comes from one
 * `GET /v1/admin/accounts`. The API validates the account role on every call; a rejected session
 * clears the local hint so the next visit starts at the unified sign-in instead of retrying a
 * dead cookie.
 */
export class AdminService {
  constructor(private readonly services: AppServices) {}

  async overview(): Promise<OverviewResult> {
    const result = await this.services.adminApi.overview();
    if (!result.ok) return this.failure(result);
    return { ok: true, overview: result.value };
  }

  async accounts(): Promise<AccountsResult> {
    const result = await this.services.adminApi.accounts();
    if (!result.ok) return this.failure(result);
    return { ok: true, accounts: result.value };
  }

  /** Archives a store for support (#385). The reason is checked by the API (3 to 200 chars). */
  async archiveStore(
    storeId: string,
    reason: string,
  ): Promise<
    | { readonly ok: true; readonly archived: ArchivedStoreDto }
    | { readonly ok: false; readonly error: 'session' }
    | { readonly ok: false; readonly error: 'failed'; readonly failure: AppError }
  > {
    const result = await this.services.adminApi.archiveStore(storeId, reason);
    if (!result.ok) return this.failure(result);
    return { ok: true, archived: result.value };
  }

  /** The one place that decides between "sign in again" and "show the shared error state". */
  private failure(result: {
    readonly ok: false;
    readonly error: Parameters<typeof apiError>[0];
    readonly status: number;
    readonly requestId?: string | null;
    readonly retryAfterSeconds?: number | null;
  }):
    | { readonly ok: false; readonly error: 'session' }
    | { readonly ok: false; readonly error: 'failed'; readonly failure: AppError } {
    if (isSessionInvalid(result.error)) {
      clearMerchantState(this.services);
      return { ok: false, error: 'session' };
    }
    return { ok: false, error: 'failed', failure: apiError(result.error, result.status, result) };
  }
}
