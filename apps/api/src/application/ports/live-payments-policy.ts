import type { StoreId } from '@al-tiro/domain';

/**
 * HACKATHON(#31): remove after Hackatón México 2026
 *
 * Port: which stores may charge **real money** through the pey account connected for them. Every
 * other store runs in demo mode on the simulated provider.
 *
 * During Hackatón México 2026 only Kati, the team's store registered at `/alta`, charges real
 * money; its charges settle into the CoDi account provided by the Hackatón (#31,
 * `docs/BUSINESS_MODEL.md` §"Rules decision"). Merchants outside the team can register and try
 * the connection, but their keys are never sent to pey or kept
 * (`use-cases/merchant/hackathon-demo-mode.ts`). The adapter is chosen by `LIVE_PAYMENT_STORES`
 * in the composition root. A pure configuration policy: its two adapters have no I/O, so there
 * is no separate fake.
 */
export interface LivePaymentsPolicy {
  /** Whether this store may charge real money. Pure and synchronous: read from configuration. */
  allowsLive(storeId: StoreId): boolean;
  /**
   * Whether a verified key alone may make this store live, without a CoDi account id to read
   * (#395). pey lets a key read only the bank accounts registered with it, so an account created
   * in the portal answers BANK_ACCOUNT_NOT_FOUND, while pey still charges into the CoDi account
   * linked to the key. Only a store named explicitly gets this; the open policy (`*`) never does.
   */
  trustsKeyLinkedAccount(storeId: StoreId): boolean;
}
