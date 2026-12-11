import { describe, expect, it } from 'vitest';
import { merchantId, storeId } from '../shared/ids.js';
import { EntryCode } from './entry-code.js';
import {
  CODI_STATUSES,
  clearPreviousWebhookSecret,
  isValidPaymentAccountId,
  paymentAccount,
  paymentAccountSecretRefs,
  rotatePaymentAccountSecrets,
} from './payment-account.js';
import { Store, defaultSecretRef, ownsSecretRef, type StoreSnapshot } from './store.js';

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

describe('Store ownership', () => {
  const owner = merchantId('merchant-1');

  it('is owned by the merchant that registered it', () => {
    const registered = Store.register({
      id: storeId('store-1'),
      name: 'Abarrotes La Esquina',
      branch: null,
      entryCode: code.value,
      paymentMode: 'demo',
      now: new Date('2026-12-01T12:00:00.000Z'),
      merchantId: owner,
    });
    if (!registered.ok) throw new Error('fixture');
    expect(registered.value.merchantId).toBe(owner);
    expect(registered.value.ownedBy(owner)).toBe(true);
    expect(registered.value.ownedBy(merchantId('merchant-2'))).toBe(false);
  });

  it('restores seeded and pre-merchant snapshots without an owner', () => {
    const registered = register();
    if (!registered.ok) throw new Error('fixture');
    const legacy = { ...registered.value.toSnapshot() };
    delete (legacy as { merchantId?: unknown }).merchantId;
    expect(Store.restore(legacy).merchantId).toBeNull();
    expect(Store.restore(registered.value.toSnapshot()).merchantId).toBeNull();
  });

  it('changes the payment mode only through the explicit method', () => {
    const registered = register();
    if (!registered.ok) throw new Error('fixture');
    expect(registered.value.paymentMode).toBe('demo');
    const live = registered.value.withPaymentMode('live');
    expect(live.paymentMode).toBe('live');
    // Immutable: the original aggregate is untouched.
    expect(registered.value.paymentMode).toBe('demo');
    expect(Store.restore(live.toSnapshot()).paymentMode).toBe('live');
  });

  it('marks demonstration data only when the seed wrote the store, and restores old snapshots as real', () => {
    const registered = register();
    if (!registered.ok) throw new Error('fixture');
    // Every store registered by a merchant is real data.
    expect(registered.value.hasDemoData).toBe(false);
    const legacy: StoreSnapshot = { ...registered.value.toSnapshot() };
    delete (legacy as { demoData?: unknown }).demoData;
    expect(Store.restore(legacy).hasDemoData).toBe(false);

    const seeded = Store.restore({ ...registered.value.toSnapshot(), demoData: true });
    expect(seeded.hasDemoData).toBe(true);
    expect(Store.restore(seeded.toSnapshot()).hasDemoData).toBe(true);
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
    const first = paymentAccount({
      provider: 'pey',
      secretRef: 'store/store-1/pey',
      apiKeyId: '01JKEYA',
      connectedAt,
    });
    const second = paymentAccount({
      provider: 'pey',
      secretRef: 'store/store-1/pey',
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
      secretRef: 'store/store-1/pey',
      webhookUrl: null,
      codiStatus: null,
      connectedAt,
      suspendedAt: null,
      suspensionReason: null,
      webhookSecretRotatedAt: null,
      previousWebhookSecretRetiredAt: null,
    });
    expect(connected.paymentMode).toBe('demo');

    const replaced = connected.connectPaymentAccount(second.value);
    expect(replaced.paymentAccount?.bankAccountId).toBe('01JBANK');
    expect(Store.restore(replaced.toSnapshot()).paymentAccount).toEqual(second.value);
    expect(replaced.disconnectPaymentAccount().paymentAccount).toBeNull();
  });

  it('suspends and resumes the connected account without forgetting it or the mode', () => {
    const account = paymentAccount({
      provider: 'pey',
      secretRef: 'store/store-1/pey',
      apiKeyId: '01JKEYA',
      bankAccountId: '01JBANK',
      codiStatus: 'ACTIVE',
      connectedAt,
    });
    if (!account.ok) throw new Error('fixture');
    const live = store().connectPaymentAccount(account.value).withPaymentMode('live');
    expect(live.isSuspended).toBe(false);

    const suspendedAt = new Date('2026-12-02T13:00:00.000Z');
    const suspended = live.suspend('key-rejected', suspendedAt);
    expect(suspended.isSuspended).toBe(true);
    expect(suspended.suspensionReason).toBe('key-rejected');
    // No new mode: the store stays whatever it was, and the account keeps its identifiers.
    expect(suspended.paymentMode).toBe('live');
    expect(suspended.paymentAccount).toMatchObject({
      apiKeyId: '01JKEYA',
      bankAccountId: '01JBANK',
      codiStatus: 'ACTIVE',
      suspendedAt,
      suspensionReason: 'key-rejected',
    });
    expect(Store.restore(suspended.toSnapshot()).isSuspended).toBe(true);

    const resumed = suspended.resume();
    expect(resumed.isSuspended).toBe(false);
    expect(resumed.suspensionReason).toBeNull();
    expect(resumed.paymentAccount?.suspendedAt).toBeNull();
    expect(resumed.paymentAccount?.apiKeyId).toBe('01JKEYA');
    // Idempotent: resuming again changes nothing.
    expect(resumed.resume().toSnapshot()).toEqual(resumed.toSnapshot());
  });

  it('refuses to suspend a store without a payment account', () => {
    expect(() => store().suspend('key-rejected', connectedAt)).toThrow(/without a payment account/);
    expect(store().resume().toSnapshot()).toEqual(store().toSnapshot());
  });

  it("refuses an account whose credentials live under another store's ref", () => {
    const foreign = paymentAccount({
      provider: 'pey',
      secretRef: 'store/store-ejemplo/pey',
      apiKeyId: null,
      connectedAt,
    });
    if (!foreign.ok) throw new Error('fixture');
    expect(() => store().connectPaymentAccount(foreign.value)).toThrow(/another store/);
    expect(ownsSecretRef(storeId('store-1'), 'store/store-1/pey-rotated-2')).toBe(true);
    expect(ownsSecretRef(storeId('store-1'), 'store/store-1/')).toBe(false);
    expect(ownsSecretRef(storeId('store-1'), 'store/store-1/pey')).toBe(true);
    expect(ownsSecretRef(storeId('store-1'), 'store/store-1/2026-12/pey')).toBe(true);
    expect(ownsSecretRef(storeId('store-1'), 'store/store-10/pey')).toBe(false);
  });

  it('round-trips the rotation instants through a snapshot and restores them as null when absent', () => {
    const account = paymentAccount({
      provider: 'pey',
      secretRef: 'store/store-1/pey',
      apiKeyId: '01JKEYA',
      bankAccountId: '01JBANK',
      connectedAt,
    });
    if (!account.ok) throw new Error('fixture');
    const rotated = rotatePaymentAccountSecrets(account.value, {
      apiKeyId: '01JKEYB',
      bankAccountId: '01JBANK',
      codiStatus: 'ACTIVE',
      now: new Date('2026-12-02T13:00:00.000Z'),
    });
    const saved = store().connectPaymentAccount(rotated);
    const restored = Store.restore(saved.toSnapshot()).paymentAccount;
    expect(restored?.webhookSecretRotatedAt).toEqual(rotated.webhookSecretRotatedAt);
    expect(restored?.previousWebhookSecretRetiredAt).toEqual(rotated.previousWebhookSecretRetiredAt);

    // The cleanup clears only the retired instant; the audit one survives the snapshot too.
    const cleaned = store().connectPaymentAccount(clearPreviousWebhookSecret(rotated)).toSnapshot();
    expect(Store.restore(cleaned).paymentAccount).toMatchObject({
      webhookSecretRotatedAt: rotated.webhookSecretRotatedAt,
      previousWebhookSecretRetiredAt: null,
    });
  });
});

