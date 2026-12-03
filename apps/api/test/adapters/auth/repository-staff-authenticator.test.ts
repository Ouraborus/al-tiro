import { FixedClock, SequentialIds } from '@al-tiro/testing';
import { StaffToken, staffTokenId, storeId } from '@al-tiro/domain';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { HashedStaffTokens } from '../../../src/adapters/auth/hashed-staff-tokens.js';
import { RepositoryStaffAuthenticator } from '../../../src/adapters/auth/repository-staff-authenticator.js';
import { StaticStaffAuthenticator } from '../../../src/adapters/auth/static-staff-authenticator.js';
import { inMemoryRepositories } from '../../../src/adapters/persistence/in-memory/in-memory-repositories.js';
import type { Repositories } from '../../../src/application/ports/repositories/index.js';

const NOW = new Date('2026-12-01T12:00:00.000Z');
const STORE = storeId('store-demo');

describe('RepositoryStaffAuthenticator (#191)', () => {
  let repos: Repositories;
  let secrets: HashedStaffTokens;
  let clock: FixedClock;
  let ids: SequentialIds;
  let auth: RepositoryStaffAuthenticator;

  const issuedToken = async (label = 'Katia mostrador', hash = 'a'.repeat(64)) => {
    const issued = await secrets.issue();
    const token = StaffToken.issue({
      id: staffTokenId(ids.next()),
      storeId: STORE,
      label,
      tokenHash: hash === 'a'.repeat(64) ? issued.tokenHash : hash,
      now: clock.now(),
    });
    if (!token.ok) throw new Error(token.error);
    await repos.staffTokens.save(token.value);
    return { token: token.value, credential: issued.token };
  };

  beforeEach(() => {
    repos = inMemoryRepositories();
    secrets = new HashedStaffTokens();
    clock = new FixedClock(NOW.toISOString());
    ids = new SequentialIds('staff-token');
    auth = new RepositoryStaffAuthenticator({
      tokens: repos.staffTokens,
      secrets,
      clock,
      fallback: new StaticStaffAuthenticator([{ token: 'env-bootstrap-token', storeId: STORE }]),
    });
  });

  it('accepts an issued token, identifies the credential and records the last use', async () => {
    const { token, credential } = await issuedToken();

    expect(await auth.authenticate(credential)).toEqual({
      storeId: STORE,
      tokenId: token.id,
      label: 'Katia mostrador',
    });
    const stored = await repos.staffTokens.findById(token.id);
    expect(stored?.lastUsedAt).toEqual(NOW);
  });

  it('rejects a revoked token immediately, without falling back to the environment', async () => {
    const { token, credential } = await issuedToken();
    await repos.staffTokens.save(token.revoke(NOW));

    expect(await auth.authenticate(credential)).toBeNull();
  });

  it('answers the same for an unknown and a revoked token, so neither says which it was', async () => {
    const { token, credential } = await issuedToken();
    await repos.staffTokens.save(token.revoke(NOW));
    const revoked = await auth.authenticate(credential);
    const unknown = await auth.authenticate('not-a-known-token');

    expect(revoked).toBeNull();
    expect(unknown).toBeNull();
  });

  it('keeps the environment tokens as a documented bootstrap fallback', async () => {
    expect(await auth.authenticate('env-bootstrap-token')).toEqual({ storeId: STORE });
    // A token that only the environment knows never touches the repository.
    const save = vi.spyOn(repos.staffTokens, 'save');
    expect(await auth.authenticate('env-bootstrap-token')).not.toBeNull();
    expect(save).not.toHaveBeenCalled();
  });

  it('does not authenticate an empty credential', async () => {
    expect(await auth.authenticate('')).toBeNull();
  });
});
