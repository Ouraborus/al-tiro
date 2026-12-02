import { StaffSessionDto } from '@al-tiro/contracts';
import type { KeyValueStore } from './storage/key-value-store';

export type StaffSession = StaffSessionDto;

const KEY = 'session';

/**
 * The staff member's session, kept in `sessionStorage`: a reload keeps them signed in, closing the
 * tab signs them out, and the token never rides in a URL. The store validates what it reads, so a
 * value written by an older version (or edited by hand) is simply ignored.
 */
export class StaffSessionStore {
  constructor(private readonly store: KeyValueStore) {}

  load(): StaffSession | null {
    const parsed = StaffSessionDto.safeParse(this.store.read(KEY));
    return parsed.success ? parsed.data : null;
  }

  save(session: StaffSession): void {
    if (StaffSessionDto.safeParse(session).success) this.store.write(KEY, session);
  }

  clear(): void {
    this.store.remove(KEY);
  }
}
