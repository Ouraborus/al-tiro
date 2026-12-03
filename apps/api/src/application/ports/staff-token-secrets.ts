/**
 * Port: generating and hashing staff bearer tokens (#191). Kept out of the domain because it
 * needs `node:crypto`; the domain only handles the hash.
 */
export interface IssuedStaffToken {
  /** The secret shown once at issuance. Never stored, never logged. */
  readonly token: string;
  /** SHA-256 as lowercase hex: what the repository and the aggregate keep. */
  readonly tokenHash: string;
}

export interface StaffTokenSecrets {
  /** 32 random bytes, URL-safe: 256 bits of entropy, like a merchant session. */
  issue(): Promise<IssuedStaffToken>;
  /** SHA-256 hex of a presented credential, for the repository lookup. */
  digest(credential: string): Promise<string>;
  /** Constant-time comparison of a stored hash and a presented credential. */
  matches(tokenHash: string, credential: string): Promise<boolean>;
}
