import { describe, expect, it } from 'vitest';
import { merchantId, storeId } from '../shared/ids.js';
import type { AccountRole } from './account-role.js';
import { Merchant, isValidMerchantEmail, normalizeMerchantEmail, type MerchantPassword } from './merchant.js';

const password: MerchantPassword = { hash: 'a'.repeat(128), salt: 'b'.repeat(32) };
const now = new Date('2026-12-01T12:00:00.000Z');

const register = (
  overrides: {
    name?: string;
    email?: string;
    password?: MerchantPassword | null;
    role?: AccountRole;
    storeId?: string;
  } = {},
) =>
  Merchant.register({
    id: merchantId('merchant-1'),
    name: overrides.name ?? 'Katia Pérez',
    email: overrides.email ?? 'Katia@Example.com ',
    // `??` would turn an explicit `null` back into the default: keep the two apart.
    password: 'password' in overrides ? (overrides.password ?? null) : password,
    ...(overrides.role === undefined ? {} : { role: overrides.role }),
    ...(overrides.storeId === undefined ? {} : { storeId: storeId(overrides.storeId) }),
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
      role: 'seller',
      storeId: null,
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
      role: 'seller',
      storeId: null,
      createdAt: now,
    });
  });

  it('restores a password account snapshot unchanged (existing databases)', () => {
    const restored = Merchant.restore({
      id: merchantId('merchant-old'),
      name: 'Katia Pérez',
      email: 'katia@example.com',
      password,
      role: 'seller',
      storeId: null,
      createdAt: now,
    });
    expect(restored.password).toEqual(password);
    expect(restored.toSnapshot()).toEqual({
      id: 'merchant-old',
      name: 'Katia Pérez',
      email: 'katia@example.com',
      password,
      role: 'seller',
      storeId: null,
      createdAt: now,
    });
  });

  it('defaults a legacy account to seller and remembers a reviewer store', () => {
    expect(registerOk().role).toBe('seller');
    expect(registerOk().storeId).toBeNull();

    const reviewer = register({ role: 'reviewer', storeId: 'store-demo' });
    if (!reviewer.ok) throw new Error(`fixture: ${reviewer.error}`);
    expect(reviewer.value.role).toBe('reviewer');
    expect(reviewer.value.storeId).toBe('store-demo');
  });

  it('refuses a reviewer without a store and an unknown role', () => {
    expect(register({ role: 'reviewer' })).toEqual({ ok: false, error: 'invalid-store' });
    expect(register({ role: 'owner' as AccountRole })).toEqual({ ok: false, error: 'invalid-role' });
  });

  it('drops a store id from a role that is not a reviewer', () => {
    const buyer = register({ role: 'buyer', storeId: 'store-demo' });
    if (!buyer.ok) throw new Error(`fixture: ${buyer.error}`);
    expect(buyer.value.storeId).toBeNull();
  });

  it('restores an account written before roles existed as a seller', () => {
    const restored = Merchant.restore({
      id: merchantId('merchant-old'),
      name: 'Katia Pérez',
      email: 'katia@example.com',
      password,
      createdAt: now,
    });
    expect(restored.role).toBe('seller');
    expect(restored.storeId).toBeNull();
  });

  it('drops a store id from a restored account whose role is not reviewer', () => {
    // A row written by an older/buggy caller: a seller with a store id must not keep it, exactly
    // like `register` refuses to persist one.
    const restored = Merchant.restore({
      id: merchantId('merchant-seller'),
      name: 'Katia Pérez',
      email: 'katia@example.com',
      password,
      role: 'seller',
      storeId: storeId('store-demo'),
      createdAt: now,
    });
    expect(restored.role).toBe('seller');
    expect(restored.storeId).toBeNull();
    expect(restored.toSnapshot().storeId).toBeNull();
  });

  it('keeps the store of a restored reviewer and leaves one without a store scoped to null', () => {
    const reviewer = Merchant.restore({
      id: merchantId('merchant-reviewer'),
      name: 'Revisor',
      email: 'revisor@example.com',
      password,
      role: 'reviewer',
      storeId: storeId('store-demo'),
      createdAt: now,
    });
    expect(reviewer.role).toBe('reviewer');
    expect(reviewer.storeId).toBe('store-demo');

    // Fails closed: the staff authenticator rejects a reviewer without a store, so a corrupted
    // row cannot verify against an arbitrary one.
    const unscoped = Merchant.restore({
      id: merchantId('merchant-reviewer'),
      name: 'Revisor',
      email: 'revisor@example.com',
      password,
      role: 'reviewer',
      createdAt: now,
    });
    expect(unscoped.storeId).toBeNull();
  });

  it('restores an unknown stored role as a seller and drops any store id it carried', () => {
    const restored = Merchant.restore({
      id: merchantId('merchant-unknown'),
      name: 'Cuenta antigua',
      email: 'antigua@example.com',
      password,
      role: 'owner' as AccountRole,
      storeId: storeId('store-demo'),
      createdAt: now,
    });
    expect(restored.role).toBe('seller');
    expect(restored.storeId).toBeNull();
  });

  it('normalizes and validates emails the same way everywhere', () => {
    expect(normalizeMerchantEmail('  KATIA@Example.COM ')).toBe('katia@example.com');
    expect(isValidMerchantEmail('  KATIA@Example.COM ')).toBe(true);
    expect(isValidMerchantEmail('no-at-sign')).toBe(false);
  });
});
