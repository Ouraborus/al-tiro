import type { AddressInfo } from 'node:net';
import { CartDto, SessionDto } from '@al-tiro/contracts';
import { describe, expect, it } from 'vitest';
import { MemoryLogger } from '../../src/adapters/logging/json-logger.js';
import { composeApp } from '../../src/main/composition-root.js';
import { loadConfig } from '../../src/main/config.js';
import catalog from '../../src/main/seed/demo-catalog.json' with { type: 'json' };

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

// Boot seeding (the demo fixture only, and the legacy `store-katia` row) is covered by
// `demo-stores.test.ts` (#340); the public list is `store-directory.test.ts` (#341).
