import { afterEach, describe, expect, it } from 'vitest';
import { client, errorCode, startTestServer, type TestServer } from './support.js';

/** Anonymous session start is the only row-writing endpoint without authentication (#182). */
describe('shopper session start rate limit (#182)', () => {
  let server: TestServer | null = null;

  afterEach(async () => {
    if (!server) return;
    await server.stop();
    server.close();
    server = null;
  });

  const enterDemo = async (api: ReturnType<typeof client>) => api.post('/v1/sessions', { storeCode: 'demo' });

  it('blocks a burst from one client IP with 429 and a Retry-After, then recovers', async () => {
    server = await startTestServer({
      AUTH_THROTTLE_SHOPPER_SESSION_BURST_MAX: '2',
      AUTH_THROTTLE_SHOPPER_SESSION_HOURLY_MAX: '100',
    });
    const api = client(server.baseUrl);

    expect((await enterDemo(api)).status).toBe(201);
    expect((await enterDemo(api)).status).toBe(201);

    const blocked = await enterDemo(api);
    expect(blocked.status).toBe(429);
    expect(errorCode(blocked.body)).toBe('rate-limited');
    expect(blocked.headers.get('retry-after')).toBe('60');

    // The fixed window is 60 s; the injected clock advances it so the test needs no sleep.
    server.clock.advance(60_000);
    expect((await enterDemo(api)).status).toBe(201);
  });

  it('does not spend the budget on a rejected store code', async () => {
    server = await startTestServer({
      AUTH_THROTTLE_SHOPPER_SESSION_BURST_MAX: '1',
      AUTH_THROTTLE_SHOPPER_SESSION_HOURLY_MAX: '100',
    });
    const api = client(server.baseUrl);

    expect((await api.post('/v1/sessions', { storeCode: 'no-such-store' })).status).not.toBe(201);
    expect((await enterDemo(api)).status).toBe(201);
  });

  it('enforces the sustained hourly window on its own', async () => {
    server = await startTestServer({
      AUTH_THROTTLE_SHOPPER_SESSION_BURST_MAX: '100',
      AUTH_THROTTLE_SHOPPER_SESSION_HOURLY_MAX: '1',
    });
    const api = client(server.baseUrl);

    expect((await enterDemo(api)).status).toBe(201);
    const blocked = await enterDemo(api);
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get('retry-after')).toBe('3600');
  });
});
