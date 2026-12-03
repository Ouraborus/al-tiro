import { describe, expect, it } from 'vitest';
import { merchantId } from '../shared/ids.js';
import {
  MAX_IDENTITY_SUBJECT_LENGTH,
  MerchantIdentity,
  GOOGLE_IDENTITY_PROVIDER,
  type MerchantIdentitySnapshot,
} from './merchant-identity.js';

const now = new Date('2026-12-01T12:00:00.000Z');

const link = (overrides: { subject?: string; email?: string; provider?: 'google' } = {}) =>
  MerchantIdentity.link({
    provider: overrides.provider ?? GOOGLE_IDENTITY_PROVIDER,
    subject: overrides.subject ?? 'google-subject-1',
    merchantId: merchantId('merchant-1'),
    email: overrides.email ?? ' Katia@Example.com ',
    now,
  });

const linkOk = (overrides: { subject?: string; email?: string } = {}): MerchantIdentity => {
  const result = link(overrides);
  if (!result.ok) throw new Error(`fixture: ${result.error}`);
  return result.value;
};

describe('MerchantIdentity', () => {
  it('links a Google subject to a merchant with a normalized email', () => {
    expect(linkOk().toSnapshot()).toEqual({
      provider: 'google',
      subject: 'google-subject-1',
      merchantId: 'merchant-1',
      email: 'katia@example.com',
      createdAt: now,
    });
    expect(linkOk().provider).toBe('google');
    expect(linkOk().subject).toBe('google-subject-1');
    expect(linkOk().merchantId).toBe('merchant-1');
    expect(linkOk().email).toBe('katia@example.com');
    expect(linkOk().createdAt).toEqual(now);
  });

  it('trims the subject and rejects an empty or oversized one', () => {
    expect(linkOk({ subject: '  google-subject-1  ' }).subject).toBe('google-subject-1');
    expect(link({ subject: '   ' })).toEqual({ ok: false, error: 'invalid-subject' });
    expect(link({ subject: 'x'.repeat(MAX_IDENTITY_SUBJECT_LENGTH + 1) })).toEqual({
      ok: false,
      error: 'invalid-subject',
    });
    expect(link({ subject: 'x'.repeat(MAX_IDENTITY_SUBJECT_LENGTH) }).ok).toBe(true);
  });

  it('rejects a provider this build does not support', () => {
    // Stored values are not typed: a row written by a newer version must not be trusted blindly.
    expect(link({ provider: 'apple' as 'google' })).toEqual({ ok: false, error: 'invalid-provider' });
  });

  it.each(['sin-arroba', 'a@b', 'a b@example.com', `${'x'.repeat(250)}@example.com`])(
    'rejects the asserted email %j',
    (email) => {
      expect(link({ email })).toEqual({ ok: false, error: 'invalid-email' });
    },
  );

  it('restores a snapshot, normalising subject and email', () => {
    const snapshot: MerchantIdentitySnapshot = {
      provider: 'google',
      subject: '  google-subject-1 ',
      merchantId: merchantId('merchant-1'),
      email: '  KATIA@Example.COM ',
      createdAt: now,
    };
    const restored = MerchantIdentity.restore(snapshot);
    expect(restored.subject).toBe('google-subject-1');
    expect(restored.email).toBe('katia@example.com');
    expect(restored.toSnapshot()).toEqual({
      ...snapshot,
      subject: 'google-subject-1',
      email: 'katia@example.com',
    });
  });

  it('matches only its own provider and subject', () => {
    const identity = linkOk();
    expect(identity.matches('google', 'google-subject-1')).toBe(true);
    expect(identity.matches('google', ' google-subject-1 ')).toBe(true);
    expect(identity.matches('google', 'google-subject-2')).toBe(false);
  });
});
