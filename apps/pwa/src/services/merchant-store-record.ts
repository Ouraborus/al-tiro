import { StoreProfileDto } from '@al-tiro/contracts';
import type { KeyValueStore } from './storage/key-value-store';

const KEY = 'merchant-store';

/**
 * The last store this device registered at `/alta`.
 *
 * There is no "list my stores" endpoint yet, so the PWA remembers the most recent one to keep its
 * entry QR and its payment-account step reachable after a reload. It is a convenience cache, not a
 * source of truth: the API still decides whether the merchant may see the store.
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

  clear(): void {
    this.store.remove(KEY);
  }
}
