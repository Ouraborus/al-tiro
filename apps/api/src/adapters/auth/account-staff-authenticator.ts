import type { MerchantAuthenticator } from '../../application/ports/merchant-authenticator.js';
import type { StaffAuthenticator, StaffIdentity } from '../../application/ports/staff-authenticator.js';
import type { ReviewerAssignmentRepository } from '../../application/ports/repositories/reviewer-assignment-repository.js';

/**
 * A reviewer signs in once, at `/entrar`, like everybody else (ADR-0020). The same account
 * session then authenticates the staff endpoints; since #336 the reviewer's stores are the rows
 * of `reviewer_store_assignments`, so one account may verify in several stores.
 *
 * This is the only staff authenticator: the legacy store-scoped staff token and its PIN sign-in
 * are gone. Only the `reviewer` role resolves here: a seller's cookie is a valid account session
 * but must never reach a store's exit checks, and a buyer's neither. A removed (disabled)
 * reviewer does not resolve, so its next request is unauthorized.
 */
export class AccountStaffAuthenticator implements StaffAuthenticator {
  constructor(
    private readonly accounts: MerchantAuthenticator,
    private readonly assignments: ReviewerAssignmentRepository,
  ) {}

  async authenticate(credential: string): Promise<StaffIdentity | null> {
    if (credential.length === 0) return null;
    const account = await this.accounts.authenticate(credential);
    if (!account || account.role !== 'reviewer' || account.isDisabled) return null;
    return {
      accountId: account.id,
      storeIds: await this.assignments.storesOf(account.id),
    };
  }
}
