import { err, ok, type Result } from '../shared/result.js';
import type { StaffTokenId, StoreId } from '../shared/ids.js';

/** SHA-256 as lowercase hex: the only form of a staff bearer token that is ever persisted. */
export const STAFF_TOKEN_HASH_PATTERN = /^[a-f0-9]{64}$/;

export const MIN_STAFF_TOKEN_LABEL = 2;
export const MAX_STAFF_TOKEN_LABEL = 80;

export type StaffTokenError = 'invalid-label' | 'invalid-token-hash';

export interface StaffTokenSnapshot {
  readonly id: StaffTokenId;
  readonly storeId: StoreId;
  /** Who the token belongs to, shown to operators ("Guardia turno tarde"). Never a secret. */
  readonly label: string;
  /** SHA-256 of the opaque bearer token. The token itself is shown once and never stored. */
  readonly tokenHash: string;
  readonly createdAt: Date;
  readonly lastUsedAt: Date | null;
  readonly revokedAt: Date | null;
}

/**
 * One staff credential per person/device (#191). Staff access used to be a single environment
 * token per store, which could only be rotated by redeploying; a `StaffToken` is issued and
 * revoked at runtime, records when it was last used, and carries a label for the audit trail.
 *
 * The domain only ever sees the hash: generating the token and hashing it is behind the
 * `StaffTokenSecrets` port, so this aggregate stays pure.
 */
export class StaffToken {
  private constructor(private readonly state: StaffTokenSnapshot) {}

  static restore(snapshot: StaffTokenSnapshot): StaffToken {
    return new StaffToken(snapshot);
  }

  static issue(props: {
    readonly id: StaffTokenId;
    readonly storeId: StoreId;
    readonly label: string;
    readonly tokenHash: string;
    readonly now: Date;
  }): Result<StaffToken, StaffTokenError> {
    const label = props.label.trim().replace(/\s+/g, ' ');
    if (label.length < MIN_STAFF_TOKEN_LABEL || label.length > MAX_STAFF_TOKEN_LABEL) {
      return err('invalid-label');
    }
    if (!STAFF_TOKEN_HASH_PATTERN.test(props.tokenHash)) return err('invalid-token-hash');
    return ok(
      new StaffToken({
        id: props.id,
        storeId: props.storeId,
        label,
        tokenHash: props.tokenHash,
        createdAt: props.now,
        lastUsedAt: null,
        revokedAt: null,
      }),
    );
  }

  get id(): StaffTokenId {
    return this.state.id;
  }
  get storeId(): StoreId {
    return this.state.storeId;
  }
  get label(): string {
    return this.state.label;
  }
  get tokenHash(): string {
    return this.state.tokenHash;
  }
  get createdAt(): Date {
    return this.state.createdAt;
  }
  get lastUsedAt(): Date | null {
    return this.state.lastUsedAt;
  }
  get revokedAt(): Date | null {
    return this.state.revokedAt;
  }
  get isRevoked(): boolean {
    return this.state.revokedAt !== null;
  }

  /** Records a successful authentication. A revoked token never starts working again. */
  recordUse(now: Date): StaffToken {
    if (this.isRevoked) return this;
    return new StaffToken({ ...this.state, lastUsedAt: now });
  }

  /** Revokes the credential. Idempotent: the first revocation instant is kept. */
  revoke(now: Date): StaffToken {
    if (this.isRevoked) return this;
    return new StaffToken({ ...this.state, revokedAt: now });
  }

  toSnapshot(): StaffTokenSnapshot {
    return this.state;
  }
}
