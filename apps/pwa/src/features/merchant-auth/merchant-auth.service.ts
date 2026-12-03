import type { MerchantSessionDto } from '@al-tiro/contracts';
import type { AppServices } from '../../app/composition-root';
import type { ApiResult } from '../../services/api/shopper-api';
import type { MerchantSession } from '../../services/merchant-session';
import { authError, emailProblem, nameProblem, passwordProblem, type AuthError } from './merchant-auth-state';

export type AuthResult =
  | { readonly ok: true; readonly session: MerchantSession }
  | { readonly ok: false; readonly error: AuthError };

/**
 * Signing up and signing in. Validates what the screen can validate without a round trip, stores
 * the session the API returns, and never throws: the screen renders the failure.
 */
export class MerchantAuthService {
  constructor(private readonly services: AppServices) {}

  /** The current session hint, or `null` when the merchant must sign in. */
  session(): MerchantSession | null {
    return this.services.merchantSession.load();
  }

  async signIn(email: string, password: string): Promise<AuthResult> {
    if (emailProblem(email)) return { ok: false, error: 'email' };
    if (password.length === 0) return { ok: false, error: 'password' };

    const result = await this.services.merchantApi.signIn({ email: email.trim(), password });
    return this.keep(result);
  }

  async signUp(name: string, email: string, password: string): Promise<AuthResult> {
    if (nameProblem(name)) return { ok: false, error: 'name' };
    if (emailProblem(email)) return { ok: false, error: 'email' };
    if (passwordProblem(password)) return { ok: false, error: 'newPassword' };

    const result = await this.services.merchantApi.signUp({
      name: name.trim(),
      email: email.trim(),
      password,
    });
    return this.keep(result);
  }

  /**
   * Signs the merchant out: forgets the account and the store last created here, and revokes the
   * server session (best-effort). The local state goes away synchronously, so the screen never
   * waits on the network; if the API call fails the HttpOnly cookie expires on its own.
   */
  signOut(): Promise<void> {
    this.services.merchantSession.clear();
    this.services.merchantStoreRecord.clear();
    return this.services.merchantApi.signOut().then(
      () => undefined,
      () => undefined,
    );
  }

  private keep(result: ApiResult<MerchantSessionDto>): AuthResult {
    if (!result.ok) return { ok: false, error: authError(result.error) };
    // Only the display hint is kept on the device; the credential is the API's HttpOnly cookie.
    this.services.merchantSession.save(result.value);
    return {
      ok: true,
      session: { merchant: result.value.merchant, expiresAt: result.value.expiresAt },
    };
  }
}
