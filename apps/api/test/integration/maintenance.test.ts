import { merchantId, MerchantSession } from '@al-tiro/domain';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { InMemoryAuthAttemptStore } from '../../src/adapters/persistence/in-memory/in-memory-auth-attempt-store.js';
import { authorization, client, signUpMerchant, startTestServer, type TestServer } from './support.js';

const HOUR = 60 * 60 * 1_000;

/**
 * The composed app exposes one `maintenance` entry point (#113-#115). `server.ts` runs it at boot
 * and hourly; here a FixedClock drives it, so the test never waits on wall-clock time.
 */
describe('scheduled maintenance (composed app)', () => {
  let server: TestServer;
  let http: ReturnType<typeof client>;

  beforeAll(async () => {
    server = await startTestServer();
    http = client(server.baseUrl);
  });

  afterAll(async () => {
    await server.stop();
  });

  it('keeps a valid merchant session across a run, then purges it once expired', async () => {
    const merchant = await signUpMerchant(http, { email: 'mantenimiento@example.com' });
    const auth = authorization(merchant.token);

    // 11 h after sign-up the 12 h session is still valid: the maintenance run must not touch it.
    server.clock.advance(11 * HOUR);
    expect((await server.maintenance.execute()).merchantSessionsDeleted).toBe(0);
    expect((await http.get('/v1/merchant/me', auth)).status).toBe(200);

    // Two hours later it expired: the next run deletes the row and the token stops working.
    server.clock.advance(2 * HOUR);
    expect((await server.maintenance.execute()).merchantSessionsDeleted).toBeGreaterThanOrEqual(1);
    expect((await http.get('/v1/merchant/me', auth)).status).toBe(401);
  });

  it('deletes expired auth-throttle windows and keeps live ones', async () => {
    const attempts = server.repositories.authAttempts;
    const now = server.clock.now();
    // One window ended an hour ago; one was opened now and is still live.
    await attempts.registerFailure(
      'throttle-expired',
      { limit: 5, windowMs: HOUR },
      new Date(now.getTime() - 2 * HOUR),
    );
    await attempts.registerFailure('throttle-live', { limit: 5, windowMs: HOUR }, now);

    const counts = await server.maintenance.execute();

    expect(counts.throttleRowsDeleted).toBeGreaterThanOrEqual(1);
    expect((attempts as InMemoryAuthAttemptStore).snapshot().map((row) => row.key)).toEqual([
      'throttle-live',
    ]);
  });

  it('is idempotent: a second run deletes nothing', async () => {
    expect(await server.maintenance.execute()).toMatchObject({
      retiredSecretsDeleted: 0,
      orphanSecretsDeleted: 0,
      merchantSessionsDeleted: 0,
      throttleRowsDeleted: 0,
      shoppingSessionsDeleted: 0,
      shoppingCartsDeleted: 0,
      unpaidCheckoutsDeleted: 0,
      receiptsDeleted: 0,
      longSuspendedStores: 0,
      globalInvoicesStamped: 0,
      globalInvoicesAtRisk: 0,
      storesDemoted: 0,
      credentialsPurged: 0,
    });
  });

  it('deletes a session that expired between runs (no row survives the TTL)', async () => {
    const now = server.clock.now();
    const expired = MerchantSession.restore({
      tokenHash: 'f'.repeat(64),
      merchantId: merchantId('merchant-maintenance'),
      createdAt: new Date(now.getTime() - 13 * HOUR),
      expiresAt: new Date(now.getTime() - HOUR),
    });
    await server.repositories.merchantSessions.save(expired);
    expect(await server.repositories.merchantSessions.findByTokenHash('f'.repeat(64))).not.toBeNull();

    expect((await server.maintenance.execute()).merchantSessionsDeleted).toBe(1);
    expect(await server.repositories.merchantSessions.findByTokenHash('f'.repeat(64))).toBeNull();
  });
});
