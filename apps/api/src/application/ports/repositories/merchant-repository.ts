import type { Merchant, MerchantId } from '@al-tiro/domain';

/** Port: merchant accounts. The tenant-owning principal. */
export interface MerchantRepository {
  findById(id: MerchantId): Promise<Merchant | null>;
  /** `email` must already be normalised (lowercase, trimmed); see `normalizeMerchantEmail`. */
  findByEmail(email: string): Promise<Merchant | null>;
  /**
   * Every account, oldest first (`createdAt`, then id as tiebreak). Only the read-only admin
   * overview uses it (ADR-0020): no shopper flow lists accounts, and no seller can reach one.
   */
  list(): Promise<readonly Merchant[]>;
  /**
   * The reviewers a seller created (`Merchant.employerId`), oldest first (`createdAt`, then id as
   * tiebreak). Disabled reviewers are included: the caller decides whether to list them (#336).
   */
  listByEmployer(employerId: MerchantId): Promise<readonly Merchant[]>;
  /**
   * Inserts or replaces by id. A merchant email belongs to one account: saving a second account
   * with the same email throws `EmailInUseError` (the caller re-checks first; this covers races).
   */
  save(merchant: Merchant): Promise<void>;
}

/** Thrown by `MerchantRepository.save` when another account already owns the email. */
export class EmailInUseError extends Error {
  constructor(readonly email: string) {
    super(`Merchant email ${email} already belongs to another account`);
    this.name = 'EmailInUseError';
  }
}
