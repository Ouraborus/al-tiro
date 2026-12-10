import { Store, merchantId, storeId } from '@al-tiro/domain';
import { describe, expect, it } from 'vitest';
import { MemoryLogger } from '../../src/adapters/logging/json-logger.js';
import { inMemoryRepositories } from '../../src/adapters/persistence/in-memory/in-memory-repositories.js';
import { composeApp } from '../../src/main/composition-root.js';
import { loadConfig } from '../../src/main/config.js';

// The buyer-facing list is `GET /v1/stores/directory` (#341, store-directory.test.ts); these
// tests cover only what boot seeds and how it treats a legacy `store-katia` row (#340).
describe('seeded demo store', () => {
  it('brings a durable database from before the split up to date', async () => {
    const repos = inMemoryRepositories();
    // A database written when the fictional store was the one charging real money.
    await repos.stores.save(
      Store.restore({
        id: storeId('store-demo'),
        name: 'Súper Al Tiro Demo',
        branch: null,
        entryCode: 'demo',
        paymentMode: 'live',
        createdAt: new Date(0),
      }),
    );

    const { ready } = composeApp(loadConfig({}), {
      logger: new MemoryLogger(),
      repositories: repos,
    });
    await ready;

    expect((await repos.stores.findById(storeId('store-demo')))?.paymentMode).toBe('demo');
    // #340: the seeded fixture set is the demo store only.
    expect((await repos.stores.list()).map((store) => store.id)).toEqual(['store-demo']);
  });

  it('leaves an owned store-katia row untouched and warns, so #332 adopters keep working', async () => {
    const repos = inMemoryRepositories();
    // A disk where the OPERATOR_SELLERS provisioning (#332) already adopted the legacy row.
    await repos.stores.save(
      Store.restore({
        id: storeId('store-katia'),
        name: 'Tienda de Katia',
        branch: null,
        entryCode: 'katia',
        paymentMode: 'demo',
        createdAt: new Date(0),
        merchantId: merchantId('merchant-katia'),
      }),
    );
    const logger = new MemoryLogger();

    // `*` keeps the live-payments policy from touching the owned row: this is about the fixture.
    const { ready } = composeApp(loadConfig({ LIVE_PAYMENT_STORES: '*' }), { logger, repositories: repos });
    await ready;

    const store = await repos.stores.findById(storeId('store-katia'));
    expect(store?.entryCode).toBe('katia');
    expect(store?.merchantId).toBe('merchant-katia');
    expect(
      logger.entries.some((entry) => entry.level === 'warn' && entry.message.includes('store-katia')),
    ).toBe(true);
  });
});
