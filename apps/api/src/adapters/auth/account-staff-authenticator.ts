import type { MerchantAuthenticator } from '../../application/ports/merchant-authenticator.js';
import type { StaffAuthenticator, StaffIdentity } from '../../application/ports/staff-authenticator.js';

/**
 * A reviewer signs in once, at `/entrar`, like everybody else (ADR-0020). The same account
 * session then authenticates the staff endpoints, scoped to the one store the account points at;
 * there is no second PIN ceremony and no second credential to leak.
 *
 * This is the only staff authenticator: the legacy store-scoped staff token and its PIN sign-in
 * are gone. Only the `reviewer` role resolves here: a seller's cookie is a valid account session
 * but must never reach a store's exit checks, and a buyer's neither.
 */
export class AccountStaffAuthenticator implements StaffAuthenticator {
  constructor(private readonly accounts: MerchantAuthenticator) {}

  async authenticate(credential: string): Promise<StaffIdentity | null> {
    if (credential.length === 0) return null;
    const account = await this.accounts.authenticate(credential);
    if (!account || account.role !== 'reviewer' || account.storeId === null) return null;
    return { storeId: account.storeId, reviewerAccountId: account.id };
  }
}
