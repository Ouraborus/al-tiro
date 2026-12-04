import type { StoreId } from '@al-tiro/domain';

/**
 * HACKATHON(#31): remove after Hackatón México 2026
 *
 * Port: which stores may use their merchant's own pey account and charge **real money**. Every
 * other store runs in demo mode on the simulated provider.
 *
 * During Hackatón México 2026 only the team's own store charges real money, with the credentials
 * of the team member who holds them and into her own account (rules §7.3(c), §8.1; decision in
 * #31). Merchants outside the team can register and try the connection, but their keys are never
 * sent to pey or kept (`use-cases/merchant/hackathon-demo-mode.ts`). The adapter is chosen by
 * `LIVE_PAYMENT_STORES` in the composition root. A pure configuration policy: its two adapters
 * have no I/O, so there is no separate fake.
 */
export interface LivePaymentsPolicy {
  /** Whether this store may charge real money. Pure and synchronous: read from configuration. */
  allowsLive(storeId: StoreId): boolean;
}
