import type { Merchant } from '@al-tiro/domain';
import type { Clock } from '../../application/ports/clock.js';
import type { MerchantAuthenticator } from '../../application/ports/merchant-authenticator.js';
import type { MerchantTokens } from '../../application/ports/merchant-tokens.js';
import type { MerchantRepository } from '../../application/ports/repositories/merchant-repository.js';
import type { MerchantSessionRepository } from '../../application/ports/repositories/merchant-session-repository.js';

export interface SessionMerchantAuthenticatorDependencies {
  readonly merchants: MerchantRepository;
  readonly sessions: MerchantSessionRepository;
  readonly tokens: MerchantTokens;
  readonly clock: Clock;
}

/**
 * Database-backed merchant authentication (real adapter). Hash the presented token, look the
 * session up by digest, reject it when expired and load its merchant.
 *
 * Deliberately separate from the staff authenticator: merchant routes accept only merchant
 * sessions, and the credentials are not interchangeable.
 */
export class SessionMerchantAuthenticator implements MerchantAuthenticator {
  constructor(private readonly deps: SessionMerchantAuthenticatorDependencies) {}

  async authenticate(credential: string): Promise<Merchant | null> {
    if (credential.length === 0) return null;
    const tokenHash = await this.deps.tokens.digest(credential);
    const session = await this.deps.sessions.findByTokenHash(tokenHash);
    if (!session || session.isExpired(this.deps.clock.now())) return null;
    const merchant = await this.deps.merchants.findById(session.merchantId);
    // A disabled account is never returned by an authenticator (#336): even a session that
    // somehow outlived the removal does not authenticate anything.
    return merchant?.isDisabled ? null : merchant;
  }
}
