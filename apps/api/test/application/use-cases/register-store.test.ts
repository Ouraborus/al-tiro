import {
  Barcode,
  Money,
  Store,
  createProduct,
  merchantId,
  productId,
  storeId,
  type MerchantId,
  type StoreId,
} from '@al-tiro/domain';
import { BARCODES, FixedClock, SequentialIds } from '@al-tiro/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { inMemoryRepositories } from '../../../src/adapters/persistence/in-memory/in-memory-repositories.js';
import type { Repositories } from '../../../src/application/ports/repositories/index.js';
import { RegisterStore } from '../../../src/application/use-cases/merchant/register-store.js';

const DEMO = storeId('store-demo');
const MERCHANT = merchantId('merchant-1');
const OTHER_MERCHANT = merchantId('merchant-2');

const unwrap = <T>(result: { ok: true; value: T } | { ok: false; error: string }): T => {
  if (!result.ok) throw new Error(result.error);
  return result.value;
};

describe('RegisterStore', () => {
  let repos: Repositories;
  let register: RegisterStore;

  /** A registered store with one product in its catalog, owned by `ownerMerchantId` (or nobody). */
  const seedStoreWithCatalog = async (props: {
    readonly id: StoreId;
    readonly entryCode: string;
    readonly ownerMerchantId?: MerchantId | null;
  }): Promise<void> => {
    await repos.stores.save(
      Store.restore({
        id: props.id,
        name: `Tienda ${props.entryCode}`,
        branch: null,
        entryCode: props.entryCode,
        paymentMode: 'demo',
        createdAt: new Date('2026-12-01T00:00:00.000Z'),
        merchantId: props.ownerMerchantId ?? null,
      }),
    );
    await repos.catalog.save(
      unwrap(
        createProduct({
          id: productId(`p-${props.entryCode}`),
          storeId: props.id,
          name: 'Leche entera 1 L',
          barcode: unwrap(Barcode.parse(BARCODES.ean13)),
          pricing: { kind: 'unit', price: Money.of(2_650) },
        }),
      ),
    );
  };

  /** The same use case with the catalog templates a deployment would pass (#296). */
  const withCatalogTemplates = (ids: readonly StoreId[]): RegisterStore =>
    new RegisterStore({
      stores: repos.stores,
      catalog: repos.catalog,
      clock: new FixedClock('2026-12-01T12:00:00.000Z'),
      ids: new SequentialIds('id'),
      catalogTemplateStoreIds: ids,
    });

  beforeEach(() => {
    repos = inMemoryRepositories();
    register = new RegisterStore({
      stores: repos.stores,
      catalog: repos.catalog,
      clock: new FixedClock('2026-12-01T12:00:00.000Z'),
      ids: new SequentialIds('id'),
      catalogTemplateStoreIds: [],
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

  it('copies the catalog of another store the same merchant owns', async () => {
    await seedStoreWithCatalog({
      id: storeId('store-mio'),
      entryCode: 'mi-centro',
      ownerMerchantId: MERCHANT,
    });

    const result = await register.execute({
      merchantId: MERCHANT,
      name: 'Sucursal Nueva',
      branch: 'Centro',
      copyCatalogFrom: 'mi-centro',
    });

    if (!result.ok) throw new Error(result.error);
    expect(result.value.copiedProducts).toBe(1);
    const products = await repos.catalog.listByStore(result.value.store.id);
    expect(products.map((p) => p.name)).toEqual(['Leche entera 1 L']);
    expect(products[0]?.storeId).toBe(result.value.store.id);
    // The copy has its own id: editing one store's catalog never touches the other's.
    expect(products[0]?.id).not.toBe(productId('p-mi-centro'));
  });

  it('copies a catalog template the deployment offers, and only that', async () => {
    // The seeded demo store belongs to nobody (ADR-0021): only an injected template authorizes it.
    await seedStoreWithCatalog({ id: DEMO, entryCode: 'demo' });

    const withTemplate = await withCatalogTemplates([DEMO]).execute({
      merchantId: MERCHANT,
      name: 'Sucursal Nueva',
      branch: null,
      copyCatalogFrom: 'demo',
    });
    if (!withTemplate.ok) throw new Error(withTemplate.error);
    expect(withTemplate.value.copiedProducts).toBe(1);
    const products = await repos.catalog.listByStore(withTemplate.value.store.id);
    expect(products.map((p) => p.name)).toEqual(['Leche entera 1 L']);

    const withoutTemplate = await register.execute({
      merchantId: MERCHANT,
      name: 'Otra Sucursal',
      branch: null,
      copyCatalogFrom: 'demo',
    });
    expect(withoutTemplate).toEqual({ ok: false, error: 'store-not-found' });
    // The refused registration left nothing behind (#296): only the template copy exists.
    expect(await repos.stores.findByEntryCode('otra-sucursal')).toBeNull();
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

    // Nothing was saved: the source is resolved before the store is registered (#296).
    expect(await repos.stores.findByMerchantId(MERCHANT)).toEqual([]);
    expect(await repos.stores.findByEntryCode('sucursal-nueva')).toBeNull();
  });

  it("never copies another merchant's catalog from its entry code", async () => {
    await seedStoreWithCatalog({
      id: storeId('store-a'),
      entryCode: 'tienda-a',
      ownerMerchantId: OTHER_MERCHANT,
    });

    expect(
      await register.execute({
        merchantId: MERCHANT,
        name: 'Sucursal Copiada',
        branch: null,
        copyCatalogFrom: 'tienda-a',
      }),
    ).toEqual({ ok: false, error: 'store-not-found' });

    // Neither merchant gained or lost a store or a product.
    expect(await repos.stores.findByMerchantId(MERCHANT)).toEqual([]);
    expect(await repos.stores.findByMerchantId(OTHER_MERCHANT)).toHaveLength(1);
    expect(await repos.catalog.listByStore(storeId('store-a'))).toHaveLength(1);
  });
});
