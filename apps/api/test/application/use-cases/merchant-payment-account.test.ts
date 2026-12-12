import { EntryCode, Store, merchantId, storeId, type StoreId } from '@al-tiro/domain';
import { FixedClock } from '@al-tiro/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { MemoryLogger } from '../../../src/adapters/logging/json-logger.js';
import { FakePaymentAccountVerifier } from '../../../src/adapters/payments/fake-payment-account-verifier.js';
import { inMemoryRepositories } from '../../../src/adapters/persistence/in-memory/in-memory-repositories.js';
import { InMemorySecretStore } from '../../../src/adapters/secrets/in-memory-secret-store.js';
import type { Repositories } from '../../../src/application/ports/repositories/index.js';
import { ConnectPaymentAccount } from '../../../src/application/use-cases/merchant/connect-payment-account.js';
import { ReadPaymentAccount } from '../../../src/application/use-cases/merchant/read-payment-account.js';
import { RefreshPaymentAccount } from '../../../src/application/use-cases/merchant/refresh-payment-account.js';
import {
  AllowAllLivePayments,
  AllowlistLivePayments,
} from '../../../src/adapters/payments/live-payments-policies.js';

const OWNER = merchantId('merchant-katia');
const OTHER_MERCHANT = merchantId('merchant-other');
const STORE = storeId('store-ejemplo-1');
const API_KEY = 'key_secret_value_123';
const WEBHOOK_SECRET = 'whsec_secret_value_456';
const WEBHOOK_URL = 'https://al-tiro.example/v1/webhooks/payments/store-ejemplo-1';

const unwrapCode = (raw: string) => {
  const parsed = EntryCode.parse(raw);
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.value;
};

