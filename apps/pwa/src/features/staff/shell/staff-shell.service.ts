import type { StaffReceiptDto, StaffStoreRefDto } from '@al-tiro/contracts';
import { apiError, type AppError } from '../../../app/errors';
import type { AppServices } from '../../../app/composition-root';
import { isSessionInvalid } from '../../../services/merchant-session';
import type { StaffSession } from '../../../services/staff-session';
import { recentDifferencesState, type RecentDifferencesState } from './staff-shell-state';

/**
 * The reviewer's staff home data. Holds no credential: the account session (HttpOnly cookie) is
 * the one credential (ADR-0020), and the store it resolves is kept in `sessionStorage` so a reload
 * does not have to re-read it.
 */
export class StaffShellService {
  constructor(private readonly services: AppServices) {}

  session(): StaffSession | null {
    return this.services.staffSession.load();
  }

  /**
   * The store the current staff screens display (#336): the first assigned one until #339 adds
   * the multi-store selector. `null` when the reviewer has no store yet.
   */
  store(): StaffStoreRefDto | null {
    return this.services.staffSession.store();
  }

  /**
   * The reviewer's store, from the one login (ADR-0020). The account cookie proves the role and
   * names the store; no PIN is typed and no second token is kept.
   *
   * `'session'` means the API rejected the credential (or the account is not a reviewer), so the
   * screen sends the device to `/entrar`. Any other failure is returned as an `AppError`: offline
   * or a 5xx must not sign the reviewer out, it offers a retry in place (#304).
   */
  async provisionFromAccount(): Promise<'ok' | 'session' | AppError> {
    if (this.session()) return 'ok';
    const result = await this.services.staffApi.me();
    if (result.ok) {
      // A reviewer with no assigned store has nothing to verify: reuse the existing retryable
      // error path instead of rendering a staff home with no store (no new copy; #336).
      if (result.value.stores.length === 0) return apiError('store-required', 200);
      this.services.staffSession.save(result.value);
      return 'ok';
    }
    if (isSessionInvalid(result.error) || result.error === 'forbidden') return 'session';
    return apiError(result.error, result.status, result);
  }

  signOut(): void {
    this.services.staffSession.clear();
  }

  /** Recent checks at the store, for the staff home. `null` when there is no session. */
  async summary(): Promise<{ checks: number; mismatches: number } | null> {
    if (!this.session()) return null;
    const result = await this.services.staffApi.getAuditSummary();
    return result.ok ? result.value : null;
  }

  /** The store's latest differences, with the amount behind each one (#85). */
  async differences(): Promise<RecentDifferencesState> {
    if (!this.session()) return { kind: 'unavailable' };
    return recentDifferencesState(await this.services.staffApi.getRecentDifferences());
  }

  /**
   * The receipt behind one difference. `null` means it could not be read (offline, another
   * store's receipt, or a receipt that retention removed); the sheet says so and offers a retry.
   */
  async receipt(receiptId: string): Promise<StaffReceiptDto | null> {
    if (!this.session()) return null;
    const result = await this.services.staffApi.getReceipt(receiptId);
    return result.ok ? result.value : null;
  }
}
