import { MerchantSession, type Merchant } from '@al-tiro/domain';
import type { Clock } from '../ports/clock.js';
import type { MerchantTokens } from '../ports/merchant-tokens.js';
import type { MerchantSessionRepository } from '../ports/repositories/merchant-session-repository.js';

export interface MerchantSessionDependencies {
  readonly sessions: MerchantSessionRepository;
  readonly tokens: MerchantTokens;
  readonly clock: Clock;
}

/** What sign-up and sign-in hand back to the HTTP layer: the token exactly once. */
export interface OpenedMerchantSession {
  readonly token: string;
  readonly merchant: Merchant;
  readonly expiresAt: Date;
}

/**
 * Issues an opaque session token and persists only its digest. Shared by sign-up and sign-in so
 * both open sessions the same way (TTL, token format, expiry boundary).
 */
export async function openMerchantSession(
  deps: MerchantSessionDependencies,
  merchant: Merchant,
): Promise<OpenedMerchantSession> {
  const issued = await deps.tokens.issue();
  const now = deps.clock.now();
  const session = MerchantSession.issue({
    merchantId: merchant.id,
    tokenHash: issued.tokenHash,
    now,
  });
  // The token adapter and the domain agree on SHA-256; a mismatch is a programming error.
  if (!session.ok) throw new Error(`Could not issue a merchant session: ${session.error}`);
  await deps.sessions.save(session.value);
  return { token: issued.token, merchant, expiresAt: session.value.expiresAt };
}
