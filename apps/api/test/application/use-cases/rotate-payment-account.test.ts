import {
  EntryCode,
  Store,
  WEBHOOK_SECRET_OVERLAP_MS,
  merchantId,
  paymentAccount,
  previousWebhookSecretExpiresAt,
  storeId,
} from '@al-tiro/domain';
import { FixedClock } from '@al-tiro/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { FakePaymentAccountVerifier } from '../../../src/adapters/payments/fake-payment-account-verifier.js';
import { inMemoryRepositories } from '../../../src/adapters/persistence/in-memory/in-memory-repositories.js';
import { InMemorySecretStore } from '../../../src/adapters/secrets/in-memory-secret-store.js';
import type { Logger } from '../../../src/application/ports/logger.js';
import type { Repositories } from '../../../src/application/ports/repositories/index.js';
import type { SecretStore } from '../../../src/application/ports/secret-store.js';
import { RotatePaymentAccount } from '../../../src/application/use-cases/merchant/rotate-payment-account.js';
import {
  AllowAllLivePayments,
  AllowlistLivePayments,
} from '../../../src/adapters/payments/live-payments-policies.js';

const OWNER = merchantId('merchant-katia');
const OTHER_MERCHANT = merchantId('merchant-other');
const STORE = storeId('store-katia-1');
const SECRET_REF = `store/${STORE}/pey`;
const OLD_API_KEY = 'key_old_secret_value';
const OLD_WEBHOOK_SECRET = 'whsec_old_secret_value';
const NEW_API_KEY = 'key_new_secret_value';
const NEW_WEBHOOK_SECRET = 'whsec_new_secret_value';

const unwrapCode = (raw: string) => {
  const parsed = EntryCode.parse(raw);
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.value;
};

