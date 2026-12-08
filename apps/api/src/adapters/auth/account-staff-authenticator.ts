import type { MerchantAuthenticator } from '../../application/ports/merchant-authenticator.js';
import type { StaffAuthenticator, StaffIdentity } from '../../application/ports/staff-authenticator.js';

/**
 * A reviewer signs in once, at `/entrar`, like everybody else (ADR-0020). The same account
 * session then authenticates the staff endpoints, scoped to the one store the account points at;
 * there is no second PIN ceremony and no second credential to leak.
 *
 * Only the `reviewer` role resolves here: a seller's cookie is a valid account session but must
 * never reach a store's exit checks, and a buyer's neither.
 */
export class AccountStaffAuthenticator implements StaffAuthenticator {
  constructor(private readonly accounts: MerchantAuthenticator) {}

  async authenticate(credential: string): Promise<StaffIdentity | null> {
    if (credential.length === 0) return null;
    const account = await this.accounts.authenticate(credential);
    if (!account || account.role !== 'reviewer' || account.storeId === null) return null;
    return { storeId: account.storeId, tokenId: null, label: account.name };
  }
}

/**
 * Tries each staff authenticator in order and answers the first identity found. Used to accept
 * both the legacy store-scoped staff token and the unified reviewer account session while the
 * PIN bootstrap is phased out.
 */
export class CompositeStaffAuthenticator implements StaffAuthenticator {
  constructor(private readonly parts: readonly StaffAuthenticator[]) {}

  async authenticate(credential: string): Promise<StaffIdentity | null> {
    if (credential.length === 0) return null;
    for (const part of this.parts) {
      const identity = await part.authenticate(credential);
      if (identity !== null) return identity;
    }
    return null;
  }
}
