import { MerchantSession, merchantId } from '@al-tiro/domain';
import { describe, expect, it } from 'vitest';
import { HashedMerchantTokens } from '../../../src/adapters/auth/hashed-merchant-tokens.js';
import { InMemoryMerchantSessionRepository } from '../../../src/adapters/persistence/in-memory/in-memory-merchant-session-repository.js';
import { SignOutMerchant } from '../../../src/application/use-cases/merchant/sign-out-merchant.js';

const NOW = new Date('2026-12-02T12:00:00.000Z');

/** A real session row for a real opaque token, stored by its digest. */
const aSession = async (sessions: InMemoryMerchantSessionRepository, token: string) => {
  const tokens = new HashedMerchantTokens();
  const session = MerchantSession.issue({
    merchantId: merchantId('merchant-katia'),
    tokenHash: await tokens.digest(token),
    now: NOW,
  });
  if (!session.ok) throw new Error(session.error);
  await sessions.save(session.value);
  return session.value;
};

describe('SignOutMerchant', () => {
  it('revokes the session behind the presented token by its digest', async () => {
    const sessions = new InMemoryMerchantSessionRepository();
    const kept = await aSession(sessions, 'token-que-sigue-viva');
    await aSession(sessions, 'token-a-revocar');
    const tokens = new HashedMerchantTokens();
    const signOut = new SignOutMerchant({ sessions, tokens });

    await signOut.execute('token-a-revocar');

    expect(await sessions.findByTokenHash(await tokens.digest('token-a-revocar'))).toBeNull();
    // The other session of the same merchant is untouched.
    expect((await sessions.findByTokenHash(kept.tokenHash))?.merchantId).toBe('merchant-katia');
  });

  it('is a no-op for an absent, empty or unknown token', async () => {
    const sessions = new InMemoryMerchantSessionRepository();
    const kept = await aSession(sessions, 'token-vigente');
    const signOut = new SignOutMerchant({ sessions, tokens: new HashedMerchantTokens() });

    await signOut.execute(null);
    await signOut.execute('');
    await signOut.execute('token-que-nunca-existio');

    expect((await sessions.findByTokenHash(kept.tokenHash))?.tokenHash).toBe(kept.tokenHash);
  });

  it('can revoke the same token twice without failing (idempotent sign-out)', async () => {
    const sessions = new InMemoryMerchantSessionRepository();
    await aSession(sessions, 'token-a-revocar');
    const tokens = new HashedMerchantTokens();
    const signOut = new SignOutMerchant({ sessions, tokens });

    await expect(signOut.execute('token-a-revocar')).resolves.toBeUndefined();
    await expect(signOut.execute('token-a-revocar')).resolves.toBeUndefined();
    expect(await sessions.findByTokenHash(await tokens.digest('token-a-revocar'))).toBeNull();
  });
});
