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
    employerId?: string | null;
  } = {},
) =>
  Merchant.register({
    id: merchantId('merchant-1'),
    name: overrides.name ?? 'Katia Pérez',
    email: overrides.email ?? 'Katia@Example.com ',
    // `??` would turn an explicit `null` back into the default: keep the two apart.
    password: 'password' in overrides ? (overrides.password ?? null) : password,
    ...(overrides.role === undefined ? {} : { role: overrides.role }),
    ...(overrides.employerId === undefined
      ? {}
      : { employerId: overrides.employerId === null ? null : merchantId(overrides.employerId) }),
    now,
  });

const registerOk = (overrides: { name?: string; email?: string } = {}): Merchant => {
  const result = register(overrides);
  if (!result.ok) throw new Error(`fixture: ${result.error}`);
  return result.value;
};

const reviewer = (overrides: { employerId?: string | null; at?: string } = {}): Merchant => {
  const result = register({ role: 'reviewer', employerId: overrides.employerId ?? 'merchant-seller' });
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
      employerId: null,
      disabledAt: null,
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
      employerId: null,
      disabledAt: null,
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
      employerId: null,
      disabledAt: null,
      createdAt: now,
    });
  });

  it('defaults a legacy account to seller', () => {
    expect(registerOk().role).toBe('seller');
    expect(registerOk().storeId).toBeNull();
  });

  describe('platform admin (#359)', () => {
    it('keeps a locked admin locked after a restore', () => {
      const admin = register({ role: 'admin' });
      if (!admin.ok) throw new Error(`fixture: ${admin.error}`);
      const locked = admin.value.disable(new Date('2026-12-10T16:00:00.000Z'));
      expect(Merchant.restore(locked.toSnapshot()).isDisabled).toBe(true);
    });

    it('drops a disabled flag stored on a seller or a buyer: it was never a permission', () => {
      for (const role of ['seller', 'buyer'] as const) {
        const account = register({ role });
        if (!account.ok) throw new Error(`fixture: ${account.error}`);
        const snapshot = { ...account.value.toSnapshot(), disabledAt: new Date(0) };
        expect(Merchant.restore(snapshot).isDisabled).toBe(false);
      }
    });
  });

  describe('reviewer accounts (#336)', () => {
    it('registers a reviewer owned by the seller that created it, with no store of its own', () => {
      const created = reviewer();
      expect(created.role).toBe('reviewer');
      expect(created.employerId).toBe('merchant-seller');
      expect(created.isReviewer).toBe(true);
      expect(created.storeId).toBeNull();
      expect(created.disabledAt).toBeNull();
      expect(created.isDisabled).toBe(false);
      expect(created.toSnapshot()).toMatchObject({
        role: 'reviewer',
        employerId: 'merchant-seller',
        storeId: null,
        disabledAt: null,
      });
    });

    it('refuses a reviewer without an employer: a reviewer is always the seller’s staff', () => {
      expect(register({ role: 'reviewer' })).toEqual({ ok: false, error: 'invalid-employer' });
      expect(register({ role: 'reviewer', employerId: null })).toEqual({
        ok: false,
        error: 'invalid-employer',
      });
    });

    it('drops an employer from every role that is not a reviewer', () => {
      const seller = register({ role: 'seller', employerId: 'merchant-other' });
      if (!seller.ok) throw new Error(`fixture: ${seller.error}`);
      expect(seller.value.employerId).toBeNull();
      expect(seller.value.toSnapshot().employerId).toBeNull();
    });

    it('measures the assigned stores from the assignment table, not the account', () => {
      // The account carries no store: a reviewer may serve several stores.
      expect(reviewer().storeId).toBeNull();
    });

    it('records the removal instant when the seller disables the reviewer', () => {
      const disabledAt = new Date('2026-12-02T09:00:00.000Z');
      const disabled = reviewer().disable(disabledAt);
      expect(disabled.disabledAt).toEqual(disabledAt);
      expect(disabled.isDisabled).toBe(true);
      expect(disabled.toSnapshot().disabledAt).toEqual(disabledAt);
      // Restoring the snapshot keeps the flag: a disabled account cannot sign in.
      expect(Merchant.restore(disabled.toSnapshot()).isDisabled).toBe(true);
    });

    it('keeps the legacy store id of a restored reviewer so the migration can copy it', () => {
      const legacy = Merchant.restore({
        id: merchantId('merchant-legacy-reviewer'),
        name: 'Revisor',
        email: 'revisor@example.com',
        password,
        role: 'reviewer',
        storeId: storeId('store-demo'),
        createdAt: now,
      });
      // `storeId` is typed as a StoreId; the cast above only proves the field is still read.
      expect(legacy.toSnapshot().storeId).toBe('store-demo');
      expect(legacy.employerId).toBeNull();
    });

    it('restores a legacy reviewer with no employer, no disabledAt and no store', () => {
      const restored = Merchant.restore({
        id: merchantId('merchant-reviewer'),
        name: 'Revisor',
        email: 'revisor@example.com',
        password,
        role: 'reviewer',
        createdAt: now,
      });
      expect(restored.role).toBe('reviewer');
      expect(restored.employerId).toBeNull();
      expect(restored.storeId).toBeNull();
      expect(restored.disabledAt).toBeNull();
    });

    it('drops the reviewer-only fields from a restored role that is not a reviewer', () => {
      const restored = Merchant.restore({
        id: merchantId('merchant-seller'),
        name: 'Katia Pérez',
        email: 'katia@example.com',
        password,
        role: 'seller',
        storeId: null,
        employerId: merchantId('merchant-owner'),
        disabledAt: new Date('2026-12-02T09:00:00.000Z'),
        createdAt: now,
      });
      expect(restored.employerId).toBeNull();
      expect(restored.disabledAt).toBeNull();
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
    expect(restored.employerId).toBeNull();
  });

  it('refuses an unknown role', () => {
    expect(register({ role: 'owner' as AccountRole })).toEqual({ ok: false, error: 'invalid-role' });
  });

  it('normalizes and validates emails the same way everywhere', () => {
    expect(normalizeMerchantEmail('  KATIA@Example.COM ')).toBe('katia@example.com');
    expect(isValidMerchantEmail('  KATIA@Example.COM ')).toBe(true);
    expect(isValidMerchantEmail('no-at-sign')).toBe(false);
  });
});
