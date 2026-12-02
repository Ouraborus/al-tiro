import { Merchant, MerchantSession, merchantId } from '@al-tiro/domain';
import { FixedClock } from '@al-tiro/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { HashedMerchantTokens } from '../../../src/adapters/auth/hashed-merchant-tokens.js';
import { SessionMerchantAuthenticator } from '../../../src/adapters/auth/session-merchant-authenticator.js';
import { inMemoryRepositories } from '../../../src/adapters/persistence/in-memory/in-memory-repositories.js';
import type { Repositories } from '../../../src/application/ports/repositories/index.js';

const NOW = '2026-12-01T12:00:00.000Z';
const MERCHANT = merchantId('merchant-1');

describe('SessionMerchantAuthenticator', () => {
  let repos: Repositories;
  let clock: FixedClock;
  let tokens: HashedMerchantTokens;
  let auth: SessionMerchantAuthenticator;

  beforeEach(async () => {
    repos = inMemoryRepositories();
    clock = new FixedClock(NOW);
    tokens = new HashedMerchantTokens();
    auth = new SessionMerchantAuthenticator({
      merchants: repos.merchants,
      sessions: repos.merchantSessions,
      tokens,
      clock,
    });

    const merchant = Merchant.register({
      id: MERCHANT,
      name: 'Katia Pérez',
      email: 'katia@example.com',
      password: { hash: 'a'.repeat(128), salt: 'b'.repeat(32) },
      now: clock.now(),
    });
    if (!merchant.ok) throw new Error('fixture');
    await repos.merchants.save(merchant.value);
  });

  const startSession = async (ttlSeconds = 3600): Promise<string> => {
    const issued = await tokens.issue();
    const session = MerchantSession.issue({
      merchantId: MERCHANT,
      tokenHash: issued.tokenHash,
      now: clock.now(),
      ttlSeconds,
    });
    if (!session.ok) throw new Error('fixture');
    await repos.merchantSessions.save(session.value);
    return issued.token;
  };

  it('resolves a valid session token to its merchant', async () => {
    const token = await startSession();
    expect((await auth.authenticate(token))?.id).toBe(MERCHANT);
  });

  it('refuses an unknown or empty credential', async () => {
    expect(await auth.authenticate('no-existe')).toBeNull();
    expect(await auth.authenticate('')).toBeNull();
  });

  it('refuses an expired session', async () => {
    const token = await startSession(60);
    clock.advance(60_000);
    expect(await auth.authenticate(token)).toBeNull();
  });

  it('keeps sessions of deleted merchants unusable', async () => {
    const token = await startSession();
    repos = inMemoryRepositories();
    auth = new SessionMerchantAuthenticator({
      merchants: repos.merchants,
      sessions: repos.merchantSessions,
      tokens,
      clock,
    });
    expect(await auth.authenticate(token)).toBeNull();
  });
});
