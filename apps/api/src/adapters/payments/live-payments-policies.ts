// HACKATHON(#31): remove after Hackatón México 2026
import type { StoreId } from '@al-tiro/domain';
import type { LivePaymentsPolicy } from '../../application/ports/live-payments-policy.js';

/** Only the listed stores may charge real money (the hackathon default: the team's store). */
export class AllowlistLivePayments implements LivePaymentsPolicy {
  private readonly allowed: ReadonlySet<StoreId>;

  constructor(storeIds: readonly StoreId[]) {
    this.allowed = new Set(storeIds);
  }

  allowsLive(storeId: StoreId): boolean {
    return this.allowed.has(storeId);
  }

  /** A store named in the list is the team's own: its key's linked CoDi account is trusted. */
  trustsKeyLinkedAccount(storeId: StoreId): boolean {
    return this.allowed.has(storeId);
  }
}

/** Every store with an active CoDi account may charge real money (after the hackathon). */
export class AllowAllLivePayments implements LivePaymentsPolicy {
  allowsLive(): boolean {
    return true;
  }

  /** Open to every merchant: a store goes live only on a CoDi account pey reports ACTIVE. */
  trustsKeyLinkedAccount(): boolean {
    return false;
  }
}
