import type { StaffToken, StaffTokenId, StoreId } from '@al-tiro/domain';

/**
 * Port: the staff bearer tokens issued at runtime (#191).
 *
 * Contract:
 * - `save` inserts or replaces by id; the hash is unique per token (a hash collision is a bug).
 * - `findByTokenHash` is the authentication lookup: the caller passes a SHA-256 hex digest, never
 *   the token. Unknown hashes answer `null`.
 * - `listByStore` is the operator read (oldest first) and never crosses tenants.
 */
export interface StaffTokenRepository {
  findById(id: StaffTokenId): Promise<StaffToken | null>;
  findByTokenHash(tokenHash: string): Promise<StaffToken | null>;
  listByStore(storeId: StoreId): Promise<readonly StaffToken[]>;
  save(token: StaffToken): Promise<void>;
}
