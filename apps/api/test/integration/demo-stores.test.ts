import { DemoStoresResponse } from '@al-tiro/contracts';
import { Store, merchantId, storeId } from '@al-tiro/domain';
import { describe, expect, it } from 'vitest';
import { MemoryLogger } from '../../src/adapters/logging/json-logger.js';
import { inMemoryRepositories } from '../../src/adapters/persistence/in-memory/in-memory-repositories.js';
import { composeApp } from '../../src/main/composition-root.js';
import { loadConfig } from '../../src/main/config.js';
import { authorization, client, listen, signUpMerchant, startTestServer } from './support.js';

const PRODUCTION_ENV = {
  ADAPTERS: 'production',
  APP_ENV: 'debug',
  RECEIPT_HMAC_SECRET: 'x'.repeat(40),
  PEY_API_KEY: 'key',
  PEY_WEBHOOK_SECRET: 'whsec_test',
  // Production boots only with the encrypted merchant-secret store (#177).
  SECRETS_MASTER_KEY: Buffer.alloc(32, 3).toString('base64'),
};

const DEMO = { name: 'Súper Al Tiro Demo', entryCode: 'demo', paymentMode: 'demo' } as const;

describe('demo store directory', () => {
  it('lists only the simulated demo store in fake mode (#340)', async () => {
    const server = await startTestServer();
    try {
      const { status, body } = await client(server.baseUrl).get('/v1/demo/stores');
      expect(status).toBe(200);
      expect(DemoStoresResponse.parse(body)).toEqual({ stores: [DEMO] });
    } finally {
      await server.stop();
    }
  });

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

  it('lists only the demo store in the production composition too, and never a merchant store', async () => {
    const { app, ready } = composeApp(loadConfig(PRODUCTION_ENV), {
      logger: new MemoryLogger(),
      repositories: inMemoryRepositories(),
    });
    await ready;

    const { baseUrl, stop } = await listen(app);
    const http = client(baseUrl);
    try {
      const listed = DemoStoresResponse.parse((await http.get('/v1/demo/stores')).body);
      expect(listed.stores).toEqual([DEMO]);

      // A merchant's own store is never part of the demo directory.
      const merchant = await signUpMerchant(http);
      expect(
        (await http.post('/v1/stores', { name: 'Abarrotes La Esquina' }, authorization(merchant.token)))
          .status,
      ).toBe(200);
      const after = DemoStoresResponse.parse((await http.get('/v1/demo/stores')).body);
      expect(after.stores.map((store) => store.entryCode)).toEqual(['demo']);
    } finally {
      await stop();
    }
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
