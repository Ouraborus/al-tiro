import type { Clock } from '@al-tiro/domain';
import type { StaffAuthenticator, StaffIdentity } from '../../application/ports/staff-authenticator.js';
import type { StaffTokenRepository } from '../../application/ports/repositories/index.js';
import type { StaffTokenSecrets } from '../../application/ports/staff-token-secrets.js';

export interface RepositoryStaffAuthenticatorDependencies {
  readonly tokens: StaffTokenRepository;
  readonly secrets: StaffTokenSecrets;
  readonly clock: Clock;
  /**
   * Deprecated bootstrap path: `STAFF_TOKENS` from the environment keeps the demo working until
   * every store has repository tokens (documented in docs/OPERATIONS.md, #191).
   */
  readonly fallback?: StaffAuthenticator;
  /** Test seam: called after a successful repository authentication, for error-free observability. */
  readonly onAuthenticated?: (identity: StaffIdentity) => void;
}

/**
 * Authenticates staff bearer tokens against the repository (#191). Order matters:
 *
 * 1. Digest the presented credential and look it up by hash.
 * 2. If a row exists, compare in constant time. A revoked row **fails closed** and never falls
 *    back to the environment: revoking a token must stop it immediately.
 * 3. On success, record `lastUsedAt` and return the identity with the token id/label so exit checks
 *    can store which credential was used.
 * 4. Only when no row exists, try the deprecated environment fallback.
 */
export class RepositoryStaffAuthenticator implements StaffAuthenticator {
  constructor(private readonly deps: RepositoryStaffAuthenticatorDependencies) {}

  async authenticate(credential: string): Promise<StaffIdentity | null> {
    if (credential.length === 0) return null;

    const tokenHash = await this.deps.secrets.digest(credential);
    const stored = await this.deps.tokens.findByTokenHash(tokenHash);
    if (stored !== null) {
      // Defense in depth: the row was found by digest, compare again in constant time.
      if (!(await this.deps.secrets.matches(stored.tokenHash, credential))) return null;
      if (stored.isRevoked) return null;
      await this.deps.tokens.save(stored.recordUse(this.deps.clock.now()));
      const identity: StaffIdentity = {
        storeId: stored.storeId,
        tokenId: stored.id,
        label: stored.label,
      };
      this.deps.onAuthenticated?.(identity);
      return identity;
    }

    return (await this.deps.fallback?.authenticate(credential)) ?? null;
  }
}
