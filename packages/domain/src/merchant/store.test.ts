import { describe, expect, it } from 'vitest';
import { storeId } from '../shared/ids.js';
import { EntryCode } from './entry-code.js';
import { isValidPaymentAccountId, paymentAccount } from './payment-account.js';
import { Store, type StoreSnapshot } from './store.js';

const code = EntryCode.parse('abarrotes-la-esquina');
if (!code.ok) throw new Error('fixture');

const register = (overrides: { name?: string; branch?: string | null } = {}) =>
  Store.register({
    id: storeId('store-1'),
    name: overrides.name ?? 'Abarrotes La Esquina',
    branch: overrides.branch ?? null,
    entryCode: code.value,
    paymentMode: 'demo',
    now: new Date('2026-12-01T12:00:00.000Z'),
  });

describe('Store', () => {
  it('registers a store in demo mode with its entry code', () => {
    const store = register();
    expect(store.ok).toBe(true);
    if (!store.ok) return;
    expect(store.value.toSnapshot()).toMatchObject({
      id: 'store-1',
      name: 'Abarrotes La Esquina',
      branch: null,
      entryCode: 'abarrotes-la-esquina',
      paymentMode: 'demo',
      createdAt: new Date('2026-12-01T12:00:00.000Z'),
    });
    expect(store.value.displayName).toBe('Abarrotes La Esquina');
  });

  it('normalises spacing and joins the branch for display', () => {
    const store = register({ name: '  Abarrotes   La   Esquina ', branch: '  Centro  ' });
    if (!store.ok) throw new Error('expected ok');
    expect(store.value.name).toBe('Abarrotes La Esquina');
    expect(store.value.displayName).toBe('Abarrotes La Esquina · Centro');
  });

  it('refuses names that are empty or absurdly long, and branches that are too long', () => {
    expect(register({ name: ' A ' })).toEqual({ ok: false, error: 'invalid-name' });
    expect(register({ name: 'x'.repeat(81) })).toEqual({ ok: false, error: 'invalid-name' });
    expect(register({ branch: 'x'.repeat(61) })).toEqual({ ok: false, error: 'invalid-branch' });
  });
});

describe('Store payment account', () => {
  const connectedAt = new Date('2026-12-02T12:00:00.000Z');
  const store = () => {
    const registered = register();
    if (!registered.ok) throw new Error('fixture');
    return registered.value;
  };

  it('starts without a payment account and restores old snapshots without one', () => {
    expect(store().paymentAccount).toBeNull();
    const legacy: StoreSnapshot = { ...store().toSnapshot() };
    delete (legacy as { paymentAccount?: unknown }).paymentAccount;
    expect('paymentAccount' in legacy).toBe(false);
    expect(Store.restore(legacy).paymentAccount).toBeNull();
  });

  it('connects, replaces and disconnects an account without touching the payment mode', () => {
    const first = paymentAccount({ provider: 'pey', apiKeyId: '01JKEYA', connectedAt });
    const second = paymentAccount({
      provider: 'pey',
      apiKeyId: '01JKEYB',
      bankAccountId: '01JBANK',
      connectedAt,
    });
    if (!first.ok || !second.ok) throw new Error('fixture');

    const connected = store().connectPaymentAccount(first.value);
    expect(connected.paymentAccount).toEqual({
      provider: 'pey',
      apiKeyId: '01JKEYA',
      bankAccountId: null,
      connectedAt,
    });
    expect(connected.paymentMode).toBe('demo');

    const replaced = connected.connectPaymentAccount(second.value);
    expect(replaced.paymentAccount?.bankAccountId).toBe('01JBANK');
    expect(Store.restore(replaced.toSnapshot()).paymentAccount).toEqual(second.value);
    expect(replaced.disconnectPaymentAccount().paymentAccount).toBeNull();
  });
});

describe('paymentAccount', () => {
  const connectedAt = new Date(0);

  it('trims ids and defaults the bank account to the key default', () => {
    const account = paymentAccount({
      provider: 'pey',
      apiKeyId: ' key_01 ',
      bankAccountId: ' ',
      connectedAt,
    });
    expect(account).toEqual({
      ok: true,
      value: { provider: 'pey', apiKeyId: 'key_01', bankAccountId: null, connectedAt },
    });
  });

  it.each(['', 'has space', 'a'.repeat(65), 'quote"', 'semi;colon'])(
    'rejects the account id %j',
    (apiKeyId) => {
      expect(paymentAccount({ provider: 'pey', apiKeyId, connectedAt })).toEqual({
        ok: false,
        error: 'invalid-account-id',
      });
    },
  );

  it('rejects a malformed bank account id', () => {
    expect(
      paymentAccount({ provider: 'pey', apiKeyId: 'key', bankAccountId: 'no spaces', connectedAt }).ok,
    ).toBe(false);
    expect(isValidPaymentAccountId('01JBANK')).toBe(true);
  });
});
