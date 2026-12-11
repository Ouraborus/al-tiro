import {
  Barcode,
  EntryCode,
  Money,
  Store,
  confirmProductTax,
  createProduct,
  createTaxProfile,
  merchantId,
  productId,
  storeId,
  type Result,
  type StoreId,
} from '@al-tiro/domain';
import { BARCODES, FixedClock } from '@al-tiro/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { inMemoryRepositories } from '../../../src/adapters/persistence/in-memory/in-memory-repositories.js';
import type { Repositories } from '../../../src/application/ports/repositories/index.js';
import {
  FindMerchantProductByBarcode,
  RemoveMerchantProductByBarcode,
  SaveMerchantProductByBarcode,
} from '../../../src/application/use-cases/catalog/manage-products.js';

const OWNER = merchantId('merchant-katia');
const OTHER_MERCHANT = merchantId('merchant-other');
const STORE = storeId('store-katia');
const OTHER_STORE = storeId('store-otra');
const BARCODE = BARCODES.ean13;
const PRODUCT_ID = productId(`${STORE}-bc-${BARCODE}`);

const unwrap = <T>(result: Result<T, string>): T => {
  if (!result.ok) throw new Error(result.error);
  return result.value;
};

const barcodeOf = (raw: string) => unwrap(Barcode.parse(raw));
const NOW = new Date('2026-12-03T12:00:00.000Z');

const unwrapCode = (raw: string) => unwrap(EntryCode.parse(raw));

const aStore = (id: StoreId, owner = OWNER, name = 'Tienda de Katia'): Store =>
  unwrap(
    Store.register({
      id,
      name,
      branch: null,
      entryCode: unwrapCode(id.replace('store-', '')),
      paymentMode: 'demo',
      merchantId: owner,
      now: new Date('2026-12-01T10:00:00.000Z'),
    }),
  );