describe('paymentAccount', () => {
  const connectedAt = new Date(0);

  it('trims ids and defaults the bank account to the key default', () => {
    const account = paymentAccount({
      provider: 'pey',
      secretRef: 'store/test/pey',
      apiKeyId: ' key_01 ',
      bankAccountId: ' ',
      connectedAt,
    });
    expect(account).toEqual({
      ok: true,
      value: {
        provider: 'pey',
        apiKeyId: 'key_01',
        bankAccountId: null,
        secretRef: 'store/test/pey',
        webhookUrl: null,
        codiStatus: null,
        connectedAt,
        suspendedAt: null,
        suspensionReason: null,
        webhookSecretRotatedAt: null,
        previousWebhookSecretRetiredAt: null,
      },
    });
  });

  it('accepts an unknown key id: the key charges, its webhooks route by URL', () => {
    const account = paymentAccount({ provider: 'pey', secretRef: 'store/s/pey', apiKeyId: ' ', connectedAt });
    expect(account.ok && account.value.apiKeyId).toBeNull();
  });

  it('keeps credentials out: only a ref prefix, an HTTPS webhook URL and a known CoDi status', () => {
    const account = paymentAccount({
      provider: 'pey',
      secretRef: 'store/s/pey',
      apiKeyId: 'k',
      webhookUrl: 'https://al-tiro.example/v1/webhooks/payments',
      codiStatus: 'ACTIVE',
      connectedAt,
    });
    expect(account.ok && account.value).toMatchObject({
      webhookUrl: 'https://al-tiro.example/v1/webhooks/payments',
      codiStatus: 'ACTIVE',
    });
    expect(CODI_STATUSES).toContain('PROCESSING');
    expect(paymentAccountSecretRefs({ secretRef: 'store/s/pey' })).toEqual({
      apiKey: 'store/s/pey/api-key',
      webhookSecret: 'store/s/pey/webhook-secret',
      previousWebhookSecret: 'store/s/pey/webhook-secret.previous',
    });
    expect(paymentAccount({ provider: 'pey', secretRef: 'has space', apiKeyId: null, connectedAt })).toEqual({
      ok: false,
      error: 'invalid-secret-ref',
    });
    expect(
      paymentAccount({
        provider: 'pey',
        secretRef: 'store/s/pey',
        apiKeyId: null,
        webhookUrl: 'http://localhost:3000/v1/webhooks/payments/store-s',
        connectedAt,
      }).ok,
    ).toBe(true);
    expect(
      paymentAccount({
        provider: 'pey',
        secretRef: 'store/s/pey',
        apiKeyId: null,
        webhookUrl: 'ftp://x',
        connectedAt,
      }),
    ).toEqual({ ok: false, error: 'invalid-webhook-url' });
  });

  it('keeps a suspension reason and timestamp in pairs', () => {
    const suspended = paymentAccount({
      provider: 'pey',
      secretRef: 'store/s/pey',
      apiKeyId: null,
      connectedAt,
      suspendedAt: new Date('2026-12-02T13:00:00.000Z'),
      suspensionReason: 'account-error',
    });
    expect(suspended.ok && suspended.value.suspensionReason).toBe('account-error');

    expect(
      paymentAccount({
        provider: 'pey',
        secretRef: 'store/s/pey',
        apiKeyId: null,
        connectedAt,
        suspendedAt: new Date(0),
      }),
    ).toEqual({ ok: false, error: 'invalid-suspension' });
    expect(
      paymentAccount({
        provider: 'pey',
        secretRef: 'store/s/pey',
        apiKeyId: null,
        connectedAt,
        suspensionReason: 'merchant',
      }),
    ).toEqual({ ok: false, error: 'invalid-suspension' });
  });

  it('restores accounts saved before per-store credentials with the default secret ref', () => {
    const registered = Store.register({
      id: storeId('store-old'),
      name: 'Tienda vieja',
      branch: null,
      entryCode: code.value,
      paymentMode: 'live',
      now: connectedAt,
    });
    if (!registered.ok) throw new Error('fixture');
    const legacy = {
      ...registered.value.toSnapshot(),
      paymentAccount: { provider: 'pey', apiKeyId: 'key_old', bankAccountId: null, connectedAt },
    } as unknown as StoreSnapshot;
    expect(Store.restore(legacy).paymentAccount).toEqual({
      provider: 'pey',
      apiKeyId: 'key_old',
      bankAccountId: null,
      secretRef: defaultSecretRef(storeId('store-old')),
      webhookUrl: null,
      codiStatus: null,
      connectedAt,
      suspendedAt: null,
      suspensionReason: null,
      webhookSecretRotatedAt: null,
      previousWebhookSecretRetiredAt: null,
    });
    expect(defaultSecretRef(storeId('store-old'))).toBe('store/store-old/pey');
  });

  it.each(['has space', 'a'.repeat(65), 'quote"', 'semi;colon'])('rejects the account id %j', (apiKeyId) => {
    expect(paymentAccount({ provider: 'pey', secretRef: 'store/test/pey', apiKeyId, connectedAt })).toEqual({
      ok: false,
      error: 'invalid-account-id',
    });
  });

  it('rejects a malformed bank account id', () => {
    expect(
      paymentAccount({
        provider: 'pey',
        secretRef: 'store/test/pey',
        apiKeyId: 'key',
        bankAccountId: 'no spaces',
        connectedAt,
      }).ok,
    ).toBe(false);
    expect(isValidPaymentAccountId('01JBANK')).toBe(true);
  });
});

