import { Barcode, Money, Store, createProduct, merchantId, productId, storeId } from '@al-tiro/domain';
import { BARCODES, FixedClock, SequentialIds } from '@al-tiro/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { inMemoryRepositories } from '../../../src/adapters/persistence/in-memory/in-memory-repositories.js';
import { RepositoryStoreDirectory } from '../../../src/adapters/stores/repository-store-directory.js';
import type { Repositories } from '../../../src/application/ports/repositories/index.js';
import { RegisterStore } from '../../../src/application/use-cases/merchant/register-store.js';

const DEMO = storeId('store-demo');
const MERCHANT = merchantId('merchant-1');

const unwrap = <T>(result: { ok: true; value: T } | { ok: false; error: string }): T => {
  if (!result.ok) throw new Error(result.error);
  return result.value;
};

describe('RegisterStore', () => {
  let repos: Repositories;
  let register: RegisterStore;

  /** The demo store the directory resolves by entry code, with one product in its catalog. */
  const seedDemoStore = async (): Promise<void> => {
    await repos.stores.save(
      Store.restore({
        id: DEMO,
        name: 'Súper Al Tiro Demo',
        branch: null,
        entryCode: 'demo',
        paymentMode: 'demo',
        createdAt: new Date('2026-12-01T00:00:00.000Z'),
      }),
    );
    await repos.catalog.save(
      unwrap(
        createProduct({
          id: productId('p-leche'),
          storeId: DEMO,
          name: 'Leche entera 1 L',
          barcode: unwrap(Barcode.parse(BARCODES.ean13)),
          pricing: { kind: 'unit', price: Money.of(2_650) },
        }),
      ),
    );
  };

  beforeEach(() => {
    repos = inMemoryRepositories();
    register = new RegisterStore({
      stores: repos.stores,
      catalog: repos.catalog,
      directory: new RepositoryStoreDirectory(repos.stores),
      clock: new FixedClock('2026-12-01T12:00:00.000Z'),
      ids: new SequentialIds('id'),
    });
  });

  it('registers a store in demo mode with a code derived from its name', async () => {
    const result = await register.execute({
      merchantId: MERCHANT,
      name: 'Abarrotes La Esquina',
      branch: null,
    });

    if (!result.ok) throw new Error(result.error);
    expect(result.value.store).toMatchObject({
      name: 'Abarrotes La Esquina',
      entryCode: 'abarrotes-la-esquina',
      paymentMode: 'demo',
      branch: null,
    });
    expect(result.value.copiedProducts).toBe(0);
    expect(result.value.store.merchantId).toBe(MERCHANT);
    const stored = await repos.stores.findByEntryCode('abarrotes-la-esquina');
    expect(stored?.ownedBy(MERCHANT)).toBe(true);
  });

  it('appends a suffix when the readable code is taken', async () => {
    await register.execute({ merchantId: MERCHANT, name: 'Abarrotes', branch: null });
    const second = await register.execute({ merchantId: MERCHANT, name: 'Abarrotes', branch: null });

    if (!second.ok) throw new Error(second.error);
    expect(second.value.store.entryCode).toMatch(/^abarrotes-/);
    expect(second.value.store.entryCode).not.toBe('abarrotes');
  });

  it('honours a requested code and refuses a duplicate or an invalid one', async () => {
    const explicit = await register.execute({
      merchantId: MERCHANT,
      name: 'Papelería',
      branch: null,
      entryCode: 'centro',
    });
    if (!explicit.ok) throw new Error(explicit.error);
    expect(explicit.value.store.entryCode).toBe('centro');

    expect(
      await register.execute({ merchantId: MERCHANT, name: 'Otra', branch: null, entryCode: 'centro' }),
    ).toEqual({
      ok: false,
      error: 'entry-code-taken',
    });
    expect(
      await register.execute({ merchantId: MERCHANT, name: 'Otra', branch: null, entryCode: 'Con Espacio' }),
    ).toEqual({
      ok: false,
      error: 'invalid-entry-code',
    });
  });

  it('refuses a name that is empty or too long', async () => {
    expect(await register.execute({ merchantId: MERCHANT, name: ' A ', branch: null })).toEqual({
      ok: false,
      error: 'invalid-name',
    });
    expect(await register.execute({ merchantId: MERCHANT, name: 'x'.repeat(81), branch: null })).toEqual({
      ok: false,
      error: 'invalid-name',
    });
  });

  it('copies another store catalog so the new store is scannable immediately', async () => {
    await seedDemoStore();

    const result = await register.execute({
      merchantId: MERCHANT,
      name: 'Sucursal Nueva',
      branch: 'Centro',
      copyCatalogFrom: 'demo',
    });

    if (!result.ok) throw new Error(result.error);
    expect(result.value.copiedProducts).toBe(1);
    const products = await repos.catalog.listByStore(result.value.store.id);
    expect(products.map((p) => p.name)).toEqual(['Leche entera 1 L']);
    expect(products[0]?.storeId).toBe(result.value.store.id);
    // The copy has its own id: editing one store's catalog never touches the other's.
    expect(products[0]?.id).not.toBe(productId('p-leche'));
  });

  it('reports an unknown catalog source instead of creating a half-store', async () => {
    expect(
      await register.execute({
        merchantId: MERCHANT,
        name: 'Sucursal Nueva',
        branch: null,
        copyCatalogFrom: 'nadie',
      }),
    ).toEqual({ ok: false, error: 'store-not-found' });
  });
});
