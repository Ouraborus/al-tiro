import type { MerchantSessionDto } from '@al-tiro/contracts';
import { apiError } from '../../app/errors';
import type { AppServices } from '../../app/composition-root';
import type { ApiResult } from '../../services/api/shopper-api';
import { clearMerchantState } from '../../services/merchant-state';
import type { MerchantSession } from '../../services/merchant-session';
import {
  emailProblem,
  googleAuthError,
  nameProblem,
  passwordProblem,
  type AuthFailure,
  type GoogleAuthError,
  type SignupRole,
} from './merchant-auth-state';

export type AuthResult =
  | { readonly ok: true; readonly session: MerchantSession }
  | { readonly ok: false; readonly failure: AuthFailure };

export type GoogleAuthResult =
  | { readonly ok: true; readonly session: MerchantSession }
  | { readonly ok: false; readonly error: GoogleAuthError };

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
    if (emailProblem(email)) return { ok: false, failure: { kind: 'field', field: 'email' } };
    if (password.length === 0) return { ok: false, failure: { kind: 'field', field: 'password' } };

    const result = await this.services.merchantApi.signIn({ email: email.trim(), password });
    return this.keep(result);
  }

  async signUp(name: string, email: string, password: string, role: SignupRole): Promise<AuthResult> {
    if (nameProblem(name)) return { ok: false, failure: { kind: 'field', field: 'name' } };
    if (emailProblem(email)) return { ok: false, failure: { kind: 'field', field: 'email' } };
    if (passwordProblem(password)) return { ok: false, failure: { kind: 'field', field: 'newPassword' } };

    const result = await this.services.merchantApi.signUp({
      name: name.trim(),
      email: email.trim(),
      password,
      role,
    });
    return this.keep(result);
  }

  /**
   * Exchanges the ID token Google handed the browser for the normal merchant session cookie. The
   * token is forwarded untouched: the API verifies it (ADR-0012), and a rejected token is an
   * ordinary `invalidToken` failure the screen renders without losing the password form.
   */
  async signInWithGoogle(idToken: string, role: 'buyer' | 'seller' = 'seller'): Promise<GoogleAuthResult> {
    const token = idToken.trim();
    if (token.length === 0) return { ok: false, error: 'invalidToken' };

    // The role only decides what a first-time account becomes (#301); the API ignores it for an
    // existing or linked account and never lets it widen to reviewer/admin.
    const result = await this.services.merchantApi.signInWithGoogle(token, role);
    if (!result.ok) return { ok: false, error: googleAuthError(result.error) };
    return { ok: true, session: this.save(result.value) };
  }

  /**
   * Signs the merchant out: forgets the account and the store last created here, and revokes the
   * server session (best-effort). The local state goes away synchronously, so the screen never
   * waits on the network; if the API call fails the HttpOnly cookie expires on its own.
   */
  signOut(): Promise<void> {
    clearMerchantState(this.services);
    return this.services.merchantApi.signOut().then(
      () => undefined,
      () => undefined,
    );
  }

  private keep(result: ApiResult<MerchantSessionDto>): AuthResult {
    if (!result.ok) {
      // The stable code and status keep their meaning: the screen says what happened (ADR-0015).
      return { ok: false, failure: { kind: 'api', error: apiError(result.error, result.status, result) } };
    }
    return { ok: true, session: this.save(result.value) };
  }

  /** Only the display hint is kept on the device; the credential is the API's HttpOnly cookie. */
  private save(value: MerchantSessionDto): MerchantSession {
    this.services.merchantSession.save(value);
    return { merchant: value.merchant, expiresAt: value.expiresAt };
  }
}
