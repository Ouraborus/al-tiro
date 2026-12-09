import { Merchant, merchantId } from '@al-tiro/domain';
import { FixedClock, SequentialIds } from '@al-tiro/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { FakeGoogleIdentityVerifier } from '../../../src/adapters/auth/fake-google-identity-verifier.js';
import { HashedMerchantTokens } from '../../../src/adapters/auth/hashed-merchant-tokens.js';
import { ScryptPasswordHasher } from '../../../src/adapters/crypto/scrypt-password-hasher.js';
import { inMemoryRepositories } from '../../../src/adapters/persistence/in-memory/in-memory-repositories.js';
import { IdentityInUseError, type Repositories } from '../../../src/application/ports/repositories/index.js';
import { SignInMerchant } from '../../../src/application/use-cases/merchant/sign-in-merchant.js';
import { SignInMerchantWithGoogle } from '../../../src/application/use-cases/merchant/sign-in-merchant-with-google.js';
import { SignUpMerchant } from '../../../src/application/use-cases/merchant/sign-up-merchant.js';

const NOW = '2026-12-01T12:00:00.000Z';
const PASSWORD = 'una-contrasena-larga';

describe('SignInMerchantWithGoogle', () => {
  let repos: Repositories;
  let clock: FixedClock;
  let ids: SequentialIds;
  let tokens: HashedMerchantTokens;
  let passwords: ScryptPasswordHasher;
  let verifier: FakeGoogleIdentityVerifier;
  let signInWithGoogle: SignInMerchantWithGoogle;
  let signIn: SignInMerchant;
  let signUp: SignUpMerchant;

  const googleToken = (
    token: string,
    overrides: { subject?: string; email?: string; name?: string | null } = {},
  ) => {
    const identity = {
      subject: overrides.subject ?? 'google-subject-1',
      email: overrides.email ?? 'katia@example.com',
      name: overrides.name === undefined ? 'Katia Pérez' : overrides.name,
      emailVerified: true as const,
    };
    verifier.registerToken(token, identity);
    return identity;
  };

  beforeEach(() => {
    repos = inMemoryRepositories();
    clock = new FixedClock(NOW);
    ids = new SequentialIds('merchant');
    tokens = new HashedMerchantTokens();
    passwords = new ScryptPasswordHasher();
    verifier = new FakeGoogleIdentityVerifier();
    signInWithGoogle = new SignInMerchantWithGoogle({
      verifier,
      identities: repos.merchantIdentities,
      merchants: repos.merchants,
      sessions: repos.merchantSessions,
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
    signUp = new SignUpMerchant({
      merchants: repos.merchants,
      sessions: repos.merchantSessions,
      passwords,
      tokens,
      clock,
      ids,
    });
  });

  it('creates a passwordless merchant, links the identity and opens a persisted session', async () => {
    googleToken('google-token');
    const result = await signInWithGoogle.execute({ idToken: 'google-token' });
    if (!result.ok) throw new Error(result.error);

    expect(result.value.merchant.email).toBe('katia@example.com');
    expect(result.value.merchant.name).toBe('Katia Pérez');
    // No password is stored for a Google-created account.
    expect(result.value.merchant.password).toBeNull();
    expect(result.value.token).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const identity = await repos.merchantIdentities.find('google', 'google-subject-1');
    expect(identity?.merchantId).toBe(result.value.merchant.id);
    expect(identity?.email).toBe('katia@example.com');

    const session = await repos.merchantSessions.findByTokenHash(await tokens.digest(result.value.token));
    expect(session?.merchantId).toBe(result.value.merchant.id);
    expect(await repos.merchants.findByEmail('katia@example.com')).not.toBeNull();
  });

  it('creates a buyer when a shopper arrives from a store through Google (#301)', async () => {
    googleToken('google-token');
    const result = await signInWithGoogle.execute({ idToken: 'google-token', role: 'buyer' });
    if (!result.ok) throw new Error(result.error);

    expect(result.value.merchant.role).toBe('buyer');
    expect(result.value.merchant.storeId).toBeNull();
  });

  it('ignores a role a person may not self-assign (#301)', async () => {
    googleToken('google-token');
    // The HTTP contract only accepts buyer/seller; a direct caller must still not mint an admin.
    const result = await signInWithGoogle.execute({ idToken: 'google-token', role: 'admin' });
    if (!result.ok) throw new Error(result.error);

    expect(result.value.merchant.role).toBe('seller');
  });

  it('never changes the role of an existing account (#301)', async () => {
    googleToken('google-token-1');
    const first = await signInWithGoogle.execute({ idToken: 'google-token-1' });
    if (!first.ok) throw new Error(first.error);
    expect(first.value.merchant.role).toBe('seller');

    // Same verified email, different Google subject: the identity is linked to the seller account.
    googleToken('google-token-2', { subject: 'google-subject-2' });
    const second = await signInWithGoogle.execute({ idToken: 'google-token-2', role: 'buyer' });
    if (!second.ok) throw new Error(second.error);

    expect(second.value.merchant.id).toBe(first.value.merchant.id);
    expect(second.value.merchant.role).toBe('seller');
  });

  it('signs the returning identity in without a duplicate merchant, even with another email casing', async () => {
    googleToken('google-token-1');
    const first = await signInWithGoogle.execute({ idToken: 'google-token-1' });
    if (!first.ok) throw new Error(first.error);

    // Google can hand a different casing (or a newer email) in a later token: the stored identity
    // wins and the merchant email does not move.
    googleToken('google-token-2', { email: '  KATIA@Example.com ' });
    const second = await signInWithGoogle.execute({ idToken: 'google-token-2' });
    if (!second.ok) throw new Error(second.error);

    expect(second.value.merchant.id).toBe(first.value.merchant.id);
    expect(second.value.merchant.email).toBe('katia@example.com');
    // Two different sessions for the same account.
    expect(second.value.token).not.toBe(first.value.token);
  });

  it('refuses to link a Google identity to a password account (#173)', async () => {
    const created = await signUp.execute({ name: 'Katia', email: 'katia@example.com', password: PASSWORD });
    if (!created.ok) throw new Error(created.error);

    googleToken('google-token', { email: ' KATIA@Example.COM ' });
    const google = await signInWithGoogle.execute({ idToken: 'google-token' });

    // A password account has not proven its email: Google's proof must not attach to it (#111).
    expect(google).toEqual({ ok: false, error: 'account-requires-password' });
    expect(await repos.merchantIdentities.find('google', 'google-subject-1')).toBeNull();

    // The attacker's password account is untouched and still opens with the password.
    const owner = await repos.merchants.findByEmail('katia@example.com');
    expect(owner?.id).toBe(created.value.merchant.id);
    expect(owner?.password).not.toBeNull();
    const password = await signIn.execute({ email: 'katia@example.com', password: PASSWORD });
    if (!password.ok) throw new Error(password.error);
    expect(password.value.merchant.id).toBe(created.value.merchant.id);
  });

  it('does not let the account-takeover sequence complete (#173)', async () => {
    // 1. The attacker registers the victim's address with a password of their own.
    const attacker = await signUp.execute({
      name: 'Atacante',
      email: 'victima@example.com',
      password: 'contrasena-del-atacante',
    });
    if (!attacker.ok) throw new Error(attacker.error);

    // 2-3. The victim proves the address with Google, but the identity is not attached.
    googleToken('google-token', { subject: 'victim-google-subject', email: 'victima@example.com' });
    expect(await signInWithGoogle.execute({ idToken: 'google-token' })).toEqual({
      ok: false,
      error: 'account-requires-password',
    });
    expect(await repos.merchantIdentities.find('google', 'victim-google-subject')).toBeNull();

    // 5. The attacker still owns the account and nothing the victim did touched it.
    const owner = await repos.merchants.findByEmail('victima@example.com');
    expect(owner?.id).toBe(attacker.value.merchant.id);
    expect(owner?.name).toBe('Atacante');
    const password = await signIn.execute({
      email: 'victima@example.com',
      password: 'contrasena-del-atacante',
    });
    if (!password.ok) throw new Error(password.error);
    expect(password.value.merchant.id).toBe(attacker.value.merchant.id);
  });

  it('still links a passwordless merchant that owns the verified email (#173)', async () => {
    const passwordless = Merchant.register({
      id: merchantId('merchant-passwordless'),
      name: 'Katia',
      email: 'katia@example.com',
      password: null,
      now: new Date(NOW),
    });
    if (!passwordless.ok) throw new Error(passwordless.error);
    await repos.merchants.save(passwordless.value);

    googleToken('google-token', { email: ' KATIA@Example.COM ' });
    const result = await signInWithGoogle.execute({ idToken: 'google-token' });
    if (!result.ok) throw new Error(result.error);

    // A passwordless account was created by an external identity: linking it is not a takeover.
    expect(result.value.merchant.id).toBe(passwordless.value.id);
    expect((await repos.merchantIdentities.find('google', 'google-subject-1'))?.merchantId).toBe(
      passwordless.value.id,
    );
  });

  it('refuses email + password for a passwordless merchant with the generic invalid-credentials', async () => {
    googleToken('google-token');
    const created = await signInWithGoogle.execute({ idToken: 'google-token' });
    if (!created.ok) throw new Error(created.error);

    // Same answer (and dummy-hash timing) as an unknown email or a wrong password: no enumeration.
    expect(await signIn.execute({ email: 'katia@example.com', password: PASSWORD })).toEqual({
      ok: false,
      error: 'invalid-credentials',
    });
  });

  it('answers identity-provider-unavailable when no verifier is configured', async () => {
    const disabled = new SignInMerchantWithGoogle({ ...deps(), verifier: null });
    expect(await disabled.execute({ idToken: 'anything' })).toEqual({
      ok: false,
      error: 'identity-provider-unavailable',
    });
  });

  it('answers invalid-credentials for an unknown token and identity-provider-unavailable when scripted', async () => {
    expect(await signInWithGoogle.execute({ idToken: 'unknown' })).toEqual({
      ok: false,
      error: 'invalid-credentials',
    });
    googleToken('google-token');
    verifier.scriptProviderUnavailable();
    expect(await signInWithGoogle.execute({ idToken: 'google-token' })).toEqual({
      ok: false,
      error: 'identity-provider-unavailable',
    });
  });

  it.each([
    ['a too-short name', 'x', 'ab@example.com', 'ab'],
    ['an over-long name', 'x'.repeat(81), 'katia@example.com', 'katia'],
    ['no name', null, 'katia@example.com', 'katia'],
  ])('falls back to the email local part for %s', async (_case, name, email, expected) => {
    googleToken('google-token', { name, email });
    const result = await signInWithGoogle.execute({ idToken: 'google-token' });
    if (!result.ok) throw new Error(result.error);
    expect(result.value.merchant.name).toBe(expected);
  });

  it('does not duplicate the merchant when two first-time sign-ins for the same identity race', async () => {
    googleToken('google-token-1', { subject: 'google-subject-race' });
    googleToken('google-token-2', { subject: 'google-subject-race' });

    const [first, second] = await Promise.all([
      signInWithGoogle.execute({ idToken: 'google-token-1' }),
      signInWithGoogle.execute({ idToken: 'google-token-2' }),
    ]);
    if (!first.ok || !second.ok) throw new Error('both sign-ins must succeed');
    expect(second.value.merchant.id).toBe(first.value.merchant.id);
    expect((await repos.merchantIdentities.find('google', 'google-subject-race'))?.merchantId).toBe(
      first.value.merchant.id,
    );
  });

  it('answers internal-error when an identity race cannot recover', async () => {
    const broken: Repositories = {
      ...repos,
      merchantIdentities: {
        find: async () => null,
        save: async (identity) => {
          throw new IdentityInUseError(identity.provider, identity.subject);
        },
      },
    };
    googleToken('google-token');
    const useCase = new SignInMerchantWithGoogle({
      verifier,
      identities: broken.merchantIdentities,
      merchants: repos.merchants,
      sessions: repos.merchantSessions,
      tokens,
      clock,
      ids,
    });
    expect(await useCase.execute({ idToken: 'google-token' })).toEqual({
      ok: false,
      error: 'internal-error',
    });
  });

  function deps() {
    return {
      identities: repos.merchantIdentities,
      merchants: repos.merchants,
      sessions: repos.merchantSessions,
      tokens,
      clock,
      ids,
    };
  }
});
