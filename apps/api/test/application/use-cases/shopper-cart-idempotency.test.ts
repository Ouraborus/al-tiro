import { EntryCode, ShoppingSession, Store, noDiscounts, sessionId, type Cart } from '@al-tiro/domain';
import { BARCODES, DEMO_STORE, FixedClock, aUnitProduct, anOpenCart } from '@al-tiro/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { inMemoryRepositories } from '../../../src/adapters/persistence/in-memory/in-memory-repositories.js';
import { RepositoryStoreDirectory } from '../../../src/adapters/stores/repository-store-directory.js';
import type { Repositories } from '../../../src/application/ports/repositories/index.js';
import { ShopperCart } from '../../../src/application/use-cases/shopping/shopper-cart.js';

const SESSION = sessionId('session-1');
const NOW = new Date('2026-12-01T12:00:00.000Z');
const SCAN_MILK = '2f4b54c8-7d0a-4f0e-9a1b-1c2d3e4f5a6b';
const SCAN_MILK_AGAIN = '9e8d7c6b-5a49-4382-9170-6f5e4d3c2b1a';
const SCAN_BREAD = '7a6b5c4d-3e2f-4a1b-8c9d-0e1f2a3b4c5d';

const unwrapCode = (raw: string) => {
  const parsed = EntryCode.parse(raw);
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.value;
};

describe('ShopperCart scan retries (#183)', () => {
  let repos: Repositories;
  let cart: ShopperCart;

  const scan = (barcode: string, scanId?: string) => cart.scan(SESSION, barcode, scanId);

  beforeEach(async () => {
    repos = inMemoryRepositories();
    const clock = new FixedClock(NOW.toISOString());
    const store = Store.register({
      id: DEMO_STORE,
      name: 'Súper Al Tiro Demo',
      branch: null,
      entryCode: unwrapCode('demo'),
      paymentMode: 'demo',
      now: new Date(0),
    });
    if (!store.ok) throw new Error(store.error);
    await repos.stores.save(store.value);
    await repos.sessions.save(ShoppingSession.start({ id: SESSION, storeId: DEMO_STORE, now: NOW }));
    await repos.carts.save(anOpenCart());
    await repos.catalog.save(aUnitProduct());
    await repos.catalog.save(aUnitProduct({ id: 'p-pan', name: 'Pan de caja', barcode: BARCODES.ean8 }));
    cart = new ShopperCart({
      repos,
      stores: new RepositoryStoreDirectory(repos.stores),
      clock,
      discounts: noDiscounts,
    });
  });

  const storedCart = async (): Promise<Cart> => {
    const stored = await repos.carts.findBySessionId(SESSION);
    if (!stored) throw new Error('setup: cart not stored');
    return stored;
  };

  it('returns the already-applied cart when the same scan is retried', async () => {
    const first = await scan(BARCODES.ean13, SCAN_MILK);
    if (!first.ok) throw new Error(first.error);
    expect(first.value.cart.itemCount).toBe(1);

    // The response was lost: the client retries the same scanId.
    const retry = await scan(BARCODES.ean13, SCAN_MILK);
    if (!retry.ok) throw new Error(retry.error);
    expect(retry.value.cart.itemCount).toBe(1);
    expect((await storedCart()).itemCount).toBe(1);
  });

  it('adds two units for two different scans of the same barcode', async () => {
    const first = await scan(BARCODES.ean13, SCAN_MILK);
    const second = await scan(BARCODES.ean13, SCAN_MILK_AGAIN);
    if (!first.ok || !second.ok) throw new Error('setup');
    expect(second.value.cart.itemCount).toBe(2);
    expect((await storedCart()).itemCount).toBe(2);
  });

  it('still returns the already-applied result after the cart changed', async () => {
    await scan(BARCODES.ean13, SCAN_MILK);
    await scan(BARCODES.ean8, SCAN_BREAD);

    const retry = await scan(BARCODES.ean13, SCAN_MILK);
    if (!retry.ok) throw new Error(retry.error);
    // The retry must not add a third unit; it answers with the current cart.
    expect(retry.value.cart.itemCount).toBe(2);
    expect((await storedCart()).itemCount).toBe(2);
  });

  it('keeps accepting scans without an id during rollout', async () => {
    const first = await scan(BARCODES.ean13);
    const second = await scan(BARCODES.ean13);
    if (!first.ok || !second.ok) throw new Error('setup');
    expect(second.value.cart.itemCount).toBe(2);
  });

  it('does not remember a rejected scan, so it is evaluated again on retry', async () => {
    const rejected = await scan(BARCODES.upcA, SCAN_MILK);
    expect(rejected).toEqual({ ok: false, error: 'product-not-found' });

    // The same id is not sticky: once the product exists, the retry applies it.
    await repos.catalog.save(aUnitProduct({ barcode: BARCODES.upcA }));
    const retry = await scan(BARCODES.upcA, SCAN_MILK);
    if (!retry.ok) throw new Error(retry.error);
    expect(retry.value.cart.itemCount).toBe(1);
  });
});
