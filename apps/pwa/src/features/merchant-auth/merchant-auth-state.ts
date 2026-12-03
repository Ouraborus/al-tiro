import type { ApiErrorCode } from '../../services/api/shopper-api';

/** The screen is one form with two modes: the same email and password create or open the account. */
export type AuthMode = 'sign-in' | 'sign-up';

/**
 * What the form can tell the merchant. Field errors point at the input to fix; the rest are
 * transport or account failures shown above the submit button.
 */
export type AuthError =
  | 'name'
  | 'email'
  | 'password'
  | 'newPassword'
  | 'emailTaken'
  | 'invalidCredentials'
  | 'rateLimited'
  | 'offline'
  | 'unavailable';

export interface AuthState {
  readonly mode: AuthMode;
  readonly submitting: boolean;
  readonly error: AuthError | null;
  /** Shown once, when the merchant was sent here because their session expired or was rejected. */
  readonly sessionEnded: boolean;
}

export const EMPTY_AUTH: AuthState = {
  mode: 'sign-in',
  submitting: false,
  error: null,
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
 * Which half of the form the API failure belongs to. A rate limit is about the form as a whole:
 * the email and password may be right, so it never marks a field.
 */
export const authError = (code: ApiErrorCode): AuthError =>
  code === 'email-taken'
    ? 'emailTaken'
    : code === 'invalid-credentials'
      ? 'invalidCredentials'
      : code === 'rate-limited'
        ? 'rateLimited'
        : code === 'network-unavailable'
          ? 'offline'
          : 'unavailable';

/** Field errors mark their input; the rest belong to the whole form. */
export const fieldError = (error: AuthError): boolean =>
  error === 'name' || error === 'email' || error === 'password' || error === 'newPassword';
