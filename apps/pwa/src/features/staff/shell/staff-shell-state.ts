import type { RecentDifferenceDto, RecentDifferencesDto } from '@al-tiro/contracts';
import type { ApiErrorCode, ApiResult } from '../../../services/api/shopper-api';

/** What the sign-in screen can tell staff. Never which half of the credential was wrong. */
export type StaffError = 'invalid' | 'rateLimited' | 'offline' | 'unavailable';

export interface SignedOutState {
  readonly kind: 'signed-out';
  readonly submitting: boolean;
  readonly error: StaffError | null;
}

/**
 * The evidence list under the store numbers (#85): it loads after the screen renders, so it has
 * its own small state rather than blocking the whole staff home.
 */
export type RecentDifferencesState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'loaded'; readonly differences: readonly RecentDifferenceDto[] }
  | { readonly kind: 'unavailable' };

export const RECENT_DIFFERENCES_LOADING: RecentDifferencesState = { kind: 'loading' };

/** A failed read is not an empty store: the panel must say so and offer to try again. */
export const recentDifferencesState = (result: ApiResult<RecentDifferencesDto>): RecentDifferencesState =>
  result.ok ? { kind: 'loaded', differences: result.value.differences } : { kind: 'unavailable' };

export interface SignedInState {
  readonly kind: 'signed-in';
  readonly storeName: string;
  readonly recent: RecentDifferencesState;
}

export type StaffShellState = SignedOutState | SignedInState;

export const SIGNED_OUT: SignedOutState = { kind: 'signed-out', submitting: false, error: null };

/** The amount and time of a difference as the row shows them; absolute, never a guessed "hoy". */
const CHECKED_AT = new Intl.DateTimeFormat('es-MX', {
  day: 'numeric',
  month: 'short',
  hour: 'numeric',
  minute: '2-digit',
});

/** `2026-12-01T12:03:00.000Z` → `1 dic, 12:03` in the device's time zone. */
export const formatCheckedAt = (iso: string): string => CHECKED_AT.format(new Date(iso));

/** Maps an API failure to what the counter needs to know. */
export const signInFailure = (code: ApiErrorCode): StaffError =>
  code === 'invalid-credentials'
    ? 'invalid'
    : code === 'rate-limited'
      ? 'rateLimited'
      : code === 'network-unavailable'
        ? 'offline'
        : 'unavailable';

/**
 * Only a rejected credential is the staff member's to fix. A rate limit, a network failure or an
 * outage is about the form, not the PIN: marking the fields invalid would blame the wrong thing.
 */
export const fieldProblem = (error: StaffError): boolean => error === 'invalid';
