/**
 * Port: short leases so that, with more than one API instance, a piece of scheduled work runs on
 * one of them at a time (AGENTS.md §2.10: no in-process state that breaks with a second instance).
 *
 * Contract (verified for every adapter by `apps/api/test/contracts/job-lease.contract.ts`):
 * - `acquire` is atomic: of two concurrent callers for the same free `name`, exactly one gets it.
 * - A lease is free once released by its owner or once `now` reaches its expiry; then anyone can
 *   take it. The owner re-acquiring a live lease extends it.
 * - `release` by anyone other than the owner does nothing.
 * - A lease is a coordination hint, not a correctness guarantee: work done under it must still be
 *   idempotent (a paused instance can outlive its lease).
 */
export interface JobLease {
  acquire(name: string, owner: string, now: Date, ttlMs: number): Promise<boolean>;
  release(name: string, owner: string): Promise<void>;
}
