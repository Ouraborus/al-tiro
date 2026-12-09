import {
  EntryCode,
  Store,
  err,
  merchantId,
  paymentAccount,
  storeId,
  type Result,
  type StoreId,
} from '@al-tiro/domain';
import { beforeEach, describe, expect, it } from 'vitest';
import { InMemorySecretStore } from '../../../src/adapters/secrets/in-memory-secret-store.js';
import type { Logger } from '../../../src/application/ports/logger.js';
import type { StoreRepository } from '../../../src/application/ports/repositories/store-repository.js';
import type { SecretStore, SecretWriteError } from '../../../src/application/ports/secret-store.js';
import { DisconnectPaymentAccount } from '../../../src/application/use-cases/merchant/disconnect-payment-account.js';
import { inMemoryRepositories } from '../../../src/adapters/persistence/in-memory/in-memory-repositories.js';

const OWNER = merchantId('merchant-katia');
const OTHER = merchantId('merchant-other');
const STORE = storeId('store-katia-1');
const API_KEY = 'key_secret_value_123';
const WEBHOOK_SECRET = 'whsec_secret_value_456';
const API_KEY_REF = `store/${STORE}/pey/api-key`;
const WEBHOOK_SECRET_REF = `store/${STORE}/pey/webhook-secret`;
const PREVIOUS_WEBHOOK_SECRET_REF = `store/${STORE}/pey/webhook-secret.previous`;

const unwrapCode = (raw: string) => {
  const parsed = EntryCode.parse(raw);
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.value;
};

