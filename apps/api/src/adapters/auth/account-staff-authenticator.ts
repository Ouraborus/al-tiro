import type { StoreId } from '@al-tiro/domain';
import type { MerchantAuthenticator } from '../../application/ports/merchant-authenticator.js';
import type { StaffAuthenticator, StaffIdentity } from '../../application/ports/staff-authenticator.js';
import type { ReviewerAssignmentRepository } from '../../application/ports/repositories/reviewer-assignment-repository.js';
import type { StoreRepository } from '../../application/ports/repositories/store-repository.js';

/**
 * A person signs in once, at `/entrar`, like everybody else (ADR-0020). The same account session
 * then authenticates the staff endpoints: a reviewer's stores are the rows of
 * `reviewer_store_assignments` (#336), and a seller's are every store it owns (#337), so either
 * may verify receipts in several stores.
 *
 * This is the only staff authenticator: the legacy store-scoped staff token and its PIN sign-in
 * are gone. A reviewer and a seller resolve here; a buyer's or an admin's account session is a
 * valid account but never staff, and a removed (disabled) reviewer does not resolve, so its next
 * request is unauthorized. The identity's account id is what the audit row keeps as the person
 * who verified, whether that is a reviewer or a seller.
 */
export class AccountStaffAuthenticator implements StaffAuthenticator {
  constructor(
    private readonly accounts: MerchantAuthenticator,
    private readonly assignments: ReviewerAssignmentRepository,
    private readonly stores: StoreRepository,
  ) {}

  async authenticate(credential: string): Promise<StaffIdentity | null> {
    if (credential.length === 0) return null;
    const account = await this.accounts.authenticate(credential);
    if (!account || account.isDisabled) return null;
    if (account.role === 'reviewer') {
      // An assignment to a store that was archived later is ignored (#385).
      const assigned = await this.assignments.storesOf(account.id);
      const active = await Promise.all(
        assigned.map(async (id) => ((await this.stores.findById(id))?.isArchived === true ? null : id)),
      );
      return {
        accountId: account.id,
        storeIds: active.filter((id): id is StoreId => id !== null),
      };
    }
    if (account.role === 'seller') {
      // Every store whose owner is this seller, suspended ones included: a store suspended after
      // the payment must still be able to check its shopper out. The same read `ListMerchantStores`
      // uses, so the staff session and the panel never disagree.
      const owned = await this.stores.findByMerchantId(account.id);
      // Archived stores left Al Tiro (#385): nobody verifies there any more.
      return {
        accountId: account.id,
        storeIds: owned.filter((store) => !store.isArchived).map((store) => store.id),
      };
    }
    return null;
  }
}
