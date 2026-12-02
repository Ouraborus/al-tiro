import type { Store, StoreId } from '@al-tiro/domain';

/** Port: registered stores, the multi-tenant root. Every other aggregate is scoped to one. */
export interface StoreRepository {
  findById(id: StoreId): Promise<Store | null>;
  /** The code printed in the store's entry QR (unique across the platform). */
  findByEntryCode(entryCode: string): Promise<Store | null>;
  /**
   * The store whose payment account owns this provider key id (pey's `apiKeyId`), or `null`.
   * A key belongs to at most one store, so a webhook can find its store without the URL.
   */
  findByApiKeyId(apiKeyId: string): Promise<Store | null>;
  /** Every store, oldest first. */
  list(): Promise<readonly Store[]>;
  /** Inserts or replaces by id. */
  save(store: Store): Promise<void>;
}
