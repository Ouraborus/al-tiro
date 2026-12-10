import type { MerchantId, Store, StoreId } from '@al-tiro/domain';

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
  /**
   * The store whose payment account names this provider bank account (pey's `bankAccountId`), or
   * `null`. `bank.account.updated` deliveries carry it, and they may arrive before the key id is
   * known, so it is a second way to route a delivery to its store.
   */
  findByBankAccountId(bankAccountId: string): Promise<Store | null>;
  /**
   * Every store owned by `merchantId`, oldest first (`createdAt`, then id ascending as tiebreak).
   * Another merchant's stores are never included; stores without an owner (the seeded demo
   * stores) never match. This is the `/alta` and `/panel` list, so it gets no pagination yet.
   */
  findByMerchantId(merchantId: MerchantId): Promise<readonly Store[]>;
  /** Every store, oldest first. */
  list(): Promise<readonly Store[]>;
  /**
   * Every store a buyer may enter from the public directory (#341): only non-suspended stores,
   * sorted by name, at most `limit`. There is no pagination yet, so the caller passes the cap;
   * it never exposes a tenant's id, owner or payment account.
   */
  listActive(limit: number): Promise<readonly Store[]>;
  /**
   * Inserts or replaces by id. A provider key belongs to one store: callers check
   * `findByApiKeyId` first, and saving a second store with the same key throws
   * `ApiKeyInUseError` (a programming error, not an expected outcome).
   */
  save(store: Store): Promise<void>;
}

/** Thrown by `StoreRepository.save` when another store already owns the provider key. */
export class ApiKeyInUseError extends Error {
  constructor(readonly apiKeyId: string) {
    super(`Provider key ${apiKeyId} already belongs to another store`);
    this.name = 'ApiKeyInUseError';
  }
}
