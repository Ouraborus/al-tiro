import {
  EntryCode,
  Store,
  WEBHOOK_SECRET_OVERLAP_MS,
  merchantId,
  paymentAccount,
  previousWebhookSecretExpiresAt,
  storeId,
  type StoreId,
} from '@al-tiro/domain';
import { FixedClock } from '@al-tiro/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { inMemoryRepositories } from '../../../src/adapters/persistence/in-memory/in-memory-repositories.js';
import { InMemorySecretStore } from '../../../src/adapters/secrets/in-memory-secret-store.js';
import type { Logger } from '../../../src/application/ports/logger.js';
import type { Repositories } from '../../../src/application/ports/repositories/index.js';
import type { SecretStore } from '../../../src/application/ports/secret-store.js';
import { CleanupRetiredWebhookSecrets } from '../../../src/application/use-cases/merchant/cleanup-retired-webhook-secrets.js';

const OWNER = merchantId('merchant-katia');
const RETIRED_AT = new Date('2026-12-02T12:00:00.000Z');
const RETIRED_SECRET = 'whsec_retired_secret_value';

const unwrapCode = (raw: string) => {
  const parsed = EntryCode.parse(raw);
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.value;
};

describe('CleanupRetiredWebhookSecrets', () => {
  let repos: Repositories;
  let secrets: InMemorySecretStore;
  let clock: FixedClock;
  let logs: { level: string; message: string; context: Record<string, unknown> }[];
  let cleanup: CleanupRetiredWebhookSecrets;

  const logger: Logger = {
    info: (message, context = {}) => logs.push({ level: 'info', message, context }),
    warn: (message, context = {}) => logs.push({ level: 'warn', message, context }),
    error: (message, context = {}) => logs.push({ level: 'error', message, context }),
  };

  const seedStore = async (
    id: StoreId,
    options: { retiredAt?: Date | null; withSecret?: boolean } = {},
  ): Promise<void> => {
    const registered = Store.register({
      id,
      name: `Tienda ${id}`,
      branch: null,
      entryCode: unwrapCode(`tienda-${String(id)}`),
      paymentMode: 'live',
      merchantId: OWNER,
      now: RETIRED_AT,
    });
    if (!registered.ok) throw new Error(registered.error);
    const retiredAt = options.retiredAt === undefined ? RETIRED_AT : options.retiredAt;
    const account = paymentAccount({
      provider: 'pey',
      apiKeyId: '01JKEY',
      secretRef: `store/${id}/pey`,
      codiStatus: 'ACTIVE',
      connectedAt: RETIRED_AT,
      webhookSecretRotatedAt: retiredAt,
      previousWebhookSecretRetiredAt: retiredAt,
    });
    if (!account.ok) throw new Error(account.error);
    await repos.stores.save(registered.value.connectPaymentAccount(account.value));
    if (options.withSecret !== false) {
      await secrets.put(`store/${id}/pey/webhook-secret.previous`, RETIRED_SECRET);
    }
  };

  const accountOf = async (id: StoreId) => (await repos.stores.findById(id))?.paymentAccount ?? null;

  beforeEach(() => {
    repos = inMemoryRepositories();
    secrets = new InMemorySecretStore();
    clock = new FixedClock(RETIRED_AT);
    logs = [];
    cleanup = new CleanupRetiredWebhookSecrets({ stores: repos.stores, secrets, clock, logger });
  });

  it('keeps the retired secret while the overlap window is open', async () => {
    await seedStore(storeId('store-a'));
    clock.advance(WEBHOOK_SECRET_OVERLAP_MS - 1);

    expect(await cleanup.execute()).toEqual({ scanned: 1, cleaned: 0 });
    expect(await secrets.get('store/store-a/pey/webhook-secret.previous')).toEqual({
      ok: true,
      value: RETIRED_SECRET,
    });
    expect((await accountOf(storeId('store-a')))?.previousWebhookSecretRetiredAt).toEqual(RETIRED_AT);
  });

  it('deletes the retired secret after the window, at the boundary, and clears the deadline', async () => {
    await seedStore(storeId('store-a'));
    clock.advance(WEBHOOK_SECRET_OVERLAP_MS);

    expect(await cleanup.execute()).toEqual({ scanned: 1, cleaned: 1 });
    expect(await secrets.get('store/store-a/pey/webhook-secret.previous')).toEqual({
      ok: false,
      error: 'not-found',
    });
    const account = await accountOf(storeId('store-a'));
    expect(account?.previousWebhookSecretRetiredAt).toBeNull();
    // The rotation audit instant stays: the account records that it was rotated.
    expect(account?.webhookSecretRotatedAt).toEqual(RETIRED_AT);
    expect(account && previousWebhookSecretExpiresAt(account)).toBeNull();

    const logged = logs.find((l) => l.message === 'retired webhook secret deleted');
    expect(logged?.context).toMatchObject({
      storeId: 'store-a',
      secretRef: 'store/store-a/pey',
      previousWebhookSecretRef: 'store/store-a/pey/webhook-secret.previous',
    });
    expect(JSON.stringify(logs)).not.toContain(RETIRED_SECRET);
  });

  it('is idempotent: a second run has nothing left to do', async () => {
    await seedStore(storeId('store-a'));
    clock.advance(WEBHOOK_SECRET_OVERLAP_MS);
    expect((await cleanup.execute()).cleaned).toBe(1);
    expect(await cleanup.execute()).toEqual({ cleaned: 0, scanned: 1 });
  });

  it('also finishes a run interrupted after the delete, and tolerates a ref already missing', async () => {
    await seedStore(storeId('store-a'), { withSecret: false });
    clock.advance(WEBHOOK_SECRET_OVERLAP_MS);

    expect(await cleanup.execute()).toEqual({ scanned: 1, cleaned: 1 });
    expect((await accountOf(storeId('store-a')))?.previousWebhookSecretRetiredAt).toBeNull();
  });

  it('skips stores without a rotation and without an account', async () => {
    await seedStore(storeId('store-a'), { retiredAt: null });
    const registered = Store.register({
      id: storeId('store-b'),
      name: 'Sin cuenta',
      branch: null,
      entryCode: unwrapCode('tienda-sin-cuenta'),
      paymentMode: 'demo',
      merchantId: OWNER,
      now: RETIRED_AT,
    });
    if (!registered.ok) throw new Error('fixture');
    await repos.stores.save(registered.value);
    clock.advance(WEBHOOK_SECRET_OVERLAP_MS);

    expect(await cleanup.execute()).toEqual({ scanned: 1, cleaned: 0 });
  });

  it('treats a second rotation inside the window by its newer deadline', async () => {
    await seedStore(storeId('store-a'));
    clock.advance(WEBHOOK_SECRET_OVERLAP_MS / 2);
    // The merchant rotated again: the previous slot now holds the newer secret.
    const registered = await repos.stores.findById(storeId('store-a'));
    const account = registered?.paymentAccount;
    if (!account) throw new Error('fixture');
    await repos.stores.save(
      registered.connectPaymentAccount({
        ...account,
        webhookSecretRotatedAt: clock.now(),
        previousWebhookSecretRetiredAt: clock.now(),
      }),
    );

    expect((await cleanup.execute()).cleaned).toBe(0);
    clock.advance(WEBHOOK_SECRET_OVERLAP_MS);
    expect((await cleanup.execute()).cleaned).toBe(1);
  });

  it('keeps the account untouched when the secret cannot be deleted, and retries later', async () => {
    await seedStore(storeId('store-a'));
    clock.advance(WEBHOOK_SECRET_OVERLAP_MS);
    const failing: SecretStore = {
      durable: true,
      get: (ref) => secrets.get(ref),
      put: (ref, value) => secrets.put(ref, value),
      delete: () => Promise.resolve({ ok: false, error: 'unavailable' } as const),
    };
    const failingCleanup = new CleanupRetiredWebhookSecrets({
      stores: repos.stores,
      secrets: failing,
      clock,
      logger,
    });

    expect(await failingCleanup.execute()).toEqual({ scanned: 1, cleaned: 0 });
    expect((await accountOf(storeId('store-a')))?.previousWebhookSecretRetiredAt).toEqual(RETIRED_AT);
    expect(logs.some((l) => l.message === 'could not delete a retired webhook secret; will retry')).toBe(
      true,
    );

    // The next run with a working store completes the cleanup.
    expect((await cleanup.execute()).cleaned).toBe(1);
  });
});
