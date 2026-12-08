import type { StaffReceiptDto } from '@al-tiro/contracts';
import type { AppServices } from '../../../app/composition-root';
import type { StaffSession } from '../../../services/staff-session';
import {
  recentDifferencesState,
  signInFailure,
  type RecentDifferencesState,
  type StaffError,
} from './staff-shell-state';

export type SignInResult =
  { readonly ok: true; readonly session: StaffSession } | { readonly ok: false; readonly error: StaffError };

/**
 * Sign-in for the staff screens. Holds no state of its own: the session lives in
 * `sessionStorage`, so a reload keeps staff signed in and closing the tab signs them out.
 */
export class StaffShellService {
  constructor(private readonly services: AppServices) {}

  session(): StaffSession | null {
    return this.services.staffSession.load();
  }

  async signIn(storeCode: string, pin: string): Promise<SignInResult> {
    const result = await this.services.staffApi.signIn(storeCode.trim(), pin);
    if (!result.ok) return { ok: false, error: signInFailure(result.error) };
    this.services.staffSession.save(result.value);
    return { ok: true, session: result.value };
  }

  /**
   * The reviewer's session, from the one login (ADR-0020). The account cookie proves the role
   * and names the store; no PIN is typed and no second token is kept. Returns `false` when the
   * account session is gone or the account is not a reviewer, so the screen sends them to
   * `/entrar` instead of showing a store they cannot verify at.
   */
  async provisionFromAccount(): Promise<boolean> {
    if (this.session()) return true;
    const result = await this.services.staffApi.me();
    if (!result.ok) return false;
    this.services.staffSession.save({ token: null, store: result.value.store });
    return true;
  }

  signOut(): void {
    this.services.staffSession.clear();
  }

  /** Recent checks at the store, for the staff home. `null` when there is no session. */
  async summary(): Promise<{ checks: number; mismatches: number } | null> {
    const session = this.session();
    if (!session) return null;
    const result = await this.services.staffApi.getAuditSummary(session.token);
    return result.ok ? result.value : null;
  }

  /** The store's latest differences, with the amount behind each one (#85). */
  async differences(): Promise<RecentDifferencesState> {
    const session = this.session();
    if (!session) return { kind: 'unavailable' };
    return recentDifferencesState(await this.services.staffApi.getRecentDifferences(session.token));
  }

  /**
   * The receipt behind one difference. `null` means it could not be read (offline, another
   * store's receipt, or a receipt that retention removed); the sheet says so and offers a retry.
   */
  async receipt(receiptId: string): Promise<StaffReceiptDto | null> {
    const session = this.session();
    if (!session) return null;
    const result = await this.services.staffApi.getReceipt(session.token, receiptId);
    return result.ok ? result.value : null;
  }
}
