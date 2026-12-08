import type { StoreId } from '@al-tiro/domain';

/**
 * Port: persistent identity of a webhook delivery, so "already handled" is a fact in the database
 * rather than a side effect of the business state or a process-local cache (#222, ADR-0017
 * phase 4).
 *
 * A provider delivers webhooks at least once: it retries unanswered calls and may deliver the same
 * event to whichever API instance the load balancer picks. The store records one row per
 * `(store, provider, event id)` and lets exactly one delivery at a time process it.
 *
 * Contract (verified for every adapter by `apps/api/test/contracts/repositories.contract.ts`):
 * - The identity is `(storeId, provider, eventId)`. The same event id in another store, or from
 *   another provider, is a different delivery: a store's events can never suppress another's.
 * - `claim` is atomic. Of two callers claiming the same free identity, exactly one gets
 *   `{ outcome: 'new' }`; the other gets `{ outcome: 'duplicate' }` and must produce no further
 *   side effects. The winning claim is a lease that expires `ttlMs` after `now`.
 * - A **completed** identity is never claimable again, whatever the clock says: a delivery that
 *   was processed once keeps its effects (at-most-once) even if the provider replays it forever.
 * - A **live** claim held by another caller is a duplicate with reason `in-progress`.
 * - An **expired** `processing` claim is claimable again: if the process died between claiming
 *   and completing, the delivery must not be lost, because the provider's at-least-once delivery
 *   is the recovery mechanism. Reprocessing is safe because the money path is itself idempotent
 *   (`PaymentSettlement`, #174/#175); which is also why a claim is a TTL lease and not a lasting
 *   lock: a lock left by a crash would silence a real payment, while a replay cannot double-settle
 *   one.
 * - `release` drops a `processing` claim so the caller whose attempt failed can let the provider's
 *   retry process the same delivery immediately instead of waiting for the lease to expire.
 *   Releasing a completed identity does nothing: completion is final.
 * - `complete` marks the identity handled. Only a claimed identity can be completed; completing
 *   again is a no-op.
 * - Callers claim only after the delivery is authenticated and matched to one of the store's
 *   payments. A delivery that is ignored (unknown checkout or payment request) stays unclaimed, so
 *   a later retry can still process it.
 */
export interface ProviderEventIdentity {
  readonly storeId: StoreId;
  /**
   * Provider family that assigned `eventId`, so two providers' ids never collide
   * (pey: `pey`; the simulated provider: `simulated`).
   */
  readonly provider: string;
  /** The provider's stable event id, read only after the delivery was authenticated. */
  readonly eventId: string;
}

export type ProviderEventClaimResult =
  | { readonly outcome: 'new' }
  | {
      readonly outcome: 'duplicate';
      /** `completed`: already handled. `in-progress`: another caller holds a live claim. */
      readonly reason: 'completed' | 'in-progress';
    };

export interface ProviderEventStore {
  /** Atomically claims the delivery. `now` and `ttlMs` define how long the claim stays live. */
  claim(identity: ProviderEventIdentity, now: Date, ttlMs: number): Promise<ProviderEventClaimResult>;
  /** Drops a `processing` claim so the delivery can be retried. No-op for a completed identity. */
  release(identity: ProviderEventIdentity): Promise<void>;
  /** Marks the delivery handled. Idempotent; never re-opens a completed identity. */
  complete(identity: ProviderEventIdentity): Promise<void>;
  /**
   * Retention (§8, #283): deletes up to `limit` **completed** deliveries of one store whose claim
   * expiry is at or before `before`, and returns how many rows went. A `processing` claim is never
   * deleted, even when its lease expired: a live instance may still be settling it, and the claim
   * becomes reusable on its own. A completed row keeps the lease it was claimed with, so its age is
   * the completion instant within the claim TTL (`PROVIDER_EVENT_CLAIM_TTL_MS`, minutes), far below
   * the retention window. Callers pass one store at a time (multi-tenant rule, AGENTS.md §2.10).
   */
  deleteCompletedBefore(storeId: StoreId, before: Date, limit: number): Promise<number>;
}

/**
 * How long a claim stays live before a crashed process's delivery becomes claimable again. A
 * webhook settlement is a few local writes, so this only bounds crash recovery, not normal work;
 * it is much longer than any settlement and much shorter than a provider's retry backoff.
 */
export const PROVIDER_EVENT_CLAIM_TTL_MS = 5 * 60_000;
