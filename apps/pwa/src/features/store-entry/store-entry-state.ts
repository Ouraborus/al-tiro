import type { SessionDto } from '@al-tiro/contracts';
import type { AppError } from '../../app/errors';

/**
 * What the entry screen shows once the store behind the QR is opened. A signed-in buyer goes
 * straight to the scanner (#341), except where a decision is needed:
 * - `loading`: opening the store (starting the session, or resuming the open visit).
 * - `scanner`: the visit is ready; the view replaces the entry with `/escanear`.
 * - `resume`: the QR must not silently discard or overwrite what the buyer already has. Two
 *   cases ask: an open visit with items in another store, and a paid visit in this same store.
 * - `session`: the API rejected the account credential; the view sends the buyer to the login.
 * - `error`: the store could not be opened.
 */
export type EntryState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'scanner' }
  | {
      readonly kind: 'resume';
      readonly session: SessionDto;
      /** `other-store`: keep that cart or start here; `paid`: see the receipt or buy again. */
      readonly reason: 'other-store' | 'paid';
    }
  /** The account session is gone: re-authenticate at the one login before entering (ADR-0020). */
  | { readonly kind: 'session' }
  /** The store could not be opened: classified by the shared error system (ADR-0015). */
  | { readonly kind: 'error'; readonly error: AppError };
