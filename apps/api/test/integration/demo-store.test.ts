import type { AddressInfo } from 'node:net';
import { CartDto, SessionDto } from '@al-tiro/contracts';
import { Store, storeId } from '@al-tiro/domain';
import { describe, expect, it } from 'vitest';
import { MemoryLogger } from '../../src/adapters/logging/json-logger.js';
import { inMemoryRepositories } from '../../src/adapters/persistence/in-memory/in-memory-repositories.js';
import { composeApp } from '../../src/main/composition-root.js';
import { loadConfig } from '../../src/main/config.js';
import catalog from '../../src/main/seed/demo-catalog.json' with { type: 'json' };

const PRODUCTION_ENV = {
  ADAPTERS: 'production',
  APP_ENV: 'debug',
  RECEIPT_HMAC_SECRET: 'x'.repeat(40),
  PEY_API_KEY: 'key',
  PEY_WEBHOOK_SECRET: 'whsec_test',
  // Production boots only with the encrypted merchant-secret store (#177).
  SECRETS_MASTER_KEY: Buffer.alloc(32, 3).toString('base64'),
};

describe('demo store (fake mode)', () => {
  it('starts with the test catalog loaded, so the flow can be tried without setup', async () => {
    const logger = new MemoryLogger();
    const { app, ready } = composeApp(loadConfig({}), { logger });
    await ready;
    expect(logger.entries).toContainEqual(
      expect.objectContaining({ message: 'demo catalog loaded (test data)' }),
    );

    const server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const session = SessionDto.parse(
        await (
          await fetch(`${base}/v1/sessions`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ storeCode: 'demo' }),
          })
        ).json(),
      );
      const product = catalog.products.find((p) => 'barcode' in p);
      if (!product || !('barcode' in product)) throw new Error('no barcoded product');

      const res = await fetch(`${base}/v1/sessions/${session.sessionId}/cart/items`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ barcode: product.barcode }),
      });
      expect(res.status).toBe(200);
      expect(CartDto.parse(await res.json()).lines[0]?.name).toBe(product.name);
    } finally {
      server.close();
    }
  });
});

describe('demo store seeding', () => {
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
    const { repositories, ready } = composeApp(loadConfig(PRODUCTION_ENV), {
      logger: new MemoryLogger(),
      repositories: inMemoryRepositories(),
    });
    await ready;

    // The fixture modes the boot decided: the public list that used to prove it moved to
    // `store-directory.test.ts` when `GET /v1/demo/stores` was removed (#341).
    expect((await repositories.stores.findById(storeId('store-demo')))?.paymentMode).toBe('demo');
    expect((await repositories.stores.findById(storeId('store-katia')))?.paymentMode).toBe('live');
  });
});