describe('RotatePaymentAccount', () => {
  const livePayments = new AllowAllLivePayments();
  let repos: Repositories;
  let secrets: InMemorySecretStore;
  let verifier: FakePaymentAccountVerifier;
  let simulatedVerifier: FakePaymentAccountVerifier;
  let clock: FixedClock;
  let logs: { level: string; message: string; context: Record<string, unknown> }[];
  let rotate: RotatePaymentAccount;

  const logger: Logger = {
    info: (message, context = {}) => logs.push({ level: 'info', message, context }),
    warn: (message, context = {}) => logs.push({ level: 'warn', message, context }),
    error: (message, context = {}) => logs.push({ level: 'error', message, context }),
  };

  const seedStore = async (
    options: {
      owner?: string;
      apiKeyId?: string;
      bankAccountId?: string | null;
      codiStatus?: 'ACTIVE' | 'PENDING' | null;
      mode?: 'demo' | 'live';
      suspension?: 'key-rejected' | 'account-error' | 'merchant';
      withSecrets?: boolean;
    } = {},
  ): Promise<Store> => {
    const registered = Store.register({
      id: STORE,
      name: 'Abarrotes de Katia',
      branch: null,
      entryCode: unwrapCode('katia-tienda'),
      paymentMode: options.mode ?? 'demo',
      merchantId: merchantId(options.owner ?? OWNER),
      now: new Date('2026-12-01T10:00:00.000Z'),
    });
    if (!registered.ok) throw new Error(registered.error);
    const account = paymentAccount({
      provider: 'pey',
      apiKeyId: options.apiKeyId ?? '01JKEYOLD',
      bankAccountId: options.bankAccountId === undefined ? '01JBANKOLD' : options.bankAccountId,
      secretRef: SECRET_REF,
      codiStatus: options.codiStatus === undefined ? 'ACTIVE' : options.codiStatus,
      connectedAt: new Date('2026-12-01T10:00:00.000Z'),
    });
    if (!account.ok) throw new Error(account.error);
    let store = registered.value.connectPaymentAccount(account.value);
    if (options.suspension) store = store.suspend(options.suspension, new Date('2026-12-01T11:00:00.000Z'));
    await repos.stores.save(store);
    if (options.withSecrets !== false) {
      await secrets.put(`${SECRET_REF}/api-key`, OLD_API_KEY);
      await secrets.put(`${SECRET_REF}/webhook-secret`, OLD_WEBHOOK_SECRET);
    }
    return store;
  };

  const input = (overrides: Record<string, unknown> = {}) => ({
    merchantId: OWNER,
    storeId: STORE,
    apiKey: NEW_API_KEY,
    webhookSecret: NEW_WEBHOOK_SECRET,
    apiKeyId: '01JKEYNEW',
    bankAccountId: null,
    ...overrides,
  });

  const current = async (): Promise<Store> => {
    const store = await repos.stores.findById(STORE);
    if (!store) throw new Error('missing store');
    return store;
  };

  beforeEach(() => {
    repos = inMemoryRepositories();
    secrets = new InMemorySecretStore();
    verifier = new FakePaymentAccountVerifier({ defaultCodiStatus: 'PENDING' });
    verifier.setCodiStatus('01JBANKOLD', 'ACTIVE');
    simulatedVerifier = new FakePaymentAccountVerifier({ defaultCodiStatus: 'ACTIVE' });
    clock = new FixedClock('2026-12-02T12:00:00.000Z');
    logs = [];
    rotate = new RotatePaymentAccount({
      stores: repos.stores,
      secrets,
      verifier,
      simulatedVerifier,
      livePayments,
      clock,
      logger,
    });
  });

  it('installs the new pair, keeps the retired webhook secret and stamps both rotation instants', async () => {
    await seedStore();
    const result = await rotate.execute(input());
    if (!result.ok) throw new Error(result.error);

    expect(await secrets.get(`${SECRET_REF}/api-key`)).toEqual({ ok: true, value: NEW_API_KEY });
    expect(await secrets.get(`${SECRET_REF}/webhook-secret`)).toEqual({
      ok: true,
      value: NEW_WEBHOOK_SECRET,
    });
    expect(await secrets.get(`${SECRET_REF}/webhook-secret.previous`)).toEqual({
      ok: true,
      value: OLD_WEBHOOK_SECRET,
    });

    const now = clock.now();
    expect(result.value.paymentAccount).toMatchObject({
      apiKeyId: '01JKEYNEW',
      bankAccountId: '01JBANKOLD',
      codiStatus: 'ACTIVE',
      webhookSecretRotatedAt: now,
      previousWebhookSecretRetiredAt: now,
    });
    expect(result.value.paymentMode).toBe('live');
    const rotated = await current();
    expect(rotated.paymentAccount).toMatchObject({ apiKeyId: '01JKEYNEW', codiStatus: 'ACTIVE' });
    // The retired key id no longer routes a webhook; the new one does.
    expect(await repos.stores.findByApiKeyId('01JKEYOLD')).toBeNull();
    expect((await repos.stores.findByApiKeyId('01JKEYNEW'))?.id).toBe(STORE);
    // The serialized store carries no secret, only the ref.
    expect(JSON.stringify(rotated.toSnapshot())).not.toContain(NEW_API_KEY);
    expect(JSON.stringify(rotated.toSnapshot())).not.toContain(OLD_WEBHOOK_SECRET);
  });

  it('logs the ids and the deadline, never a key or a secret', async () => {
    await seedStore();
    const result = await rotate.execute(input());
    if (!result.ok) throw new Error(result.error);

    const rotated = logs.find((l) => l.message === 'merchant payment account rotated');
    expect(rotated?.context).toMatchObject({
      storeId: STORE,
      apiKeyId: '01JKEYNEW',
      previousApiKeyId: '01JKEYOLD',
      secretRef: SECRET_REF,
      webhookSecretRotatedAt: clock.now().toISOString(),
      previousWebhookSecretExpiresAt: new Date(
        clock.now().getTime() + WEBHOOK_SECRET_OVERLAP_MS,
      ).toISOString(),
    });
    const logged = JSON.stringify(logs);
    for (const secret of [OLD_API_KEY, OLD_WEBHOOK_SECRET, NEW_API_KEY, NEW_WEBHOOK_SECRET]) {
      expect(logged).not.toContain(secret);
    }
  });

  it('replaces the previous slot when a second rotation happens inside the window', async () => {
    await seedStore();
    const first = await rotate.execute(input());
    if (!first.ok) throw new Error(first.error);
    expect(await secrets.get(`${SECRET_REF}/webhook-secret.previous`)).toEqual({
      ok: true,
      value: OLD_WEBHOOK_SECRET,
    });

    const second = await rotate.execute(
      input({ apiKey: 'key_third_value', webhookSecret: 'whsec_third_value', apiKeyId: '01JKEYTHIRD' }),
    );
    if (!second.ok) throw new Error(second.error);
    expect(await secrets.get(`${SECRET_REF}/webhook-secret.previous`)).toEqual({
      ok: true,
      value: NEW_WEBHOOK_SECRET,
    });
  });

  it('writes nothing when pey rejects the new key', async () => {
    await seedStore();
    verifier.acceptKey('some-other-key');

    expect(await rotate.execute(input())).toEqual({ ok: false, error: 'payment-rejected' });
    expect(await secrets.get(`${SECRET_REF}/api-key`)).toEqual({ ok: true, value: OLD_API_KEY });
    expect(await secrets.get(`${SECRET_REF}/webhook-secret`)).toEqual({
      ok: true,
      value: OLD_WEBHOOK_SECRET,
    });
    expect(await secrets.get(`${SECRET_REF}/webhook-secret.previous`)).toEqual({
      ok: false,
      error: 'not-found',
    });
    expect((await current()).paymentAccount).toMatchObject({ apiKeyId: '01JKEYOLD' });
  });

  it('writes nothing when the provider is unavailable or the CoDi account read fails', async () => {
    await seedStore();
    verifier.failNext('provider-unavailable');
    expect(await rotate.execute(input())).toEqual({ ok: false, error: 'payment-provider-unavailable' });

    verifier.failNextBankAccountRead('provider-unavailable');
    expect(await rotate.execute(input())).toEqual({ ok: false, error: 'payment-provider-unavailable' });

    verifier.failNextBankAccountRead('invalid-account');
    expect(await rotate.execute(input())).toEqual({ ok: false, error: 'validation-failed' });

    expect(await secrets.get(`${SECRET_REF}/api-key`)).toEqual({ ok: true, value: OLD_API_KEY });
    expect(await secrets.get(`${SECRET_REF}/webhook-secret`)).toEqual({
      ok: true,
      value: OLD_WEBHOOK_SECRET,
    });
  });

  it('rejects invalid merchant input before calling the provider', async () => {
    await seedStore();
    verifier.acceptKey('only-this-key');
    expect(await rotate.execute(input({ apiKeyId: 'not a key id' }))).toEqual({
      ok: false,
      error: 'validation-failed',
    });
    expect(await rotate.execute(input({ bankAccountId: 'not an account' }))).toEqual({
      ok: false,
      error: 'validation-failed',
    });
    expect((await current()).paymentAccount?.apiKeyId).toBe('01JKEYOLD');
  });

  it('answers store-not-connected without touching a store that has no account', async () => {
    const registered = Store.register({
      id: STORE,
      name: 'Abarrotes de Katia',
      branch: null,
      entryCode: unwrapCode('katia-tienda'),
      paymentMode: 'demo',
      merchantId: OWNER,
      now: clock.now(),
    });
    if (!registered.ok) throw new Error('fixture');
    await repos.stores.save(registered.value);

    expect(await rotate.execute(input())).toEqual({ ok: false, error: 'store-not-connected' });
    expect(await secrets.get(`${SECRET_REF}/api-key`)).toEqual({ ok: false, error: 'not-found' });
  });

  it("never touches another merchant's store", async () => {
    await seedStore({ owner: OTHER_MERCHANT });
    expect(await rotate.execute(input())).toEqual({ ok: false, error: 'store-not-found' });
    expect(await secrets.get(`${SECRET_REF}/api-key`)).toEqual({ ok: true, value: OLD_API_KEY });
  });

  it('resumes a key-rejected suspension: pey just accepted the new key', async () => {
    await seedStore({ suspension: 'key-rejected', mode: 'demo' });
    const result = await rotate.execute(input());
    if (!result.ok) throw new Error(result.error);
    expect(result.value.isSuspended).toBe(false);
    expect(result.value.paymentMode).toBe('live');
  });

  // HACKATHON(#31): remove after Hackatón México 2026
  describe('outside the live-payments allowlist (hackathon demo mode, #31)', () => {
    const guarded = (store: SecretStore = secrets) =>
      new RotatePaymentAccount({
        stores: repos.stores,
        secrets: store,
        verifier,
        simulatedVerifier,
        livePayments: new AllowlistLivePayments([]),
        clock,
        logger,
      });

    it('rotates without asking pey or writing a secret, drops older ones and stays simulated', async () => {
      await seedStore({ suspension: 'key-rejected', mode: 'live' });
      const result = await guarded().execute(input());
      if (!result.ok) throw new Error(result.error);

      expect(verifier.calls).toBe(0);
      expect(simulatedVerifier.calls).toBe(1);
      expect(result.value.isSuspended).toBe(false);
      expect(result.value.paymentMode).toBe('demo');
      expect(result.value.paymentAccount).toMatchObject({
        apiKeyId: null,
        bankAccountId: null,
        codiStatus: 'ACTIVE',
        webhookSecretRotatedAt: clock.now(),
        previousWebhookSecretRetiredAt: null,
      });
      for (const ref of ['api-key', 'webhook-secret', 'webhook-secret.previous']) {
        expect(await secrets.get(`${SECRET_REF}/${ref}`)).toEqual({ ok: false, error: 'not-found' });
      }
      expect(JSON.stringify(logs)).not.toContain(NEW_API_KEY);
      expect(JSON.stringify(logs)).not.toContain(NEW_WEBHOOK_SECRET);
    });

    it('keeps a merchant pause and answers like the real path on bad input', async () => {
      await seedStore({ suspension: 'merchant', withSecrets: false });
      const paused = await guarded().execute(input());
      if (!paused.ok) throw new Error(paused.error);
      expect(paused.value.suspensionReason).toBe('merchant');

      expect(await guarded().execute(input({ apiKeyId: 'no válido' }))).toEqual({
        ok: false,
        error: 'validation-failed',
      });
      simulatedVerifier.acceptKey('key_only_this_one');
      expect(await guarded().execute(input())).toEqual({ ok: false, error: 'payment-rejected' });
      expect(verifier.calls).toBe(0);
    });

    it('answers store-not-connected without an account and internal-error when old keys cannot go', async () => {
      const registered = Store.register({
        id: STORE,
        name: 'Abarrotes de Katia',
        branch: null,
        entryCode: unwrapCode('katia-tienda'),
        paymentMode: 'demo',
        merchantId: OWNER,
        now: new Date('2026-12-01T10:00:00.000Z'),
      });
      if (!registered.ok) throw new Error(registered.error);
      await repos.stores.save(registered.value);
      expect(await guarded().execute(input())).toEqual({ ok: false, error: 'store-not-connected' });

      await seedStore();
      const failing: SecretStore = {
        durable: false,
        get: (ref) => secrets.get(ref),
        put: (ref, value) => secrets.put(ref, value),
        delete: () => Promise.resolve({ ok: false, error: 'unavailable' } as const),
      };
      expect(await guarded(failing).execute(input())).toEqual({ ok: false, error: 'internal-error' });
      expect(await secrets.get(`${SECRET_REF}/api-key`)).toEqual({ ok: true, value: OLD_API_KEY });
    });
  });

  it('clears an account-error suspension only when the CoDi account reports ACTIVE', async () => {
    await seedStore({ suspension: 'account-error', mode: 'demo', codiStatus: 'ACTIVE' });
    verifier.setCodiStatus('01JBANKOLD', 'PENDING');
    const stillPending = await rotate.execute(input());
    if (!stillPending.ok) throw new Error(stillPending.error);
    expect(stillPending.value.suspensionReason).toBe('account-error');
    expect(stillPending.value.paymentMode).toBe('demo');

    verifier.setCodiStatus('01JBANKOLD', 'ACTIVE');
    const active = await rotate.execute(input({ apiKeyId: '01JKEYNEW2' }));
    if (!active.ok) throw new Error(active.error);
    expect(active.value.isSuspended).toBe(false);
    expect(active.value.paymentMode).toBe('live');
  });

  it('keeps a merchant pause: rotation is not an explicit resume', async () => {
    await seedStore({ suspension: 'merchant', mode: 'demo' });
    const result = await rotate.execute(input());
    if (!result.ok) throw new Error(result.error);
    expect(result.value.suspensionReason).toBe('merchant');
    expect(result.value.paymentMode).toBe('demo');
  });

  it('keeps the current mode when the CoDi account is unknown, even if a stored status said ACTIVE', async () => {
    await seedStore({ bankAccountId: null, codiStatus: 'ACTIVE', mode: 'demo' });
    const result = await rotate.execute(input());
    if (!result.ok) throw new Error(result.error);
    // No bank account on file means no status re-read: rotation never invents activation.
    expect(result.value.paymentMode).toBe('demo');
  });

  it('keeps the current mode when the CoDi account is unknown (no bank account on file)', async () => {
    await seedStore({ bankAccountId: null, codiStatus: null, mode: 'live' });
    const result = await rotate.execute(input());
    if (!result.ok) throw new Error(result.error);
    expect(result.value.paymentMode).toBe('live');
    expect(result.value.paymentAccount?.codiStatus).toBeNull();
    // The new key id still routes webhooks by account.
    expect(result.value.paymentAccount?.apiKeyId).toBe('01JKEYNEW');
  });

  it('takes the bank account from the request when the merchant moved it and re-reads that status', async () => {
    await seedStore();
    verifier.setCodiStatus('01JBANKMOVED', 'PENDING');
    const result = await rotate.execute(input({ bankAccountId: '01JBANKMOVED' }));
    if (!result.ok) throw new Error(result.error);
    expect(result.value.paymentAccount).toMatchObject({
      bankAccountId: '01JBANKMOVED',
      codiStatus: 'PENDING',
    });
    expect(result.value.paymentMode).toBe('demo');
  });

  it('refuses to overwrite the pair when the previous secret cannot be preserved', async () => {
    await seedStore();
    const failing: SecretStore = {
      durable: true,
      get: (ref) => secrets.get(ref),
      put: (ref, value) =>
        ref.endsWith('webhook-secret.previous')
          ? Promise.resolve({ ok: false, error: 'unavailable' } as const)
          : secrets.put(ref, value),
      delete: (ref) => secrets.delete(ref),
    };
    const failingRotate = new RotatePaymentAccount({
      stores: repos.stores,
      secrets: failing,
      verifier,
      simulatedVerifier,
      livePayments,
      clock,
      logger,
    });

    expect(await failingRotate.execute(input())).toEqual({ ok: false, error: 'internal-error' });
    expect(await secrets.get(`${SECRET_REF}/api-key`)).toEqual({ ok: true, value: OLD_API_KEY });
    expect(await secrets.get(`${SECRET_REF}/webhook-secret`)).toEqual({
      ok: true,
      value: OLD_WEBHOOK_SECRET,
    });
  });

  it('repairs an account whose current webhook secret is missing, without inventing a previous one', async () => {
    await seedStore();
    await secrets.delete(`${SECRET_REF}/webhook-secret`);
    const result = await rotate.execute(input());
    if (!result.ok) throw new Error(result.error);
    expect(await secrets.get(`${SECRET_REF}/webhook-secret`)).toEqual({
      ok: true,
      value: NEW_WEBHOOK_SECRET,
    });
    expect(await secrets.get(`${SECRET_REF}/webhook-secret.previous`)).toEqual({
      ok: false,
      error: 'not-found',
    });
  });

  it('exposes the deadline the DTO reports', async () => {
    await seedStore();
    const result = await rotate.execute(input());
    if (!result.ok) throw new Error(result.error);
    const account = result.value.paymentAccount;
    if (!account) throw new Error('expected account');
    expect(previousWebhookSecretExpiresAt(account)).toEqual(
      new Date(clock.now().getTime() + WEBHOOK_SECRET_OVERLAP_MS),
    );
  });

  it('refuses a fixture store whose account is deployment-managed (#332)', async () => {
    // `katia`'s pair is rebuilt from the deployment's PEY_* variables on every boot: rotating it
    // from the seller login would silently be undone, so the money route stays deployment-managed.
    const fixture = storeId('store-katia');
    await repos.stores.save(
      Store.restore({
        id: fixture,
        name: 'Tienda de Katia',
        branch: null,
        entryCode: 'katia',
        paymentMode: 'demo',
        createdAt: new Date('2026-12-01T10:00:00.000Z'),
        merchantId: OWNER,
      }),
    );

    const guarded = new RotatePaymentAccount({
      stores: repos.stores,
      secrets,
      verifier,
      simulatedVerifier,
      livePayments,
      clock,
      logger,
      fixtureStoreIds: [fixture],
    });
    expect(await guarded.execute({ ...input(), storeId: fixture })).toEqual({
      ok: false,
      error: 'fixture-store-managed',
    });
    // Nothing was written for the fixture.
    expect(await secrets.get(`${SECRET_REF}/api-key`)).toEqual({ ok: false, error: 'not-found' });
  });
});
