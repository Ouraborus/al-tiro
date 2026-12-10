import { StaffStoresDto, type StaffStoreRefDto } from '@al-tiro/contracts';
import type { KeyValueStore } from './storage/key-value-store';

/**
 * The stores the signed-in reviewer or seller may verify in (#336, #339); the account session is
 * the only credential. A reviewer serves the stores assigned to them, a seller every store they
 * own; the staff screens let the account choose one of them for the lists.
 */
export type StaffSession = StaffStoresDto;

const KEY = 'session';
const SELECTED_KEY = 'selected-store';

/**
 * The staff stores and the store the account last chose, kept in the staff key-value store:
 * a reload keeps the staff home without a second read, closing the tab forgets it, and no
 * credential rides here — the account session is the HttpOnly cookie (ADR-0020). The store
 * validates what it reads, so a value written by an older version (the single-store shape or the
 * removed staff-token shape) is simply ignored and the screen re-reads `me()`.
 */
export class StaffSessionStore {
  constructor(private readonly storage: KeyValueStore) {}

  load(): StaffSession | null {
    const parsed = StaffStoresDto.safeParse(this.storage.read(KEY));
    // An empty assignment is a real state now (#339): the screen says there is nothing to verify
    // yet instead of re-reading `me()` on every mount, so it is kept as-is.
    return parsed.success ? parsed.data : null;
  }

  /** The stores this account may verify in; empty when it has none. */
  stores(): readonly StaffStoreRefDto[] {
    return this.load()?.stores ?? [];
  }

  /** The first store of the assignment; `null` without one. */
  store(): StaffStoreRefDto | null {
    return this.load()?.stores[0] ?? null;
  }

  /**
   * The store this account last chose for the staff lists (#339), when this device remembers one.
   * It is keyed by account so a shared phone never hands one person's choice to the next.
   */
  selectedStoreId(accountId: string): string | null {
    const remembered = this.readSelected()[accountId];
    return typeof remembered === 'string' && remembered.length > 0 ? remembered : null;
  }

  rememberStore(accountId: string, storeId: string): void {
    if (accountId.length === 0 || storeId.length === 0) return;
    this.storage.write(SELECTED_KEY, { ...this.readSelected(), [accountId]: storeId });
  }

  save(session: StaffSession): void {
    if (StaffStoresDto.safeParse(session).success) this.storage.write(KEY, session);
  }

  /** Forgets the assignment and every remembered choice, e.g. when the account signs out (#195). */
  clear(): void {
    this.storage.remove(KEY);
    this.storage.remove(SELECTED_KEY);
  }

  private readSelected(): Readonly<Record<string, unknown>> {
    const raw = this.storage.read(SELECTED_KEY);
    return typeof raw === 'object' && raw !== null && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  }
}
