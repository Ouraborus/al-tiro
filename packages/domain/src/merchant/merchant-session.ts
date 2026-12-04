import { err, ok, type Result } from '../shared/result.js';
import type { MerchantId } from '../shared/ids.js';

/** A merchant session lives one working day; re-authentication is cheap. */
export const MERCHANT_SESSION_TTL_SECONDS = 12 * 60 * 60;

/** SHA-256 as lowercase hex: the only form of the bearer token that is ever persisted. */
export const MERCHANT_TOKEN_HASH_PATTERN = /^[a-f0-9]{64}$/;

export type MerchantSessionError = 'invalid-token-hash';

export interface MerchantSessionSnapshot {
  /** SHA-256 of the opaque bearer token. The token itself is never stored. */
  readonly tokenHash: string;
  readonly merchantId: MerchantId;
  readonly expiresAt: Date;
  readonly createdAt: Date;
  /** Monotonic write version (#175). A merchant session is immutable, so it stays 0. */
  readonly version?: number;
}

/**
 * A signed-in merchant session. The token is 32 random bytes (256 bits), so a stolen database
 * cannot be replayed without also deriving the token; only its digest is kept here.
 */
export class MerchantSession {
  private constructor(private readonly state: MerchantSessionSnapshot) {}

  static restore(snapshot: MerchantSessionSnapshot): MerchantSession {
    return new MerchantSession({ ...snapshot, version: snapshot.version ?? 0 });
  }

  static issue(props: {
    readonly merchantId: MerchantId;
    readonly tokenHash: string;
    readonly now: Date;
    /** Defaults to 12 hours; tests shorten it to exercise expiry. */
    readonly ttlSeconds?: number;
  }): Result<MerchantSession, MerchantSessionError> {
    if (!MERCHANT_TOKEN_HASH_PATTERN.test(props.tokenHash)) return err('invalid-token-hash');
    const ttl = props.ttlSeconds ?? MERCHANT_SESSION_TTL_SECONDS;
    return ok(
      new MerchantSession({
        tokenHash: props.tokenHash,
        merchantId: props.merchantId,
        expiresAt: new Date(props.now.getTime() + ttl * 1_000),
        createdAt: props.now,
        version: 0,
      }),
    );
  }

  get tokenHash(): string {
    return this.state.tokenHash;
  }
  get merchantId(): MerchantId {
    return this.state.merchantId;
  }
  get expiresAt(): Date {
    return this.state.expiresAt;
  }
  get createdAt(): Date {
    return this.state.createdAt;
  }

  /** The write version loaded with this snapshot; a versioned save must pass it back (#175). */
  get version(): number {
    return this.state.version ?? 0;
  }

  /** Expired at `now` or earlier: the boundary instant is already invalid. */
  isExpired(now: Date): boolean {
    return now.getTime() >= this.state.expiresAt.getTime();
  }

  toSnapshot(): MerchantSessionSnapshot {
    return this.state;
  }
}
