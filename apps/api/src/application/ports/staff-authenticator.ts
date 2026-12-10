import type { MerchantId, StoreId } from '@al-tiro/domain';

/**
 * Who is scanning (#336). A reviewer may verify receipts in several stores, so the identity
 * carries every assigned store instead of one; the receipt's own claims select the store the
 * scan is about, and the use case refuses it unless it is in this list.
 */
export interface StaffIdentity {
  readonly accountId: MerchantId;
  /** The stores this reviewer is assigned to; `[]` means it cannot verify anything yet. */
  readonly storeIds: readonly StoreId[];
}

/** Port: resolves a staff credential to the reviewer account and its assigned stores. */
export interface StaffAuthenticator {
  authenticate(credential: string): Promise<StaffIdentity | null>;
}
