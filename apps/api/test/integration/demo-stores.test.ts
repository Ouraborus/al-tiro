import { DemoStoresResponse } from '@al-tiro/contracts';
import { Store, storeId } from '@al-tiro/domain';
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
  STAFF_TOKENS: 'store-demo:demo-staff-token',
  PEY_API_KEY: 'key',
  PEY_WEBHOOK_SECRET: 'whsec_test',
  // Production boots only with the encrypted merchant-secret store (#177).
  SECRETS_MASTER_KEY: Buffer.alloc(32, 3).toString('base64'),
};

describe('demo store directory', () => {
  it('lists the simulated demo store and the real store in fake mode', async () => {
    const server = await startTestServer();
    try {
      const { status, body } = await client(server.baseUrl).get('/v1/demo/stores');
      expect(status).toBe(200);
      expect(DemoStoresResponse.parse(body)).toEqual({
        stores: [
          { name: 'Súper Al Tiro Demo', entryCode: 'demo', paymentMode: 'demo' },
          { name: 'Tienda de Katia', entryCode: 'katia', paymentMode: 'demo' },
        ],
      });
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
    expect((await repos.stores.findById(storeId('store-katia')))?.paymentMode).toBe('demo');
  });

  it('makes the real store live in production and keeps the demo store simulated', async () => {
    const { app, ready } = composeApp(loadConfig(PRODUCTION_ENV), {
      logger: new MemoryLogger(),
      repositories: inMemoryRepositories(),
    });
    await ready;

    const { baseUrl, stop } = await listen(app);
    const http = client(baseUrl);
    try {
      const listed = DemoStoresResponse.parse((await http.get('/v1/demo/stores')).body);
      expect(listed.stores).toEqual([
        { name: 'Súper Al Tiro Demo', entryCode: 'demo', paymentMode: 'demo' },
        { name: 'Tienda de Katia', entryCode: 'katia', paymentMode: 'live' },
      ]);

      // A merchant's own store is never part of the demo directory.
      const merchant = await signUpMerchant(http);
      expect(
        (await http.post('/v1/stores', { name: 'Abarrotes La Esquina' }, authorization(merchant.token)))
          .status,
      ).toBe(200);
      const after = DemoStoresResponse.parse((await http.get('/v1/demo/stores')).body);
      expect(after.stores.map((s) => s.entryCode)).toEqual(['demo', 'katia']);
    } finally {
      await stop();
    }
  });
});
