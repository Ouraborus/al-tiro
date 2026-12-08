import type { AccountRoleDto } from '@al-tiro/contracts';
import type { ApiErrorCode } from '../../services/api/shopper-api';
import type { AppError } from '../../app/errors';

/** The screen is one form with two modes: the same email and password create or open the account. */
export type AuthMode = 'sign-in' | 'sign-up';

/** The only roles a person may choose for their own account; reviewers and admins are provisioned. */
export type SignupRole = Extract<AccountRoleDto, 'buyer' | 'seller'>;

/**
 * What the form can tell the merchant. Field errors point at the input to fix; the rest are
 * transport or account failures shown above the submit button.
 */
/** A field the merchant must fix locally; the rest of the failures use the shared error state. */
export type AuthError = 'name' | 'email' | 'password' | 'newPassword';

export interface AuthState {
  readonly mode: AuthMode;
  /** The role chosen while creating the account. Ignored when signing in: the API returns it. */
  readonly role: SignupRole;
  readonly submitting: boolean;
  /** A Google sign-in is being exchanged for the session cookie. */
  readonly googlePending: boolean;
  /**
   * The last Google failure, or `null`. `cancelled` is neutral (nothing failed); the rest are
   * shown as errors. The password form is always still usable.
   */
  readonly googleError: GoogleAuthError | null;
  readonly error: AuthError | null;
  /** An account or transport failure, classified by the shared error system (ADR-0015). */
  readonly failure: AppError | null;
  /** Shown once, when the merchant was sent here because their session expired or was rejected. */
  readonly sessionEnded: boolean;
}

/**
 * What the "Continuar con Google" block can tell the merchant. The first two happen inside the
 * provider (script or popup) and never reach the API; the rest come from the sign-in endpoint.
 */
export type GoogleAuthError =
  | 'scriptUnavailable'
  | 'cancelled'
  | 'invalidToken'
  | 'providerUnavailable'
  | 'accountRequiresPassword'
  | 'rateLimited'
  | 'offline'
  | 'unavailable';

export const EMPTY_AUTH: AuthState = {
  mode: 'sign-in',
  role: 'buyer',
  submitting: false,
  googlePending: false,
  googleError: null,
  error: null,
  failure: null,
  sessionEnded: false,
};

/** A readable email, without pretending to be the only authority: the API validates it too. */
export const emailProblem = (value: string): boolean => {
  const email = value.trim();
  return email.length < 5 || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
};

/** A merchant's name is what we greet them with: 2 to 80 characters. */
export const nameProblem = (value: string): boolean => {
  const name = value.trim();
  return name.length < 2 || name.length > 80;
};

/** A password is long, not decorated: length is what actually helps (AGENTS.md / contracts). */
export const passwordProblem = (value: string): boolean => value.length < 10;

/**
 * A failed sign-in/sign-up: a local field the merchant must fix, or an account/transport failure
 * that the shared error system classifies (a rate limit is about the form, never a field).
 */
export type AuthFailure =
  { readonly kind: 'field'; readonly field: AuthError } | { readonly kind: 'api'; readonly error: AppError };

/**
 * What a failed Google sign-in tells the merchant. A rejected token (`401`) and a malformed
 * request (`400`) both mean Google's credential was not accepted; an unreachable JWKS is the
 * provider being down, which is not the merchant's fault and has its own next step.
 */
export const googleAuthError = (code: ApiErrorCode): GoogleAuthError =>
  code === 'invalid-credentials' || code === 'validation-failed'
    ? 'invalidToken'
    : code === 'identity-provider-unavailable'
      ? 'providerUnavailable'
      : code === 'account-requires-password'
        ? 'accountRequiresPassword'
        : code === 'rate-limited'
          ? 'rateLimited'
          : code === 'network-unavailable'
            ? 'offline'
            : 'unavailable';

/**
 * The email Google asserted, read from the ID token payload to prefill the form after a
 * `account-requires-password` refusal (#173). It is a hint, never a credential: the API verifies
 * the token before trusting anything, and this only saves the merchant from retyping an address
 * Google already proved. A malformed or non-JWT token answers `null`.
 */
export const googleEmailHint = (idToken: string): string | null => {
  const payload = idToken.split('.')[1];
  if (!payload) return null;
  try {
    const base64 = payload.replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
    const claims: unknown = JSON.parse(atob(padded));
    if (typeof claims !== 'object' || claims === null) return null;
    const email = (claims as { email?: unknown }).email;
    return typeof email === 'string' && email.includes('@') ? email : null;
  } catch {
    return null;
  }
};
