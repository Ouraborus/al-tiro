import { type Cart, EntryCode, ShoppingSession, Store, noDiscounts, sessionId } from '@al-tiro/domain';
import { BARCODES, DEMO_STORE, FixedClock, aUnitProduct, anOpenCart } from '@al-tiro/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { inMemoryRepositories } from '../../../src/adapters/persistence/in-memory/in-memory-repositories.js';
import { RepositoryStoreDirectory } from '../../../src/adapters/stores/repository-store-directory.js';
import type { CartRepository, Repositories } from '../../../src/application/ports/repositories/index.js';
import { ShopperCart } from '../../../src/application/use-cases/shopping/shopper-cart.js';

const SESSION = sessionId('session-1');

const unwrapCode = (raw: string) => {
  const parsed = EntryCode.parse(raw);
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.value;
};

/**
 * Releases both callers only after both have read the same cart snapshot. Later reads (the
 * retry after a `stale` save, #175) resolve immediately.
 */
const aCartReadBarrier = () => {
  let arrived = 0;
  let released = false;
  let release!: () => void;
  const bothArrived = new Promise<void>((resolve) => (release = resolve));
  return async (): Promise<void> => {
    if (released) return;
    arrived += 1;
    if (arrived === 2) {
      released = true;
      release();
    }
    await bothArrived;
  };
};

describe('ShopperCart concurrent edits (#174)', () => {
  let repos: Repositories;
  let clock: FixedClock;

  beforeEach(async () => {
    repos = inMemoryRepositories();
    clock = new FixedClock('2026-12-01T12:00:00.000Z');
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
    await repos.sessions.save(ShoppingSession.start({ id: SESSION, storeId: DEMO_STORE, now: clock.now() }));
    await repos.carts.save(anOpenCart());
    await repos.catalog.save(aUnitProduct());
    await repos.catalog.save(aUnitProduct({ id: 'p-pan', name: 'Pan de caja', barcode: BARCODES.ean8 }));
  });

  /**
   * Both edits read the same cart version; the second save is `stale`, and the use case reloads
   * and retries once (#175), so neither scan is lost.
   */
  it('keeps both scans when two cart edits race (versioned saves, #175)', async () => {
    const readBarrier = aCartReadBarrier();
    const racingCarts: CartRepository = {
      findById: (id) => repos.carts.findById(id),
      findBySessionId: async (id) => {
        const cart = await repos.carts.findBySessionId(id);
        await readBarrier();
        return cart;
      },
      // Forward the version the use case loaded, like the real adapters require.
      save: (cart: Cart, expectedVersion?: number) => repos.carts.save(cart, expectedVersion),
      deleteExpiredBefore: (store, cutoff, limit) => repos.carts.deleteExpiredBefore(store, cutoff, limit),
    };
    const cart = new ShopperCart({
      repos: { ...repos, carts: racingCarts },
      stores: new RepositoryStoreDirectory(repos.stores),
      clock,
      discounts: noDiscounts,
    });

    const [milk, bread] = await Promise.all([
      cart.scan(SESSION, BARCODES.ean13),
      cart.scan(SESSION, BARCODES.ean8),
    ]);

    expect(milk.ok && bread.ok).toBe(true);
    const stored = await repos.carts.findBySessionId(SESSION);
    expect(stored?.lines.map((line) => line.productId).sort()).toEqual(['p-leche', 'p-pan']);
  });
});