describe('DisconnectPaymentAccount', () => {
  let stores: StoreRepository;
  let secrets: InMemorySecretStore;
  let logs: { message: string; context: Record<string, unknown> }[];
  let disconnect: DisconnectPaymentAccount;

  const logger: Logger = {
    info: (message, context = {}) => logs.push({ message, context }),
    warn: (message, context = {}) => logs.push({ message, context }),
    error: (message, context = {}) => logs.push({ message, context }),
  };

  const seedStore = async (
    options: { owner?: string; mode?: 'demo' | 'live'; withAccount?: boolean; suspended?: boolean } = {},
  ): Promise<StoreId> => {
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
    if (options.withAccount === false) {
      await stores.save(registered.value);
      return STORE;
    }
    const account = paymentAccount({
      provider: 'pey',
      secretRef: `store/${STORE}/pey`,
      apiKeyId: '01JKEY',
      bankAccountId: '01JBANK',
      codiStatus: 'ACTIVE',
      connectedAt: new Date(0),
    });
    if (!account.ok) throw new Error(account.error);
    let store = registered.value.connectPaymentAccount(account.value).withPaymentMode(options.mode ?? 'live');
    if (options.suspended) store = store.suspend('merchant', new Date(0));
    await stores.save(store);
    await secrets.put(API_KEY_REF, API_KEY);
    await secrets.put(WEBHOOK_SECRET_REF, WEBHOOK_SECRET);
    // A rotation (#109) may have left a retired webhook secret for its overlap window.
    await secrets.put(PREVIOUS_WEBHOOK_SECRET_REF, 'whsec_retired_secret_value');
    return STORE;
  };

  const current = async () => {
    const store = await stores.findById(STORE);
    if (!store) throw new Error('missing store');
    return store;
  };

  beforeEach(() => {
    stores = inMemoryRepositories().stores;
    secrets = new InMemorySecretStore();
    logs = [];
    disconnect = new DisconnectPaymentAccount({ stores, secrets, logger });
  });

  it('deletes both credential refs, forgets the account and returns to the simulated provider', async () => {
    await seedStore({ mode: 'live', suspended: true });

    const result = await disconnect.execute({ merchantId: OWNER, storeId: STORE });
    if (!result.ok) throw new Error(result.error);

    expect(await secrets.get(API_KEY_REF)).toEqual({ ok: false, error: 'not-found' });
    expect(await secrets.get(WEBHOOK_SECRET_REF)).toEqual({ ok: false, error: 'not-found' });
    expect(await secrets.get(PREVIOUS_WEBHOOK_SECRET_REF)).toEqual({ ok: false, error: 'not-found' });
    expect(result.value.paymentAccount).toBeNull();
    expect(result.value.paymentMode).toBe('demo');
    expect(result.value.isSuspended).toBe(false);

    const stored = await current();
    expect(stored.paymentAccount).toBeNull();
    expect(stored.paymentMode).toBe('demo');
    // The identifiers go with the account: no stale key can route a later delivery here.
    expect(await stores.findByApiKeyId('01JKEY')).toBeNull();
    expect(await stores.findByBankAccountId('01JBANK')).toBeNull();

    // Logs carry the ref, never the secret values.
    const logged = JSON.stringify(logs);
    expect(logs.map((l) => l.message)).toContain('merchant payment account disconnected');
    expect(logged).toContain(`store/${STORE}/pey`);
    expect(logged).not.toContain(API_KEY);
    expect(logged).not.toContain(WEBHOOK_SECRET);
  });

  it('is idempotent when there is no connected account', async () => {
    await seedStore({ withAccount: false, mode: 'demo' });

    const first = await disconnect.execute({ merchantId: OWNER, storeId: STORE });
    const second = await disconnect.execute({ merchantId: OWNER, storeId: STORE });
    if (!first.ok || !second.ok) throw new Error('expected ok');
    expect(first.value.paymentAccount).toBeNull();
    expect(second.value.paymentAccount).toBeNull();
    expect((await current()).paymentMode).toBe('demo');
  });

  it("never touches another merchant's store", async () => {
    await seedStore({ owner: OTHER, mode: 'live' });

    expect(await disconnect.execute({ merchantId: OWNER, storeId: STORE })).toEqual({
      ok: false,
      error: 'store-not-found',
    });
    // The owner's account and secrets are intact.
    expect((await current()).paymentAccount?.apiKeyId).toBe('01JKEY');
    expect(await secrets.get(API_KEY_REF)).toEqual({ ok: true, value: API_KEY });
  });

  it('keeps the account when the secret store cannot delete, so a retry is safe', async () => {
    await seedStore({ mode: 'live' });
    const failing: SecretStore = {
      durable: true,
      get: (ref) => secrets.get(ref),
      put: (ref, value) => secrets.put(ref, value),
      delete: (): Promise<Result<void, SecretWriteError>> => Promise.resolve(err('unavailable')),
    };
    const failingDisconnect = new DisconnectPaymentAccount({ stores, secrets: failing, logger });

    expect(await failingDisconnect.execute({ merchantId: OWNER, storeId: STORE })).toEqual({
      ok: false,
      error: 'internal-error',
    });
    // Nothing was cleared, so the merchant can retry and no secret is left dangling.
    expect((await current()).paymentAccount).not.toBeNull();
    expect(await secrets.get(API_KEY_REF)).toEqual({ ok: true, value: API_KEY });

    // The real store completes the retry.
    const retried = await disconnect.execute({ merchantId: OWNER, storeId: STORE });
    expect(retried.ok).toBe(true);
    expect((await current()).paymentAccount).toBeNull();
  });

  it('refuses a fixture store whose account is deployment-managed (#332)', async () => {
    // `katia`'s account is rebuilt from the deployment's PEY_* variables on every boot. Once an
    // operator seller owns it, the seller may manage the catalog and metrics, not the money route.
    const fixture = storeId('store-katia');
    const registered = Store.register({
      id: fixture,
      name: 'Tienda de Katia',
      branch: null,
      entryCode: unwrapCode('katia'),
      paymentMode: 'demo',
      merchantId: OWNER,
      now: new Date('2026-12-01T10:00:00.000Z'),
    });
    if (!registered.ok) throw new Error(registered.error);
    await stores.save(registered.value);

    const guarded = new DisconnectPaymentAccount({ stores, secrets, logger, fixtureStoreIds: [fixture] });
    expect(await guarded.execute({ merchantId: OWNER, storeId: fixture })).toEqual({
      ok: false,
      error: 'fixture-store-managed',
    });
    expect((await stores.findById(fixture))?.paymentMode).toBe('demo');
  });
});
