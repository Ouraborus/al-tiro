import type { MerchantTokens } from '../../ports/merchant-tokens.js';
import type { MerchantSessionRepository } from '../../ports/repositories/merchant-session-repository.js';

export interface SignOutMerchantDependencies {
  readonly sessions: MerchantSessionRepository;
  readonly tokens: MerchantTokens;
}

/**
 * Revokes the merchant session behind a presented credential (sign-out, #116).
 *
 * The raw token never reaches persistence: it is digested with the same `MerchantTokens` used to
 * authenticate, and only the digest is deleted. Deliberately infallible:
 *
 * - an absent or empty credential is a no-op (a browser that already lost the cookie still gets
 *   a successful, idempotent sign-out);
 * - an unknown or already-revoked digest deletes nothing;
 * - signing out twice answers the same, so the endpoint never reveals whether a session existed.
 *
 * The HTTP cookie is cleared by the route, not here: the application layer knows nothing about
 * transports.
 */
export class SignOutMerchant {
  constructor(private readonly deps: SignOutMerchantDependencies) {}

  async execute(token: string | null): Promise<void> {
    if (token === null || token.length === 0) return;
    const tokenHash = await this.deps.tokens.digest(token);
    await this.deps.sessions.deleteByTokenHash(tokenHash);
  }
}
