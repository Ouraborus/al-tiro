import { CartDto, SessionDto } from '@al-tiro/contracts';
import type { KeyValueStore } from './storage/key-value-store';

const KEY = 'session';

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

  save(session: SessionDto): void {
    this.store.write(KEY, session);
  }

  /** Keeps the latest cart of the current session. Ignored if there is no session. */
  saveCart(cart: CartDto): void {
    const current = this.load();
    if (current && CartDto.safeParse(cart).success) this.save({ ...current, cart });
  }

  clear(): void {
    this.store.remove(KEY);
  }
}
