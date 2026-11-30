import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MemoryLogger } from '../../src/adapters/logging/json-logger.js';
import { composeApp } from '../../src/main/composition-root.js';
import { loadConfig } from '../../src/main/config.js';

const fixedClock = { now: () => new Date('2026-12-01T12:00:00.000Z') };

describe('GET /health', () => {
  let server: Server;
  let baseUrl: string;

  beforeAll(async () => {
    const { app } = composeApp(loadConfig({}), { clock: fixedClock, logger: new MemoryLogger() });
    server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, () => resolve(s));
    });
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  });

  it('reports the service as healthy using the injected clock', async () => {
    const res = await fetch(`${baseUrl}/health`);

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      status: 'ok',
      service: 'al-tiro-api',
      adapters: 'fake',
      time: '2026-12-01T12:00:00.000Z',
    });
  });

  it('does not advertise the framework and answers unknown routes with the error contract', async () => {
    const res = await fetch(`${baseUrl}/nope`);
    expect(res.headers.get('x-powered-by')).toBeNull();
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: { code: 'not-found', message: 'No such endpoint' } });
  });
});
