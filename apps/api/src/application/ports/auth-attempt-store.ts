/**
 * Port: fixed-window record of authentication attempts (issue #110).
 *
 * The application service owns the policy — how many failures, over which window — and builds the
 * keys. An adapter only stores counters. Keys never carry plaintext identifiers: the service
 * passes a SHA-256 digest of the lowercased/trimmed email and of the store code, so the attempt
 * table cannot be read as a list of accounts or addresses (AGENTS.md §10).
 *
 * Contract:
 * - `check` is read-only. It answers `allowed` for an unknown key and for a window whose
 *   `expiresAt` is at or before `now`; otherwise it blocks once `failures >= limit.limit` and
 *   reports the whole seconds left in the window, rounded up and at least 1.
 * - `registerFailure` opens the window on the first failure (`now + windowMs`). Failures inside a
 *   live window increment the counter without moving `expiresAt`; after the window ended a new one
 *   starts at 1. It is the only non-idempotent method: one call is one failure.
 * - `clear` forgets one key (the identity bucket of a successful sign-in). Clearing an unknown key
 *   is a no-op.
 * - `deleteExpired` deletes the windows that ended at or before `now` and returns the row count
 *   (the cleanup job of #113 reuses it).
 */
export interface AuthAttemptLimit {
  /** Failures allowed inside one window before the next attempt is blocked. */
  readonly limit: number;
  /** Length of the fixed window; the first failure starts it. */
  readonly windowMs: number;
}

export type AuthAttemptDecision =
  { readonly allowed: true } | { readonly allowed: false; readonly retryAfterSeconds: number };

export interface AuthAttemptStore {
  check(key: string, limit: AuthAttemptLimit, now: Date): Promise<AuthAttemptDecision>;
  registerFailure(key: string, limit: AuthAttemptLimit, now: Date): Promise<void>;
  clear(key: string): Promise<void>;
  deleteExpired(now: Date): Promise<number>;
}

/** Whole seconds until `expiresAt`, rounded up: an answer of 0 would invite an immediate retry. */
export function retryAfterSeconds(expiresAt: Date, now: Date): number {
  return Math.max(1, Math.ceil((expiresAt.getTime() - now.getTime()) / 1_000));
}