describe('products by barcode', () => {
  let repos: Repositories;
  let find: FindMerchantProductByBarcode;
  let save: SaveMerchantProductByBarcode;
  let remove: RemoveMerchantProductByBarcode;

  beforeEach(async () => {
    repos = inMemoryRepositories();
    await repos.stores.save(aStore(STORE));
    find = new FindMerchantProductByBarcode({ stores: repos.stores, catalog: repos.catalog });
    save = new SaveMerchantProductByBarcode({ stores: repos.stores, catalog: repos.catalog });
    remove = new RemoveMerchantProductByBarcode({
      stores: repos.stores,
      catalog: repos.catalog,
      clock: new FixedClock(NOW),
    });
  });

  const input = (overrides: Record<string, unknown> = {}) => ({
    merchantId: OWNER,
    storeId: STORE,
    barcode: BARCODE,
    name: 'Leche entera 1 L',
    price: Money.of(2_650),
    ...overrides,
  });

  const findInput = (overrides: Record<string, unknown> = {}) => ({
    merchantId: OWNER,
    storeId: STORE,
    barcode: BARCODE,
    ...overrides,
  });

  it('creates a unit product with a deterministic id derived from the barcode', async () => {
    const result = await save.execute(input());
    if (!result.ok) throw new Error(result.error);

    expect(result.value.created).toBe(true);
    expect(result.value.product).toMatchObject({
      id: PRODUCT_ID,
      storeId: STORE,
      name: 'Leche entera 1 L',
      barcode: { value: BARCODE },
      pricing: { kind: 'unit', price: { centavos: 2_650 } },
      requiresCheck: false,
    });
    // No tax data: it shows up in the existing "missing tax" list, which is correct.
    expect(result.value.product.tax).toBeUndefined();

    const stored = await repos.catalog.findById(PRODUCT_ID);
    expect(stored).toMatchObject({ id: PRODUCT_ID, name: 'Leche entera 1 L' });
  });

  it('reprices the same barcode without duplicating it or losing its tax data', async () => {
    const created = await save.execute(input());
    if (!created.ok) throw new Error(created.error);

    // The merchant has already confirmed the tax data for CFDI (#135).
    const tax = createTaxProfile({ productKey: '50202306', unitKey: 'H87', iva: 'rate-16' });
    if (!tax.ok) throw new Error(tax.error);
    const withTax = confirmProductTax(
      created.value.product,
      tax.value,
      OWNER,
      new Date('2026-12-02T10:00:00.000Z'),
    );
    const savedTax = await repos.catalog.save(withTax);
    if (!savedTax.ok) throw new Error(savedTax.error);
    // This product is worth a manual count at the exit; a price change must not clear the flag.
    const savedCheck = await repos.catalog.save({ ...withTax, requiresCheck: true });
    if (!savedCheck.ok) throw new Error(savedCheck.error);

    const repriced = await save.execute(input({ name: 'Leche entera 1 L (nueva)', price: Money.of(2_990) }));
    if (!repriced.ok) throw new Error(repriced.error);

    expect(repriced.value.created).toBe(false);
    expect(repriced.value.product).toMatchObject({
      id: PRODUCT_ID,
      name: 'Leche entera 1 L (nueva)',
      pricing: { kind: 'unit', price: { centavos: 2_990 } },
      requiresCheck: true,
    });
    // The confirmed tax data (and who/when confirmed it) survives a price change.
    expect(repriced.value.product.tax).toEqual(tax.value);
    expect(repriced.value.product.taxConfirmation).toEqual({
      by: OWNER,
      at: new Date('2026-12-02T10:00:00.000Z'),
    });
    // One product, not two.
    expect(await repos.catalog.listByStore(STORE)).toHaveLength(1);
  });

  it('keeps the name when only the price changes, and trims what it stores', async () => {
    const created = await save.execute(input({ name: '  Leche entera  ' }));
    if (!created.ok) throw new Error(created.error);
    expect(created.value.product.name).toBe('Leche entera');

    const repriced = await save.execute(input({ name: 'Leche entera', price: Money.of(3_100) }));
    if (!repriced.ok) throw new Error(repriced.error);
    expect(repriced.value.product).toMatchObject({
      id: PRODUCT_ID,
      name: 'Leche entera',
      pricing: { kind: 'unit', price: { centavos: 3_100 } },
    });
  });

  it('renames a product saved again with another name, keeping its id and tax data', async () => {
    const created = await save.execute(input());
    if (!created.ok) throw new Error(created.error);
    const tax = createTaxProfile({ productKey: '50202306', unitKey: 'H87', iva: 'rate-16' });
    if (!tax.ok) throw new Error(tax.error);
    const savedTax = await repos.catalog.save(
      confirmProductTax(created.value.product, tax.value, OWNER, NOW),
    );
    if (!savedTax.ok) throw new Error(savedTax.error);

    const renamed = await save.execute(input({ name: 'Leche entera light 1 L', price: Money.of(2_850) }));
    if (!renamed.ok) throw new Error(renamed.error);

    expect(renamed.value.created).toBe(false);
    expect(renamed.value.product).toMatchObject({
      id: PRODUCT_ID,
      name: 'Leche entera light 1 L',
      pricing: { kind: 'unit', price: { centavos: 2_850 } },
    });
    expect(renamed.value.product.tax).toEqual(tax.value);
    expect(await repos.catalog.listByStore(STORE)).toHaveLength(1);
  });

  it('removes a product from scanning and listing, but keeps it resolvable by id', async () => {
    const created = await save.execute(input());
    if (!created.ok) throw new Error(created.error);

    const removed = await remove.execute(findInput());
    if (!removed.ok) throw new Error(removed.error);
    expect(removed.value.removedAt).toEqual(NOW);

    expect(await repos.catalog.findByBarcode(STORE, barcodeOf(BARCODE))).toBeNull();
    expect(await repos.catalog.listByStore(STORE)).toEqual([]);
    // History (past carts, receipts, metrics) still resolves the product by id.
    const stored = await repos.catalog.findById(PRODUCT_ID);
    expect(stored?.removedAt).toEqual(NOW);

    // Removing it again is the documented `product-not-found`, not a second save.
    expect(await remove.execute(findInput())).toEqual({ ok: false, error: 'product-not-found' });
  });

  it('reactivates a removed product with the new data when its barcode is loaded again', async () => {
    const created = await save.execute(input());
    if (!created.ok) throw new Error(created.error);
    const tax = createTaxProfile({ productKey: '50202306', unitKey: 'H87', iva: 'rate-16' });
    if (!tax.ok) throw new Error(tax.error);
    const savedTax = await repos.catalog.save(
      confirmProductTax(created.value.product, tax.value, OWNER, NOW),
    );
    if (!savedTax.ok) throw new Error(savedTax.error);
    expect((await remove.execute(findInput())).ok).toBe(true);

    const reactivated = await save.execute(input({ name: 'Leche entera light 1 L', price: Money.of(2_990) }));
    if (!reactivated.ok) throw new Error(reactivated.error);
    expect(reactivated.value.created).toBe(false);
    expect(reactivated.value.product).toMatchObject({
      id: PRODUCT_ID,
      name: 'Leche entera light 1 L',
      pricing: { kind: 'unit', price: { centavos: 2_990 } },
    });
    // Reactivation rebuilds the product, dropping `removedAt` but keeping the CFDI trail.
    expect(reactivated.value.product.removedAt).toBeUndefined();
    expect(reactivated.value.product.tax).toEqual(tax.value);
    expect(await repos.catalog.listByStore(STORE)).toHaveLength(1);
  });

  it('answers product-not-found for a valid barcode nobody loaded yet', async () => {
    expect(await remove.execute(findInput())).toEqual({ ok: false, error: 'product-not-found' });
  });

  it('rejects an invalid barcode with invalid-barcode', async () => {
    for (const barcode of ['123', '4006381333932', 'no-es-un-codigo']) {
      expect(await save.execute(input({ barcode }))).toEqual({ ok: false, error: 'invalid-barcode' });
      expect(await find.execute(findInput({ barcode }))).toEqual({ ok: false, error: 'invalid-barcode' });
      expect(await remove.execute(findInput({ barcode }))).toEqual({
        ok: false,
        error: 'invalid-barcode',
      });
    }
    expect(await repos.catalog.listByStore(STORE)).toHaveLength(0);
  });

  it('rejects an empty name and a zero price through the domain rules', async () => {
    expect(await save.execute(input({ name: '   ' }))).toEqual({ ok: false, error: 'empty-name' });
    expect(await save.execute(input({ price: Money.of(0) }))).toEqual({ ok: false, error: 'zero-price' });
    expect(await repos.catalog.listByStore(STORE)).toHaveLength(0);
  });

  it('hides another merchant store exactly like an unknown one', async () => {
    await repos.stores.save(aStore(OTHER_STORE, OTHER_MERCHANT));

    expect(await save.execute(input({ storeId: OTHER_STORE }))).toEqual({
      ok: false,
      error: 'store-not-found',
    });
    expect(await find.execute(findInput({ storeId: OTHER_STORE }))).toEqual({
      ok: false,
      error: 'store-not-found',
    });
    expect(await remove.execute(findInput({ storeId: OTHER_STORE }))).toEqual({
      ok: false,
      error: 'store-not-found',
    });
    expect(await repos.catalog.listByStore(OTHER_STORE)).toHaveLength(0);
  });

  it('finds a product by barcode only in its own store', async () => {
    await save.execute(input());

    const found = await find.execute(findInput());
    if (!found.ok) throw new Error(found.error);
    expect(found.value?.id).toBe(PRODUCT_ID);

    // Another store of the same merchant answers null, never the first store's product.
    await repos.stores.save(aStore(OTHER_STORE, OWNER, 'Otra tienda'));
    const other = await find.execute(findInput({ storeId: OTHER_STORE }));
    if (!other.ok) throw new Error(other.error);
    expect(other.value).toBeNull();

    // A valid barcode nobody loaded yet is not an error on read: it is the create flow.
    const unknown = await find.execute(findInput({ barcode: BARCODES.ean8 }));
    if (!unknown.ok) throw new Error(unknown.error);
    expect(unknown.value).toBeNull();
  });

  it('does not create a weighted product and ignores a weighted product holding the code', async () => {
    // Weighted products have no barcode, so this is the documented "cannot happen" path: it must
    // not crash the save and must not produce a second product for the same code.
    const weighted = createProduct({
      id: productId('p-jitomate'),
      storeId: STORE,
      name: 'Jitomate saladet',
      barcode: null,
      pricing: { kind: 'weighted', pricePerKg: Money.of(3_290), itemCode: '00042' },
    });
    if (!weighted.ok) throw new Error(weighted.error);
    await repos.catalog.save(weighted.value);

    const result = await save.execute(input());
    if (!result.ok) throw new Error(result.error);
    expect(result.value.created).toBe(true);
    expect(result.value.product.barcode?.value).toBe(BARCODE);
  });
});
