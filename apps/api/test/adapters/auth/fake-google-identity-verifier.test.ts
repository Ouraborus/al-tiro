import { describe, expect, it } from 'vitest';
import { FakeGoogleIdentityVerifier } from '../../../src/adapters/auth/fake-google-identity-verifier.js';

const IDENTITY = {
  subject: 'google-subject-1',
  email: 'katia@example.com',
  name: 'Katia Pérez',
  emailVerified: true as const,
};

describe('FakeGoogleIdentityVerifier', () => {
  it('verifies only tokens registered with it', async () => {
    const verifier = new FakeGoogleIdentityVerifier();
    verifier.registerToken('token-valid', IDENTITY);

    expect(await verifier.verify('token-valid')).toEqual({ ok: true, value: IDENTITY });
    expect(await verifier.verify('token-unknown')).toEqual({ ok: false, error: 'invalid-token' });
    expect(await verifier.verify('')).toEqual({ ok: false, error: 'invalid-token' });
  });

  it('replaces an identity registered for the same token', async () => {
    const verifier = new FakeGoogleIdentityVerifier();
    verifier.registerToken('token-valid', IDENTITY);
    verifier.registerToken('token-valid', { ...IDENTITY, email: 'otra@example.com' });
    expect(await verifier.verify('token-valid')).toEqual({
      ok: true,
      value: { ...IDENTITY, email: 'otra@example.com' },
    });
  });

  it('scripts the provider-unavailable path and clears it', async () => {
    const verifier = new FakeGoogleIdentityVerifier();
    verifier.registerToken('token-valid', IDENTITY);
    verifier.scriptProviderUnavailable();
    expect(await verifier.verify('token-valid')).toEqual({ ok: false, error: 'provider-unavailable' });

    verifier.scriptProviderUnavailable(false);
    expect((await verifier.verify('token-valid')).ok).toBe(true);
  });

  it('forgets tokens and scripts on reset', async () => {
    const verifier = new FakeGoogleIdentityVerifier();
    verifier.registerToken('token-valid', IDENTITY);
    verifier.scriptProviderUnavailable();
    verifier.reset();
    expect(await verifier.verify('token-valid')).toEqual({ ok: false, error: 'invalid-token' });
  });
});
