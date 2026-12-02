import type { AppServices } from '../../../app/composition-root';
import type { StaffSession } from '../../../services/staff-session';
import { signInFailure, type StaffError } from './staff-shell-state';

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
}
