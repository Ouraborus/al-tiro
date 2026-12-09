import type { RecentDifferenceDto, RecentDifferencesDto } from '@al-tiro/contracts';
import type { AppError } from '../../../app/errors';
import type { ApiResult } from '../../../services/api/shopper-api';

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

/**
 * `/staff` is reviewer-only and the account session is the only credential (ADR-0020), so the
 * screen has exactly two states: it is resolving the reviewer's store from `staffApi.me()`, or it
 * shows that store. A rejected account session never renders a state here: the view sends the
 * device to the one login.
 */
export interface LoadingState {
  readonly kind: 'loading';
}

export interface SignedInState {
  readonly kind: 'signed-in';
  readonly storeName: string;
  readonly recent: RecentDifferencesState;
}

/**
 * The reviewer's store could not be read, and the failure was not a rejected credential: the
 * screen says why and offers a retry, without signing the device out (#304).
 */
export interface FailedState {
  readonly kind: 'failed';
  readonly error: AppError;
}

export type StaffShellState = LoadingState | SignedInState | FailedState;

export const LOADING: LoadingState = { kind: 'loading' };

/** The amount and time of a difference as the row shows them; absolute, never a guessed "hoy". */
const CHECKED_AT = new Intl.DateTimeFormat('es-MX', {
  day: 'numeric',
  month: 'short',
  hour: 'numeric',
  minute: '2-digit',
});

/** `2026-12-01T12:03:00.000Z` → `1 dic, 12:03` in the device's time zone. */
export const formatCheckedAt = (iso: string): string => CHECKED_AT.format(new Date(iso));
