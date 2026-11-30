import type { SessionDto } from '@al-tiro/contracts';
import type { ApiErrorCode } from '../../services/api/shopper-api';

export type EntryError = 'not-found' | 'offline' | 'unavailable';

/**
 * What the entry screen shows.
 * - `loading`: opening the store (starting the session).
 * - `welcome`: a new visit; how it works (collapsed after the first visit) and, if the browser
 *   will ask, why we need the camera.
 * - `resume`: this QR's visit is still open on this phone; keep the cart or start over.
 * - `error`: the store could not be opened.
 */
export type EntryState =
  | { readonly kind: 'loading' }
  | {
      readonly kind: 'welcome';
      readonly session: SessionDto;
      readonly firstVisit: boolean;
      readonly askCamera: boolean;
    }
  | { readonly kind: 'resume'; readonly session: SessionDto }
  | { readonly kind: 'error'; readonly error: EntryError };

/** Turns an API failure into what the shopper can do about it. */
export function entryErrorFor(code: ApiErrorCode): EntryError {
  if (code === 'store-not-found' || code === 'validation-failed') return 'not-found';
  if (code === 'network-unavailable') return 'offline';
  return 'unavailable';
}
