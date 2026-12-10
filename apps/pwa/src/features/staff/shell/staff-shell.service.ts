import type { StaffReceiptDto, StaffStoreRefDto } from '@al-tiro/contracts';
import { apiError, type AppError } from '../../../app/errors';
import type { AppServices } from '../../../app/composition-root';
import { isSessionInvalid } from '../../../services/merchant-session';
import type { StaffSession } from '../../../services/staff-session';
import { recentDifferencesState, type RecentDifferencesState } from './staff-shell-state';

/**
 * The staff home data for a reviewer or a seller (#339). Holds no credential: the account session
 * (HttpOnly cookie) is the one credential (ADR-0020), and the stores it resolves are kept in the
 * session storage so a reload does not have to re-read them.
 */
export class StaffShellService {
  constructor(private readonly services: AppServices) {}

  session(): StaffSession | null {
    return this.services.staffSession.load();
  }

  /** The stores this account may verify in; empty when it has none (#339). */
  stores(): readonly StaffStoreRefDto[] {
    return this.services.staffSession.stores();
  }

  /** The first store of the assignment; `null` without one. */
  store(): StaffStoreRefDto | null {
    return this.services.staffSession.store();
  }

  /** The signed-in account id, the key the store choice is remembered under (#339). */
  accountId(): string | null {
    return this.services.merchantSession.load()?.merchant.id ?? null;
  }

  /** The store this account last chose for the staff lists, when this device remembers one. */
  selectedStoreId(accountId: string): string | null {
    return this.services.staffSession.selectedStoreId(accountId);
  }

  rememberStore(accountId: string, storeId: string): void {
    this.services.staffSession.rememberStore(accountId, storeId);
  }

  /**
   * The account's stores, from the one login (ADR-0020). The account cookie proves the role and
   * names the stores; no PIN is typed and no second token is kept. An account with no store gets
   * the empty staff home, not a failure (#339).
   *
   * `'session'` means the API rejected the credential (or the account is not staff), so the
   * screen sends the device to `/entrar`. Any other failure is returned as an `AppError`: offline
   * or a 5xx must not sign the account out, it offers a retry in place (#304).
   */
  async provisionFromAccount(): Promise<'ok' | 'session' | AppError> {
    if (this.session()) return 'ok';
    const result = await this.services.staffApi.me();
    if (result.ok) {
      this.services.staffSession.save(result.value);
      return 'ok';
    }
    if (isSessionInvalid(result.error) || result.error === 'forbidden') return 'session';
    return apiError(result.error, result.status, result);
  }

  signOut(): void {
    this.services.staffSession.clear();
  }

  /** Recent checks at the chosen store, for the staff home. `null` when there is no session. */
  async summary(storeId: string | null): Promise<{ checks: number; mismatches: number } | null> {
    if (!this.session() || storeId === null) return null;
    const result = await this.services.staffApi.getAuditSummary(storeId);
    return result.ok ? result.value : null;
  }

  /** The chosen store's latest differences, with the amount behind each one (#85, #339). */
  async differences(storeId: string | null): Promise<RecentDifferencesState> {
    if (!this.session() || storeId === null) return { kind: 'unavailable' };
    return recentDifferencesState(await this.services.staffApi.getRecentDifferences(storeId));
  }

  /**
   * The receipt behind one difference, read from the chosen store (#339). `null` means it could
   * not be read (offline, another store's receipt, or a receipt that retention removed); the
   * sheet says so and offers a retry.
   */
  async receipt(receiptId: string, storeId: string | null): Promise<StaffReceiptDto | null> {
    if (!this.session() || storeId === null) return null;
    const result = await this.services.staffApi.getReceipt(receiptId, storeId);
    return result.ok ? result.value : null;
  }
}
