import { StoreProfileDto } from '@al-tiro/contracts';
import type { KeyValueStore } from './storage/key-value-store';

const KEY = 'merchant-store';
const SELECTED_KEY = 'merchant-selected-store';

/**
 * What this device remembers about the merchant's stores.
 *
 * Two separate keys, on purpose:
 *
 * - `KEY` keeps the last store the device registered at `/alta`. It is a fast path for offline
 *   and for the entry QR, never the source of truth: the API decides which stores exist and who
 *   may see them.
 * - `SELECTED_KEY` keeps just the id of the store the merchant last looked at in `/panel`. It is
 *   a view preference, not store data: the dashboard always re-reads the store list from the API
 *   and validates the remembered id against it, so a stale or foreign id is ignored.
 *
 * Keeping the two apart means signing in on a phone that never created a store still works (the
 * API list needs no record), and removing the record never loses the dashboard choice.
 */
export class MerchantStoreRecord {
  constructor(private readonly store: KeyValueStore) {}

  load(): StoreProfileDto | null {
    const parsed = StoreProfileDto.safeParse(this.store.read(KEY));
    return parsed.success ? parsed.data : null;
  }

  /** The remembered store, but only when it is the one at hand (e.g. the `:storeId` route). */
  find(storeId: string): StoreProfileDto | null {
    const store = this.load();
    return store?.id === storeId ? store : null;
  }

  save(store: StoreProfileDto): void {
    if (StoreProfileDto.safeParse(store).success) this.store.write(KEY, store);
  }

  /** The store id the merchant last opened in `/panel`, when this device remembers one. */
  loadSelectedId(): string | null {
    const raw = this.store.read(SELECTED_KEY);
    return typeof raw === 'string' && raw.length > 0 ? raw : null;
  }

  saveSelectedId(storeId: string): void {
    this.store.write(SELECTED_KEY, storeId);
  }

  /** Forgets the created store and the dashboard choice, e.g. when the merchant signs out. */
  clear(): void {
    this.store.remove(KEY);
    this.store.remove(SELECTED_KEY);
  }
}
