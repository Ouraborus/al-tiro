import {
  retryAfterSeconds,
  type AuthAttemptDecision,
  type AuthAttemptLimit,
  type AuthAttemptStore,
} from '../../../application/ports/auth-attempt-store.js';

interface AttemptRow {
  failures: number;
  expiresAt: Date;
}

/** A stored window, as the database would hold it (test inspection only). */
export interface AuthAttemptRowSnapshot {
  readonly key: string;
  readonly failures: number;
  readonly expiresAt: Date;
}

/**
 * In-memory `AuthAttemptStore` (tests, `ADAPTERS=fake` without a database file). It keeps exactly
 * the same fixed-window semantics as the SQLite adapter; the shared contract suite proves it.
 */
export class InMemoryAuthAttemptStore implements AuthAttemptStore {
  private readonly attempts = new Map<string, AttemptRow>();

  async check(key: string, limit: AuthAttemptLimit, now: Date): Promise<AuthAttemptDecision> {
    const row = this.attempts.get(key);
    if (!row || row.expiresAt.getTime() <= now.getTime()) return { allowed: true };
    if (row.failures < limit.limit) return { allowed: true };
    return { allowed: false, retryAfterSeconds: retryAfterSeconds(row.expiresAt, now) };
  }

  async registerFailure(key: string, limit: AuthAttemptLimit, now: Date): Promise<void> {
    const row = this.attempts.get(key);
    if (!row || row.expiresAt.getTime() <= now.getTime()) {
      this.attempts.set(key, { failures: 1, expiresAt: new Date(now.getTime() + limit.windowMs) });
      return;
    }
    row.failures += 1;
  }

  async clear(key: string): Promise<void> {
    this.attempts.delete(key);
  }

  async deleteExpired(now: Date): Promise<number> {
    let deleted = 0;
    for (const [key, row] of this.attempts) {
      if (row.expiresAt.getTime() > now.getTime()) continue;
      this.attempts.delete(key);
      deleted += 1;
    }
    return deleted;
  }

  /** The stored rows, sorted by key: lets tests assert what was persisted, exactly like SQL. */
  snapshot(): readonly AuthAttemptRowSnapshot[] {
    return [...this.attempts]
      .map(([key, row]) => ({ key, failures: row.failures, expiresAt: new Date(row.expiresAt) }))
      .sort((a, b) => a.key.localeCompare(b.key));
  }
}
