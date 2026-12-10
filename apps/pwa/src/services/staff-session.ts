import { StaffStoresDto, type StaffStoreRefDto } from '@al-tiro/contracts';
import type { KeyValueStore } from './storage/key-value-store';

/**
 * The stores the signed-in reviewer may verify in (#336); the account session is the only
 * credential. The current staff screens show the first one; #339 adds the multi-store selector.
 */
export type StaffSession = StaffStoresDto;

const KEY = 'session';

/**
 * The reviewer's stores, kept in `sessionStorage`: a reload keeps the staff home without a second
 * read, closing the tab forgets it, and no credential rides here — the account session is the
 * HttpOnly cookie (ADR-0020). The store validates what it reads, so a value written by an older
 * version (the single-store shape or the removed staff-token shape) is simply ignored and the
 * screen re-reads `me()`.
 */
export class StaffSessionStore {
  constructor(private readonly storage: KeyValueStore) {}

  load(): StaffSession | null {
    const parsed = StaffStoresDto.safeParse(this.storage.read(KEY));
    // A reviewer with no assigned store has nothing these screens can show: treat it as a stale
    // hint so the next mount re-reads `me()` and renders the existing error path (#336).
    return parsed.success && parsed.data.stores.length > 0 ? parsed.data : null;
  }

  /** The store the current staff screens display; `null` without one (#339 adds the selector). */
  store(): StaffStoreRefDto | null {
    return this.load()?.stores[0] ?? null;
  }

  save(session: StaffSession): void {
    if (StaffStoresDto.safeParse(session).success) this.storage.write(KEY, session);
  }

  clear(): void {
    this.storage.remove(KEY);
  }
}
