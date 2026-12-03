import { describe, expect, it } from 'vitest';
import { merchantId } from '../shared/ids.js';
import { Merchant, isValidMerchantEmail, normalizeMerchantEmail, type MerchantPassword } from './merchant.js';

const password: MerchantPassword = { hash: 'a'.repeat(128), salt: 'b'.repeat(32) };
const now = new Date('2026-12-01T12:00:00.000Z');

const register = (overrides: { name?: string; email?: string; password?: MerchantPassword | null } = {}) =>
  Merchant.register({
    id: merchantId('merchant-1'),
    name: overrides.name ?? 'Katia Pérez',
    email: overrides.email ?? 'Katia@Example.com ',
    // `??` would turn an explicit `null` back into the default: keep the two apart.
    password: 'password' in overrides ? (overrides.password ?? null) : password,
    now,
  });

const registerOk = (overrides: { name?: string; email?: string } = {}): Merchant => {
  const result = register(overrides);
  if (!result.ok) throw new Error(`fixture: ${result.error}`);
  return result.value;
};

describe('Merchant', () => {
  it('registers with a normalized, lowercase email and normalised name', () => {
    const merchant = registerOk({ name: '  Katia   Pérez ' });
    expect(merchant.toSnapshot()).toEqual({
      id: 'merchant-1',
      name: 'Katia Pérez',
      email: 'katia@example.com',
      password,
      createdAt: now,
    });
    expect(merchant.email).toBe('katia@example.com');
  });

  it('restores a snapshot and normalizes the stored email', () => {
    const restored = Merchant.restore({
      ...registerOk().toSnapshot(),
      email: '  KATIA@EXAMPLE.COM',
    });
    expect(restored.email).toBe('katia@example.com');
  });

  it('refuses an empty, too short or too long name', () => {
    expect(register({ name: ' A ' })).toEqual({ ok: false, error: 'invalid-name' });
    expect(register({ name: 'x'.repeat(81) })).toEqual({ ok: false, error: 'invalid-name' });
  });

  it.each(['sin-arroba', 'a@b', 'a b@example.com', `${'x'.repeat(250)}@example.com`])(
    'refuses the email %j',
    (email) => {
      expect(register({ email }).ok).toBe(false);
    },
  );

  it('refuses an empty password hash or salt (a hasher bug, not a user error)', () => {
    expect(register({ password: { hash: '', salt: 'salt' } })).toEqual({
      ok: false,
      error: 'invalid-password',
    });
    expect(register({ password: { hash: 'hash', salt: '' } })).toEqual({
      ok: false,
      error: 'invalid-password',
    });
  });

  it('registers a passwordless merchant for an external identity (Google, ADR-0012)', () => {
    const registered = Merchant.register({
      id: merchantId('merchant-google'),
      name: 'Katia Pérez',
      email: 'Katia@Example.com ',
      password: null,
      now,
    });
    if (!registered.ok) throw new Error(`fixture: ${registered.error}`);
    expect(registered.value.password).toBeNull();
    expect(registered.value.toSnapshot()).toEqual({
      id: 'merchant-google',
      name: 'Katia Pérez',
      email: 'katia@example.com',
      password: null,
      createdAt: now,
    });
  });

  it('restores a password account snapshot unchanged (existing databases)', () => {
    const restored = Merchant.restore({
      id: merchantId('merchant-old'),
      name: 'Katia Pérez',
      email: 'katia@example.com',
      password,
      createdAt: now,
    });
    expect(restored.password).toEqual(password);
    expect(restored.toSnapshot()).toEqual({
      id: 'merchant-old',
      name: 'Katia Pérez',
      email: 'katia@example.com',
      password,
      createdAt: now,
    });
  });

  it('normalizes and validates emails the same way everywhere', () => {
    expect(normalizeMerchantEmail('  KATIA@Example.COM ')).toBe('katia@example.com');
    expect(isValidMerchantEmail('  KATIA@Example.COM ')).toBe(true);
    expect(isValidMerchantEmail('no-at-sign')).toBe(false);
  });
});
