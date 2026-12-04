import type { StaffTokenId, StoreId } from '@al-tiro/domain';

export interface StaffIdentity {
  readonly storeId: StoreId;
  /**
   * The repository token that proved the credential (#191), so an exit check can record which
   * staff credential performed it. Absent/`null` for the deprecated environment bootstrap token.
   */
  readonly tokenId?: StaffTokenId | null;
  /** The token's operator label, when the credential came from the repository. */
  readonly label?: string | null;
}

/** Port: resolves a staff credential to the store the staff member works for. */
export interface StaffAuthenticator {
  authenticate(credential: string): Promise<StaffIdentity | null>;
}
