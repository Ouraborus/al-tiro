import type { SessionDto } from '@al-tiro/contracts';
import type { AppError } from '../../app/errors';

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
  /** The store could not be opened: classified by the shared error system (ADR-0015). */
  | { readonly kind: 'error'; readonly error: AppError };