describe('merchant payment account', () => {
  const livePayments = new AllowAllLivePayments();
  let repos: Repositories;
  let secrets: InMemorySecretStore;
  let verifier: FakePaymentAccountVerifier;
  let simulatedVerifier: FakePaymentAccountVerifier;
  let clock: FixedClock;
  let read: ReadPaymentAccount;
  let connect: ConnectPaymentAccount;
  let refresh: RefreshPaymentAccount;

  const seedStore = async (owner = OWNER, mode: 'demo' | 'live' = 'demo'): Promise<StoreId> => {
    const registered = Store.register({
      id: STORE,
      name: 'Abarrotes de Katia',
      branch: null,
      entryCode: unwrapCode('katia-tienda'),
      paymentMode: mode,
      merchantId: owner,
      now: new Date('2026-12-01T10:00:00.000Z'),
    });
    if (!registered.ok) throw new Error('fixture');
    await repos.stores.save(registered.value);
    return registered.value.id;
  };

  const connectInput = (overrides: Record<string, unknown> = {}) => ({
    merchantId: OWNER,
    storeId: STORE,
    apiKey: API_KEY,
    webhookSecret: WEBHOOK_SECRET,
    apiKeyId: 'key_01',
    bankAccountId: '01JBANK',
    webhookUrl: WEBHOOK_URL,
    ...overrides,
  });

  beforeEach(() => {
    repos = inMemoryRepositories();
    secrets = new InMemorySecretStore();
    verifier = new FakePaymentAccountVerifier({ defaultCodiStatus: 'PENDING' });
    verifier.setCodiStatus('01JBANK', 'PENDING');
    simulatedVerifier = new FakePaymentAccountVerifier({ defaultCodiStatus: 'ACTIVE' });
    clock = new FixedClock('2026-12-02T12:00:00.000Z');
    read = new ReadPaymentAccount({ stores: repos.stores });
    connect = new ConnectPaymentAccount({
      stores: repos.stores,
      secrets,
      verifier,
      simulatedVerifier,
      clock,
      livePayments,
    });
    refresh = new RefreshPaymentAccount({ stores: repos.stores, secrets, verifier, clock, livePayments });
  });

  it('stores the key and secret in the secret store and keeps only refs on the store', async () => {
    await seedStore();
    const result = await connect.execute(connectInput());
    if (!result.ok) throw new Error(result.error);

    expect(await secrets.get('store/store-ejemplo-1/pey/api-key')).toEqual({
      ok: true,
      value: API_KEY,
    });
    expect(await secrets.get('store/store-ejemplo-1/pey/webhook-secret')).toEqual({
      ok: true,
      value: WEBHOOK_SECRET,
    });

    expect(result.value.paymentAccount).toMatchObject({
      provider: 'pey',
      apiKeyId: 'key_01',
      bankAccountId: '01JBANK',
      secretRef: 'store/store-ejemplo-1/pey',
      webhookUrl: WEBHOOK_URL,
      codiStatus: 'PENDING',
    });
    // The serialized store — what a log line, a cache or a snapshot would carry — has no secret.
    expect(JSON.stringify(result.value.toSnapshot())).not.toContain(API_KEY);
    expect(JSON.stringify(result.value.toSnapshot())).not.toContain(WEBHOOK_SECRET);
  });

  describe('a store named in LIVE_PAYMENT_STORES without a CoDi account id (#395)', () => {
    // pey only lets a key read the bank accounts registered with it; an account created in the
    // portal answers BANK_ACCOUNT_NOT_FOUND, yet pey charges into the account linked to the key.
    const named = new AllowlistLivePayments([STORE]);
    let namedConnect: ConnectPaymentAccount;
    let namedRefresh: RefreshPaymentAccount;

    beforeEach(() => {
      namedConnect = new ConnectPaymentAccount({
        stores: repos.stores,
        secrets,
        verifier,
        simulatedVerifier,
        clock,
        livePayments: named,
      });
      namedRefresh = new RefreshPaymentAccount({
        stores: repos.stores,
        secrets,
        verifier,
        clock,
        livePayments: named,
      });
    });

    it('goes live on a verified key alone, and stays live on refresh', async () => {
      await seedStore();
      const connected = await namedConnect.execute(connectInput({ bankAccountId: null }));
      if (!connected.ok) throw new Error(connected.error);
      expect(connected.value.paymentMode).toBe('live');
      expect(connected.value.paymentAccount?.codiStatus).toBeNull();

      const refreshed = await namedRefresh.execute({ merchantId: OWNER, storeId: STORE });
      if (!refreshed.ok) throw new Error(refreshed.error);
      expect(refreshed.value.paymentMode).toBe('live');
    });

    it('still refuses a key pey does not accept', async () => {
      await seedStore();
      verifier.acceptKey('key_ok');
      const connected = await namedConnect.execute(connectInput({ bankAccountId: null }));
      expect(connected).toEqual({ ok: false, error: 'payment-rejected' });
      expect((await repos.stores.findById(STORE))?.paymentMode).toBe('demo');
    });

    it('still waits for ACTIVE when a CoDi account id is given', async () => {
      await seedStore();
      const connected = await namedConnect.execute(connectInput());
      if (!connected.ok) throw new Error(connected.error);
      expect(connected.value.paymentMode).toBe('demo');
    });
  });

  it('keeps the store simulated while pey reports the bank account PENDING', async () => {
    await seedStore();
    const result = await connect.execute(connectInput());
    if (!result.ok) throw new Error(result.error);
    expect(result.value.paymentMode).toBe('demo');
    expect(result.value.paymentAccount?.codiStatus).toBe('PENDING');
  });

  it('goes live when pey already reports the account ACTIVE', async () => {
    await seedStore();
    verifier.setCodiStatus('01JBANK', 'ACTIVE');
    const result = await connect.execute(connectInput());
    if (!result.ok) throw new Error(result.error);
    expect(result.value.paymentMode).toBe('live');
  });

  it('refuses to report a connection when production requires durable secrets (#177)', async () => {
    await seedStore();
    const logger = new MemoryLogger();
    const guarded = new ConnectPaymentAccount({
      stores: repos.stores,
      secrets,
      verifier,
      simulatedVerifier,
      clock,
      livePayments,
      logger,
      requireDurableSecrets: true,
    });

    // The in-memory fake loses both credentials on restart; saying "connected" would be a lie.
    expect(await guarded.execute(connectInput())).toEqual({ ok: false, error: 'internal-error' });
    expect(await secrets.get('store/store-ejemplo-1/pey/api-key')).toEqual({
      ok: false,
      error: 'not-found',
    });
    expect((await repos.stores.findById(STORE))?.paymentAccount).toBeNull();
    const line = logger.entries.find((entry) => entry.level === 'error');
    expect(line?.context['code']).toBe('secrets-not-durable');
    expect(JSON.stringify(logger.entries)).not.toContain(API_KEY);
    expect(JSON.stringify(logger.entries)).not.toContain(WEBHOOK_SECRET);
  });

  // HACKATHON(#31): remove after Hackatón México 2026
  describe('outside the live-payments allowlist (hackathon demo mode, #31)', () => {
    const outside = new AllowlistLivePayments([]);
    const guarded = () => ({
      connect: new ConnectPaymentAccount({
        stores: repos.stores,
        secrets,
        verifier,
        simulatedVerifier,
        clock,
        livePayments: outside,
      }),
      refresh: new RefreshPaymentAccount({
        stores: repos.stores,
        secrets,
        verifier,
        clock,
        livePayments: outside,
      }),
    });

    it('connects without asking pey or storing anything, as a simulated ACTIVE account', async () => {
      await seedStore();
      verifier.setCodiStatus('01JBANK', 'ACTIVE');
      const result = await guarded().connect.execute(connectInput());
      if (!result.ok) throw new Error(result.error);

      expect(verifier.calls).toBe(0);
      expect(simulatedVerifier.calls).toBe(1);
      expect(result.value.paymentMode).toBe('demo');
      expect(result.value.paymentAccount).toMatchObject({
        apiKeyId: null,
        bankAccountId: null,
        codiStatus: 'ACTIVE',
        webhookUrl: WEBHOOK_URL,
        secretRef: 'store/store-ejemplo-1/pey',
      });
      for (const ref of ['api-key', 'webhook-secret']) {
        expect(await secrets.get(`store/store-ejemplo-1/pey/${ref}`)).toEqual({
          ok: false,
          error: 'not-found',
        });
      }
    });

    it('refreshes without reading a key or asking pey, and stays simulated', async () => {
      await seedStore();
      const connected = await guarded().connect.execute(connectInput());
      if (!connected.ok) throw new Error(connected.error);
      const refreshed = await guarded().refresh.execute({ merchantId: OWNER, storeId: STORE });
      if (!refreshed.ok) throw new Error(refreshed.error);
      expect(verifier.calls).toBe(0);
      expect(refreshed.value.paymentMode).toBe('demo');
      expect(refreshed.value.paymentAccount?.codiStatus).toBe('ACTIVE');
      expect((await repos.stores.findById(STORE))?.paymentMode).toBe('demo');
      expect(await guarded().refresh.execute({ merchantId: OTHER_MERCHANT, storeId: STORE })).toEqual({
        ok: false,
        error: 'store-not-found',
      });
    });

    it('answers like the real path: a malformed id, a refused key, a store without an account', async () => {
      await seedStore();
      expect(await guarded().connect.execute(connectInput({ apiKeyId: 'no válido' }))).toEqual({
        ok: false,
        error: 'validation-failed',
      });
      simulatedVerifier.acceptKey('key_only_this_one');
      expect(await guarded().connect.execute(connectInput())).toEqual({
        ok: false,
        error: 'payment-rejected',
      });
      expect(await guarded().refresh.execute({ merchantId: OWNER, storeId: STORE })).toEqual({
        ok: false,
        error: 'store-not-connected',
      });
      expect(verifier.calls).toBe(0);
    });

    it('drops a key stored for the store before the policy existed', async () => {
      await seedStore();
      await secrets.put('store/store-ejemplo-1/pey/api-key', 'old_third_party_key');
      await secrets.put('store/store-ejemplo-1/pey/webhook-secret', 'whsec_old_third_party');
      const result = await guarded().connect.execute(connectInput());
      if (!result.ok) throw new Error(result.error);
      expect(await secrets.get('store/store-ejemplo-1/pey/api-key')).toEqual({
        ok: false,
        error: 'not-found',
      });
      expect(await secrets.get('store/store-ejemplo-1/pey/webhook-secret')).toEqual({
        ok: false,
        error: 'not-found',
      });
    });

    it('fails without saving when the old credentials cannot be dropped', async () => {
      await seedStore();
      const failing = new ConnectPaymentAccount({
        stores: repos.stores,
        secrets: {
          durable: false,
          get: (ref) => secrets.get(ref),
          put: (ref, value) => secrets.put(ref, value),
          delete: () => Promise.resolve({ ok: false, error: 'unavailable' } as const),
        },
        verifier,
        simulatedVerifier,
        clock,
        livePayments: outside,
      });
      expect(await failing.execute(connectInput())).toEqual({ ok: false, error: 'internal-error' });
      expect((await repos.stores.findById(STORE))?.paymentAccount).toBeNull();
    });
  });

  it('refuses a key pey does not accept, before storing anything', async () => {
    await seedStore();
    verifier.acceptKey('key_ok');
    expect(await connect.execute(connectInput())).toEqual({ ok: false, error: 'payment-rejected' });
    expect(await secrets.get('store/store-ejemplo-1/pey/api-key')).toEqual({ ok: false, error: 'not-found' });
  });

  it('answers payment-provider-unavailable when pey cannot check the key', async () => {
    await seedStore();
    verifier.failNext('provider-unavailable');
    expect(await connect.execute(connectInput())).toEqual({
      ok: false,
      error: 'payment-provider-unavailable',
    });
  });

  it('flips to live on refresh when the account becomes ACTIVE', async () => {
    await seedStore();
    const connected = await connect.execute(connectInput());
    if (!connected.ok) throw new Error(connected.error);
    expect(connected.value.paymentMode).toBe('demo');

    verifier.setCodiStatus('01JBANK', 'ACTIVE');
    const refreshed = await refresh.execute({ merchantId: OWNER, storeId: STORE });
    if (!refreshed.ok) throw new Error(refreshed.error);
    expect(refreshed.value.paymentMode).toBe('live');
    expect(refreshed.value.paymentAccount?.codiStatus).toBe('ACTIVE');
    expect((await repos.stores.findById(STORE))?.paymentMode).toBe('live');
  });

  it('stays simulated when no bank account is linked: an unknown status is not activation', async () => {
    await seedStore();
    const connected = await connect.execute(connectInput({ bankAccountId: null }));
    if (!connected.ok) throw new Error(connected.error);
    expect(connected.value.paymentAccount?.codiStatus).toBeNull();

    const refreshed = await refresh.execute({ merchantId: OWNER, storeId: STORE });
    if (!refreshed.ok) throw new Error(refreshed.error);
    expect(refreshed.value.paymentMode).toBe('demo');
    expect(refreshed.value.paymentAccount?.codiStatus).toBeNull();
  });

  it('stays simulated on refresh while the account is still PENDING', async () => {
    await seedStore();
    await connect.execute(connectInput({ bankAccountId: '01JBANK' }));
    const refreshed = await refresh.execute({ merchantId: OWNER, storeId: STORE });
    if (!refreshed.ok) throw new Error(refreshed.error);
    expect(refreshed.value.paymentMode).toBe('demo');
    expect(refreshed.value.paymentAccount?.codiStatus).toBe('PENDING');
  });

  it('reads the empty state of a store without a payment account', async () => {
    await seedStore();
    const result = await read.execute({ merchantId: OWNER, storeId: STORE });
    if (!result.ok) throw new Error(result.error);
    expect(result.value.paymentAccount).toBeNull();
    expect(result.value.paymentMode).toBe('demo');
  });

  it('suspends the account as key-rejected when refresh finds the key revoked', async () => {
    await seedStore();
    await connect.execute(connectInput());
    verifier.acceptKey('some-other-key');

    expect(await refresh.execute({ merchantId: OWNER, storeId: STORE })).toEqual({
      ok: false,
      error: 'store-not-connected',
    });

    const stored = await repos.stores.findById(STORE);
    expect(stored?.isSuspended).toBe(true);
    expect(stored?.suspensionReason).toBe('key-rejected');
    expect(stored?.paymentMode).toBe('demo');
    // The account is kept so the merchant can reconnect it; only a new key restores charging.
    expect(stored?.paymentAccount?.apiKeyId).toBe('key_01');
  });

  it('suspends as account-error when the bank account no longer exists at pey', async () => {
    await seedStore();
    await connect.execute(connectInput());
    verifier.failNextBankAccountRead('invalid-account');

    expect(await refresh.execute({ merchantId: OWNER, storeId: STORE })).toEqual({
      ok: false,
      error: 'store-not-connected',
    });
    expect((await repos.stores.findById(STORE))?.suspensionReason).toBe('account-error');
  });

  it('keeps the suspension while pey still reports the account PENDING', async () => {
    await seedStore();
    await connect.execute(connectInput());
    const connected = await repos.stores.findById(STORE);
    if (!connected) throw new Error('fixture');
    const suspendedAt = new Date('2026-12-02T13:00:00.000Z');
    await repos.stores.save(connected.suspend('account-error', suspendedAt));

    const refreshed = await refresh.execute({ merchantId: OWNER, storeId: STORE });
    if (!refreshed.ok) throw new Error(refreshed.error);
    expect(refreshed.value.isSuspended).toBe(true);
    expect(refreshed.value.paymentAccount?.suspendedAt).toEqual(suspendedAt);
    expect(refreshed.value.paymentMode).toBe('demo');
  });

  it('clears the suspension and goes live once pey reports the account ACTIVE again', async () => {
    await seedStore();
    await connect.execute(connectInput());
    const connected = await repos.stores.findById(STORE);
    if (!connected) throw new Error('fixture');
    await repos.stores.save(connected.suspend('account-error', new Date('2026-12-02T13:00:00.000Z')));
    verifier.setCodiStatus('01JBANK', 'ACTIVE');

    const refreshed = await refresh.execute({ merchantId: OWNER, storeId: STORE });
    if (!refreshed.ok) throw new Error(refreshed.error);
    expect(refreshed.value.isSuspended).toBe(false);
    expect(refreshed.value.paymentMode).toBe('live');
    expect(refreshed.value.paymentAccount?.codiStatus).toBe('ACTIVE');
  });

  it('reconnecting clears a previous suspension and the new account starts clean', async () => {
    await seedStore();
    await connect.execute(connectInput());
    const connected = await repos.stores.findById(STORE);
    if (!connected) throw new Error('fixture');
    await repos.stores.save(connected.suspend('key-rejected', new Date('2026-12-02T13:00:00.000Z')));

    const reconnected = await connect.execute(connectInput({ apiKey: 'key_rotated_value_123' }));
    if (!reconnected.ok) throw new Error(reconnected.error);
    expect(reconnected.value.isSuspended).toBe(false);
    expect(reconnected.value.paymentAccount?.suspensionReason).toBeNull();
    expect(await secrets.get('store/store-ejemplo-1/pey/api-key')).toEqual({
      ok: true,
      value: 'key_rotated_value_123',
    });
  });

  it('answers store-not-connected when refreshing a store without an account', async () => {
    await seedStore();
    expect(await refresh.execute({ merchantId: OWNER, storeId: STORE })).toEqual({
      ok: false,
      error: 'store-not-connected',
    });
  });

  it("never touches another merchant's store", async () => {
    await seedStore(OTHER_MERCHANT);
    const input = connectInput({ merchantId: OWNER });
    expect(await read.execute({ merchantId: OWNER, storeId: STORE })).toEqual({
      ok: false,
      error: 'store-not-found',
    });
    expect(await connect.execute(input)).toEqual({ ok: false, error: 'store-not-found' });
    expect(await refresh.execute({ merchantId: OWNER, storeId: STORE })).toEqual({
      ok: false,
      error: 'store-not-found',
    });
    // Nothing was stored for the other merchant's store.
    expect(await secrets.get('store/store-ejemplo-1/pey/api-key')).toEqual({ ok: false, error: 'not-found' });
  });
});
