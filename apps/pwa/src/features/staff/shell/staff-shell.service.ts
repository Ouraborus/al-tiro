import type { StaffReceiptDto } from '@al-tiro/contracts';
import type { AppServices } from '../../../app/composition-root';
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
   * The reviewer's store, from the one login (ADR-0020). The account cookie proves the role and
   * names the store; no PIN is typed and no second token is kept. Returns `false` when the account
   * session is gone or the account is not a reviewer, so the screen sends them to `/entrar`
   * instead of showing a store they cannot verify at.
   */
  async provisionFromAccount(): Promise<boolean> {
    if (this.session()) return true;
    const result = await this.services.staffApi.me();
    if (!result.ok) return false;
    this.services.staffSession.save({ store: result.value.store });
    return true;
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
