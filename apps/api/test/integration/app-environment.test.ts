import { describe, expect, it } from 'vitest';
import { startTestServer } from './support.js';

/**
 * `APP_ENV` decides whether a deployment owns demonstration data (ADR-0021). The fake adapters are
 * the debug environment by default; the tests below pin both sides so a production deployment can
 * never seed the demo stores, the demo catalog or the published demo accounts by accident.
 */
describe('deployment environment (ADR-0021)', () => {
  it('seeds the demonstration stores in the debug environment', async () => {
    const server = await startTestServer({ APP_ENV: 'debug' });
    try {
      const stores = await server.repositories.stores.list();
      expect(stores.map((store) => store.id)).toEqual(expect.arrayContaining(['store-demo', 'store-katia']));
      // No demonstration sales requested: the demo accounts are only created with the sales seed.
      expect(await server.repositories.merchants.list()).toEqual([]);
    } finally {
      await server.stop();
    }
  });

  it('seeds the four demo accounts with the demonstration sales in the debug environment', async () => {
    const server = await startTestServer({ APP_ENV: 'debug', SEED_DEMO_SALES: 'true' });
    try {
      const merchants = await server.repositories.merchants.list();
      expect(merchants.map((merchant) => merchant.role).sort()).toEqual([
        'admin',
        'buyer',
        'reviewer',
        'seller',
      ]);
      const reviewer = merchants.find((merchant) => merchant.role === 'reviewer');
      // #336: the reviewer is staff of the demo seller and its store is an assignment.
      expect(reviewer?.employerId).toBe('merchant-demo');
      expect(reviewer?.storeId).toBeNull();
      if (!reviewer) throw new Error('fixture: the demo reviewer was not seeded');
      expect(await server.repositories.reviewerAssignments.storesOf(reviewer.id)).toEqual(['store-demo']);
    } finally {
      await server.stop();
    }
  });

  it('starts empty in a production deployment: no demo stores, catalog or accounts', async () => {
    const server = await startTestServer({ APP_ENV: 'production' });
    try {
      expect(await server.repositories.stores.list()).toEqual([]);
      expect(await server.repositories.merchants.list()).toEqual([]);
    } finally {
      await server.stop();
    }
  });
});
