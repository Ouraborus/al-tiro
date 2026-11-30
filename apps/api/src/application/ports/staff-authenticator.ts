import type { StoreId } from '@al-tiro/domain';

export interface StaffIdentity {
  readonly storeId: StoreId;
}

/** Port: resolves a staff credential to the store the staff member works for. */
export interface StaffAuthenticator {
  authenticate(credential: string): Promise<StaffIdentity | null>;
}
