import { MerchantSessionDto } from '@al-tiro/contracts';
import type { ApiErrorCode } from './api/shopper-api';
import type { KeyValueStore } from './storage/key-value-store';

const KEY = 'merchant-session';

/**
 * The merchant's signed-in session: the opaque bearer token, who it belongs to and when it stops
 * working. Unlike the staff token it lives in `localStorage`, because a merchant comes back to
 * `/alta` on the same phone over days and a reload must not lose the account they just created.
 *
 * The token is a credential: it is only written here, never in a URL, a log or a rendered page.
 */
export class MerchantSessionStore {
  constructor(
    private readonly store: KeyValueStore,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** The stored session, or `null` when there is none, it is unreadable, or it has expired. */
  load(): MerchantSessionDto | null {
    const parsed = MerchantSessionDto.safeParse(this.store.read(KEY));
    if (!parsed.success) return null;
    if (new Date(parsed.data.expiresAt) <= this.now()) {
      this.clear();
      return null;
    }
    return parsed.data;
  }

  /** The bearer token of the current session, or `null` when there is none. */
  token(): string | null {
    return this.load()?.token ?? null;
  }

  save(session: MerchantSessionDto): void {
    if (MerchantSessionDto.safeParse(session).success) this.store.write(KEY, session);
  }

  /** Sign out, or drop a session the API no longer accepts. */
  clear(): void {
    this.store.remove(KEY);
  }
}

/**
 * Failures that mean the session is gone: the API rejects the token (or the visit expired), so
 * the merchant must sign in again instead of seeing a generic error.
 */
export const isSessionInvalid = (code: ApiErrorCode): boolean =>
  code === 'unauthorized' || code === 'session-expired';
