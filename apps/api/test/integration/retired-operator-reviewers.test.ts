import { describe, expect, it, afterEach } from 'vitest';
import { client, startTestServer, type TestServer } from './support.js';

const RETIRED_MESSAGE = 'OPERATOR_REVIEWERS is no longer read; sellers manage reviewers at /alta';

describe('retired OPERATOR_REVIEWERS configuration (#336)', () => {
  let server: TestServer;

  afterEach(async () => {
    await server.stop();
    server.close();
  });

  it('logs one warning and boots when the retired variable is still set', async () => {
    server = await startTestServer({
      OPERATOR_REVIEWERS: 'store-demo=caja.revisores@example.com',
      OPERATOR_REVIEWER_PASSWORD: 'contrasena-de-la-caja',
    });

    const warnings = server.logger.entries.filter(
      (entry) => entry.level === 'warn' && entry.message === RETIRED_MESSAGE,
    );
    expect(warnings).toHaveLength(1);

    // The API is up and the retired configuration created no account.
    const response = await client(server.baseUrl).get('/v1/stores/directory');
    expect(response.status).toBe(200);
    expect(await server.repositories.merchants.findByEmail('caja.revisores@example.com')).toBeNull();
  });

  it('boots silently when neither retired variable is set', async () => {
    server = await startTestServer();
    expect(server.logger.entries.filter((entry) => entry.message === RETIRED_MESSAGE)).toEqual([]);
  });
});
