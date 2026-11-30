import type { SessionId, StoreId } from '../shared/ids.js';
import { err, ok, type Result } from '../shared/result.js';

export type SessionStatus = 'active' | 'completed' | 'abandoned';
export type SessionError = 'session-not-active';

/** Default time a shopper has between entering the store and paying. */
export const DEFAULT_SESSION_TTL_MS = 2 * 60 * 60 * 1000;

export interface ShoppingSessionSnapshot {
  readonly id: SessionId;
  readonly storeId: StoreId;
  readonly startedAt: Date;
  readonly expiresAt: Date;
  readonly status: SessionStatus;
}

/** A shopper's visit to one store, started by scanning the store's entry QR. */
export class ShoppingSession {
  private constructor(
    readonly id: SessionId,
    readonly storeId: StoreId,
    readonly startedAt: Date,
    readonly expiresAt: Date,
    readonly status: SessionStatus,
  ) {}

  static start(props: { id: SessionId; storeId: StoreId; now: Date; ttlMs?: number }): ShoppingSession {
    const ttl = props.ttlMs ?? DEFAULT_SESSION_TTL_MS;
    return new ShoppingSession(
      props.id,
      props.storeId,
      props.now,
      new Date(props.now.getTime() + ttl),
      'active',
    );
  }

  /** Rebuilds a session from persistence. Trusts the snapshot (written by `toSnapshot`). */
  static restore(s: ShoppingSessionSnapshot): ShoppingSession {
    return new ShoppingSession(s.id, s.storeId, s.startedAt, s.expiresAt, s.status);
  }

  toSnapshot(): ShoppingSessionSnapshot {
    return {
      id: this.id,
      storeId: this.storeId,
      startedAt: this.startedAt,
      expiresAt: this.expiresAt,
      status: this.status,
    };
  }

  isActiveAt(now: Date): boolean {
    return this.status === 'active' && now < this.expiresAt;
  }

  complete(): Result<ShoppingSession, SessionError> {
    if (this.status !== 'active') return err('session-not-active');
    return ok(this.withStatus('completed'));
  }

  abandon(): Result<ShoppingSession, SessionError> {
    if (this.status !== 'active') return err('session-not-active');
    return ok(this.withStatus('abandoned'));
  }

  private withStatus(status: SessionStatus): ShoppingSession {
    return new ShoppingSession(this.id, this.storeId, this.startedAt, this.expiresAt, status);
  }
}
