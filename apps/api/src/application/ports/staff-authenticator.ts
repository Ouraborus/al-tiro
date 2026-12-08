import type { MerchantId, StoreId } from '@al-tiro/domain';

export interface StaffIdentity {
  readonly storeId: StoreId;
  /** The reviewer account itself: the audit trail keeps this id (ADR-0022). */
  readonly reviewerAccountId: MerchantId;
}

/** Port: resolves a staff credential to the store the staff member works for. */
export interface StaffAuthenticator {
  authenticate(credential: string): Promise<StaffIdentity | null>;
}
