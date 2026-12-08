import { Instant, MerchantDto, MerchantSessionDto } from '@al-tiro/contracts';
import type { ApiErrorCode } from './api/shopper-api';
import type { KeyValueStore } from './storage/key-value-store';

const KEY = 'merchant-session';

/**
 * What the device remembers about the signed-in merchant: who it is and when the session stops
 * working. It is a display hint, not a credential (ADR-0011).
 */
export interface MerchantSession {
  readonly merchant: MerchantDto;
  readonly expiresAt: string;
}

/**
 * Reads a stored value, ignoring anything that is not the hint: the store is user-editable and
 * may hold data written by an older version of the app. Only `merchant` and `expiresAt` are read,
 * so a value stored before ADR-0011 (`{token, merchant, expiresAt}`) still loads with its token
 * dropped. A value written before roles existed (ADR-0020) has no `role` or `storeId`: it restores
 * as the seller the product only had, exactly like the server does, so the deploy does not sign
 * anybody out. The browser has no cookie yet after that deploy, so the first API call answers 401
 * and the merchant signs in once more; the new value written then has no token at all.
 */
const parseStored = (value: unknown): MerchantSession | null => {
  if (typeof value !== 'object' || value === null) return null;
  const candidate = value as { readonly merchant?: unknown; readonly expiresAt?: unknown };
  const merchant = candidate.merchant;
  const parsed = MerchantDto.safeParse(merchant);
  // A hint from before the role field: fill the historical default instead of dropping the hint.
  const legacy =
    parsed.success || typeof merchant !== 'object' || merchant === null
      ? parsed
      : MerchantDto.safeParse({ role: 'seller', storeId: null, ...merchant });
  const expiresAt = Instant.safeParse(candidate.expiresAt);
  return legacy.success && expiresAt.success ? { merchant: legacy.data, expiresAt: expiresAt.data } : null;
};

/**
 * The merchant's session hint, kept in `localStorage`: the merchant and its expiry, never the
 * credential. The credential is the API's HttpOnly cookie, set by sign-in and unreadable to
 * JavaScript, so an XSS cannot steal it (ADR-0011 updates ADR-0008).
 *
 * The cookie is the client's only authority: after a reload the first API call proves the
 * session, and a `401` clears this hint and sends the merchant to `/alta/acceso`, as before.
 */
export class MerchantSessionStore {
  constructor(
    private readonly store: KeyValueStore,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** The stored hint, or `null` when there is none, it is unreadable, or it has expired. */
  load(): MerchantSession | null {
    const parsed = parseStored(this.store.read(KEY));
    if (!parsed) return null;
    if (new Date(parsed.expiresAt) <= this.now()) {
      this.clear();
      return null;
    }
    return parsed;
  }

  /** Keeps who is signed in and until when; the token in the API response is never persisted. */
  save(session: MerchantSessionDto): void {
    if (!MerchantSessionDto.safeParse(session).success) return;
    const hint: MerchantSession = { merchant: session.merchant, expiresAt: session.expiresAt };
    this.store.write(KEY, hint);
  }

  /** Sign out, or drop a hint the API no longer accepts. */
  clear(): void {
    this.store.remove(KEY);
  }
}

/**
 * Failures that mean the session is gone: the API rejects the cookie (or the visit expired), so
 * the merchant must sign in again instead of seeing a generic error.
 */
export const isSessionInvalid = (code: ApiErrorCode): boolean =>
  code === 'unauthorized' || code === 'session-expired';
