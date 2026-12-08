import { StaffStoreDto } from '@al-tiro/contracts';
import type { KeyValueStore } from './storage/key-value-store';

/** The store the signed-in reviewer verifies at; the account session is the only credential. */
export type StaffSession = StaffStoreDto;

const KEY = 'session';

/**
 * The reviewer's store, kept in `sessionStorage`: a reload keeps the staff home without a second
 * read, closing the tab forgets it, and no credential rides here — the account session is the
 * HttpOnly cookie (ADR-0020). The store validates what it reads, so a value written by an older
 * version (the removed staff-token shape) is simply ignored and the screen re-reads `me()`.
 */
export class StaffSessionStore {
  constructor(private readonly store: KeyValueStore) {}

  load(): StaffSession | null {
    const parsed = StaffStoreDto.safeParse(this.store.read(KEY));
    return parsed.success ? parsed.data : null;
  }

  save(session: StaffSession): void {
    if (StaffStoreDto.safeParse(session).success) this.store.write(KEY, session);
  }

  clear(): void {
    this.store.remove(KEY);
  }
}
