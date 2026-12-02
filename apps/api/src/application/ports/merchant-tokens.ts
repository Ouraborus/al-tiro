/**
 * Port: opaque merchant session tokens.
 *
 * The API hands the raw token to the merchant once and stores only its SHA-256 digest. Both
 * signing in and authenticating go through this port, so the digest algorithm is an adapter
 * detail (real: `node:crypto`; deterministic in tests).
 */
export interface IssuedMerchantToken {
  /** The bearer token shown to the merchant. Never stored, never logged. */
  readonly token: string;
  /** SHA-256 lowercase hex of `token`: the only form persisted. */
  readonly tokenHash: string;
}

export interface MerchantTokens {
  issue(): Promise<IssuedMerchantToken>;
  /** Deterministic digest used to look a presented token up. */
  digest(token: string): Promise<string>;
}
