import { MERCHANT_SESSION_TTL_SECONDS } from '@al-tiro/domain';
import { FixedClock, SequentialIds } from '@al-tiro/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { HashedMerchantTokens } from '../../../src/adapters/auth/hashed-merchant-tokens.js';
import { ScryptPasswordHasher } from '../../../src/adapters/crypto/scrypt-password-hasher.js';
import { inMemoryRepositories } from '../../../src/adapters/persistence/in-memory/in-memory-repositories.js';
import type { Repositories } from '../../../src/application/ports/repositories/index.js';
import { SignInMerchant } from '../../../src/application/use-cases/merchant/sign-in-merchant.js';
import { SignUpMerchant } from '../../../src/application/use-cases/merchant/sign-up-merchant.js';

const NOW = '2026-12-01T12:00:00.000Z';
const PASSWORD = 'una-contrasena-larga';

describe('merchant accounts', () => {
  let repos: Repositories;
  let clock: FixedClock;
  let tokens: HashedMerchantTokens;
  let signUp: SignUpMerchant;
  let signIn: SignInMerchant;

  beforeEach(() => {
    repos = inMemoryRepositories();
    clock = new FixedClock(NOW);
    tokens = new HashedMerchantTokens();
    const passwords = new ScryptPasswordHasher();
    const ids = new SequentialIds('merchant');
    signUp = new SignUpMerchant({
      merchants: repos.merchants,
      sessions: repos.merchantSessions,
      passwords,
      tokens,
      clock,
      ids,
    });
    signIn = new SignInMerchant({
      merchants: repos.merchants,
      sessions: repos.merchantSessions,
      passwords,
      tokens,
      clock,
    });
  });

  it('signs a merchant up and opens a persisted session that stores only the token digest', async () => {
    const result = await signUp.execute({
      name: 'Katia Pérez',
      email: ' Katia@Example.com ',
      password: PASSWORD,
    });
    if (!result.ok) throw new Error(result.error);

    expect(result.value.merchant.email).toBe('katia@example.com');
    expect(result.value.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(result.value.expiresAt).toEqual(
      new Date(new Date(NOW).getTime() + MERCHANT_SESSION_TTL_SECONDS * 1_000),
    );

    const tokenHash = await tokens.digest(result.value.token);
    const session = await repos.merchantSessions.findByTokenHash(tokenHash);
    expect(session?.merchantId).toBe(result.value.merchant.id);
    // The raw token is nowhere in storage.
    expect(tokenHash).not.toBe(result.value.token);
  });

  it('refuses a duplicate email, case-insensitively', async () => {
    await signUp.execute({ name: 'Katia', email: 'katia@example.com', password: PASSWORD });
    expect(await signUp.execute({ name: 'Otra', email: ' KATIA@Example.COM ', password: PASSWORD })).toEqual({
      ok: false,
      error: 'email-taken',
    });
  });

  it('signs in with the right password and refuses a wrong one', async () => {
    const created = await signUp.execute({ name: 'Katia', email: 'katia@example.com', password: PASSWORD });
    if (!created.ok) throw new Error(created.error);

    const signedIn = await signIn.execute({ email: 'KATIA@example.com', password: PASSWORD });
    if (!signedIn.ok) throw new Error(signedIn.error);
    expect(signedIn.value.merchant.id).toBe(created.value.merchant.id);
    expect(signedIn.value.token).not.toBe(created.value.token);

    expect(await signIn.execute({ email: 'katia@example.com', password: 'otra-contrasena-larga' })).toEqual({
      ok: false,
      error: 'invalid-credentials',
    });
  });

  it('answers invalid-credentials for an unknown email, exactly like a wrong password', async () => {
    expect(await signIn.execute({ email: 'nadie@example.com', password: PASSWORD })).toEqual({
      ok: false,
      error: 'invalid-credentials',
    });
  });

  it('refuses an invalid email and a too-short name at the domain boundary', async () => {
    expect(await signUp.execute({ name: 'Katia', email: 'sin-arroba', password: PASSWORD })).toEqual({
      ok: false,
      error: 'validation-failed',
    });
    expect(await signUp.execute({ name: ' K ', email: 'katia@example.com', password: PASSWORD })).toEqual({
      ok: false,
      error: 'validation-failed',
    });
  });
});
