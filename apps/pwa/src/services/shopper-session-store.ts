import { CartDto, SessionDto } from '@al-tiro/contracts';
import type { KeyValueStore } from './storage/key-value-store';

const KEY = 'session';
const ENTRY_KEY = 'session-entry';
const PAYMENT_KEY = 'session-payment';

/**
 * The shopper's current visit, kept on the device so a reload, a lost connection or a closed
 * tab does not lose the cart. The last known cart is what the shopper sees while offline.
 * The session id is a bearer credential: it lives only here and in API calls, never in URLs.
 */
export class ShopperSessionStore {
  constructor(
    private readonly store: KeyValueStore,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** The stored session, or `null` if there is none, it is unreadable, or it has expired. */
  load(): SessionDto | null {
    const parsed = SessionDto.safeParse(this.store.read(KEY));
    if (!parsed.success) return null;
    if (new Date(parsed.data.expiresAt) <= this.now()) {
      this.clear();
      return null;
    }
    return parsed.data;
  }

  /**
   * Stores the visit. `entryCode` is the code of the store QR it started from, so scanning the
   * same QR again resumes the visit instead of opening a new, empty cart.
   */
  save(session: SessionDto, entryCode?: string): void {
    this.store.write(KEY, session);
    if (entryCode !== undefined) this.store.write(ENTRY_KEY, entryCode);
  }

  /** Entry code of the stored visit, if it is still active. */
  entryCode(): string | null {
    if (!this.load()) return null;
    const code = this.store.read(ENTRY_KEY);
    return typeof code === 'string' ? code : null;
  }

  /** Keeps the latest cart of the current session. Ignored if there is no session. */
  saveCart(cart: CartDto): void {
    const current = this.load();
    if (current && CartDto.safeParse(cart).success) this.save({ ...current, cart });
  }

  /**
   * A CoDi request exists for the active visit. It lets the receipt screen ask for the receipt
   * only when a payment was actually started, instead of probing for one on every visit and
   * logging the expected 409 (#259). Scoped to the session id: a new visit starts without it.
   */
  markPaymentRequested(): void {
    const current = this.load();
    if (current) this.store.write(PAYMENT_KEY, current.sessionId);
  }

  /** Whether the active visit has started a payment (the receipt may exist or still be pending). */
  hasPaymentRequested(): boolean {
    const current = this.load();
    return current !== null && this.store.read(PAYMENT_KEY) === current.sessionId;
  }

  clear(): void {
    this.store.remove(KEY);
    this.store.remove(ENTRY_KEY);
    this.store.remove(PAYMENT_KEY);
  }
}
