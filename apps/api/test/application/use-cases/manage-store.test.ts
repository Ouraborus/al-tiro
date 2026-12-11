import { EntryCode, Store, merchantId, paymentAccount, storeId, type StoreId } from '@al-tiro/domain';
import { beforeEach, describe, expect, it } from 'vitest';
import { InMemorySecretStore } from '../../../src/adapters/secrets/in-memory-secret-store.js';
import { inMemoryRepositories } from '../../../src/adapters/persistence/in-memory/in-memory-repositories.js';
import type { StoreRepository } from '../../../src/application/ports/repositories/store-repository.js';
import { ArchiveStore, RenameStore } from '../../../src/application/use-cases/merchant/manage-store.js';

const OWNER = merchantId('merchant-katia');
const OTHER = merchantId('merchant-other');
const STORE = storeId('store-kati');
const NOW = new Date('2026-12-11T18:00:00.000Z');
const API_KEY_REF = `store/${STORE}/pey/api-key`;
const WEBHOOK_SECRET_REF = `store/${STORE}/pey/webhook-secret`;

const code = (raw: string) => {
  const parsed = EntryCode.parse(raw);
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.value;
};

describe('RenameStore and ArchiveStore (#385)', () => {
  let stores: StoreRepository;
  let secrets: InMemorySecretStore;
  let rename: RenameStore;
  let archive: ArchiveStore;

  const seed = async (options: { owner?: string; connected?: boolean } = {}): Promise<StoreId> => {
    const registered = Store.register({
      id: STORE,
      name: 'Kati',
      branch: 'CDMX',
      entryCode: code('kati'),
      paymentMode: 'demo',
      merchantId: merchantId(options.owner ?? OWNER),
      now: new Date('2026-12-03T17:00:00.000Z'),
    });
    if (!registered.ok) throw new Error(registered.error);
    let store = registered.value;
    if (options.connected) {
      const account = paymentAccount({
        provider: 'pey',
        secretRef: `store/${STORE}/pey`,
        apiKeyId: '01JKEY',
        bankAccountId: '01JBANK',
        codiStatus: 'ACTIVE',
        connectedAt: new Date(0),
      });
      if (!account.ok) throw new Error(account.error);
      store = store.connectPaymentAccount(account.value).withPaymentMode('live');
      await secrets.put(API_KEY_REF, 'key_value');
      await secrets.put(WEBHOOK_SECRET_REF, 'whsec_value');
    }
    await stores.save(store);
    return STORE;
  };

  beforeEach(() => {
    stores = inMemoryRepositories().stores;
    secrets = new InMemorySecretStore();
    rename = new RenameStore({ stores });
    archive = new ArchiveStore({ stores, secrets, clock: { now: () => NOW } });
  });

  it('the owner renames the store; the entry code stays', async () => {
    await seed();
    const result = await rename.execute({
      merchantId: OWNER,
      storeId: STORE,
      name: 'Tienda de Katia',
      branch: null,
    });
    if (!result.ok) throw new Error(result.error);
    const stored = await stores.findById(STORE);
    expect(stored?.name).toBe('Tienda de Katia');
    expect(stored?.branch).toBeNull();
    expect(stored?.entryCode).toBe('kati');
  });

  it('another merchant cannot rename or archive the store: it does not exist for them', async () => {
    await seed({ owner: OTHER });
    expect(await rename.execute({ merchantId: OWNER, storeId: STORE, name: 'Mía', branch: null })).toEqual({
      ok: false,
      error: 'store-not-found',
    });
    expect(
      await archive.execute({ by: { kind: 'merchant', merchantId: OWNER }, storeId: STORE, reason: null }),
    ).toEqual({ ok: false, error: 'store-not-found' });
    expect((await stores.findById(STORE))?.isArchived).toBe(false);
  });

  it('archiving deletes the pey credentials, forgets the account and leaves every list', async () => {
    await seed({ connected: true });
    const result = await archive.execute({
      by: { kind: 'merchant', merchantId: OWNER },
      storeId: STORE,
      reason: 'cerré la tienda',
    });
    if (!result.ok) throw new Error(result.error);

    expect(await secrets.get(API_KEY_REF)).toEqual({ ok: false, error: 'not-found' });
    expect(await secrets.get(WEBHOOK_SECRET_REF)).toEqual({ ok: false, error: 'not-found' });
    const stored = await stores.findById(STORE);
    expect(stored?.archive).toEqual({ at: NOW, by: OWNER, reason: 'cerré la tienda' });
    expect(stored?.paymentAccount).toBeNull();
    expect(stored?.paymentMode).toBe('demo');
    expect(await stores.findByApiKeyId('01JKEY')).toBeNull();
    // Out of the buyer directory, but the code stays reserved for the store.
    expect((await stores.listActive(200)).map((s) => s.id)).not.toContain(STORE);
    expect((await stores.findByEntryCode('kati'))?.id).toBe(STORE);
    // The owner can no longer rename it.
    expect(await rename.execute({ merchantId: OWNER, storeId: STORE, name: 'Otra', branch: null })).toEqual({
      ok: false,
      error: 'store-not-found',
    });
  });

  it('the admin archives any store with a reason, and archiving twice keeps the first record', async () => {
    await seed({ owner: OTHER });
    const first = await archive.execute({
      by: { kind: 'admin', accountId: 'admin-1' },
      storeId: STORE,
      reason: 'Tienda de prueba del equipo',
    });
    const second = await archive.execute({
      by: { kind: 'merchant', merchantId: OTHER },
      storeId: STORE,
      reason: 'otra razón',
    });
    if (!first.ok || !second.ok) throw new Error('expected ok');
    expect(second.value.archive).toEqual({ at: NOW, by: 'admin-1', reason: 'Tienda de prueba del equipo' });
  });

  it('an unknown store is not found for the admin either', async () => {
    expect(
      await archive.execute({ by: { kind: 'admin', accountId: 'admin-1' }, storeId: STORE, reason: 'x y z' }),
    ).toEqual({ ok: false, error: 'store-not-found' });
  });
});