describe('Store rename and archive (#385)', () => {
  const now = new Date('2026-12-11T18:00:00.000Z');
  const store = (): Store => {
    const registered = register({ name: 'Kati', branch: 'CDMX' });
    if (!registered.ok) throw new Error('fixture');
    return registered.value;
  };
  const connected = (): Store => {
    const account = paymentAccount({
      provider: 'pey',
      secretRef: defaultSecretRef(storeId('store-1')),
      apiKeyId: '01JKEYA',
      connectedAt: now,
    });
    if (!account.ok) throw new Error('fixture');
    return store().connectPaymentAccount(account.value).withPaymentMode('live');
  };

  it('renames with the registration rules and keeps the entry code', () => {
    const renamed = store().rename('  Tienda   de Katia ', '  ');
    expect(renamed.ok).toBe(true);
    if (!renamed.ok) return;
    expect(renamed.value.name).toBe('Tienda de Katia');
    expect(renamed.value.branch).toBeNull();
    expect(renamed.value.entryCode).toBe('abarrotes-la-esquina');
    expect(store().rename('K', null)).toEqual({ ok: false, error: 'invalid-name' });
    expect(store().rename('Kati', 'x'.repeat(61))).toEqual({ ok: false, error: 'invalid-branch' });
  });

  it('archives once: forgets the payment account, goes back to demo and records who and why', () => {
    const archived = connected().archiveBy('admin-1', '  tienda   de prueba ', now);
    expect(archived.ok).toBe(true);
    if (!archived.ok) return;
    expect(archived.value.isArchived).toBe(true);
    expect(archived.value.archive).toEqual({ at: now, by: 'admin-1', reason: 'tienda de prueba' });
    expect(archived.value.paymentAccount).toBeNull();
    expect(archived.value.paymentMode).toBe('demo');
    expect(archived.value.entryCode).toBe('abarrotes-la-esquina');

    const again = archived.value.archiveBy('merchant-2', 'otra', new Date('2027-01-01T00:00:00.000Z'));
    expect(again.ok && again.value.archive).toEqual({ at: now, by: 'admin-1', reason: 'tienda de prueba' });
  });

  it('refuses a reason that is too long and freezes an archived store', () => {
    expect(store().archiveBy('m', 'x'.repeat(201), now)).toEqual({ ok: false, error: 'invalid-reason' });
    const archived = store().archiveBy('m', null, now);
    if (!archived.ok) throw new Error('fixture');
    expect(archived.value.archive?.reason).toBeNull();
    expect(archived.value.rename('Otra tienda', null)).toEqual({ ok: false, error: 'store-archived' });
  });

  it('restores snapshots written before archiving as active stores', () => {
    const old: StoreSnapshot = { ...store().toSnapshot() };
    delete (old as { archive?: unknown }).archive;
    expect(Store.restore(old).isArchived).toBe(false);
  });
});
