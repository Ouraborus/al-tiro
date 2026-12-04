import { ErrorDto } from '@al-tiro/contracts';
import { MerchantSession, merchantId } from '@al-tiro/domain';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { present, together } from '../support/concurrency.js';
import { authorization, client, startTestServer, type TestServer } from './support.js';

const errorCode = (body: unknown) => ErrorDto.parse(body).error.code;
const ACCOUNT = { name: 'Abarrotes Carrera', password: 'contrasena-segura' };

/**
 * Races that cross the HTTP boundary and the composition root (#186). The persistence-level
 * races live in `contracts/concurrency.contract.ts`; the money-path settlement races are covered
 * with the shared helper in the suites that own them (#174, #183).
 */
describe('concurrent requests through the composition root (#186)', () => {
  let server: TestServer;
  let http: ReturnType<typeof client>;

  beforeEach(async () => {
    server = await startTestServer();
    http = client(server.baseUrl);
  });

  afterEach(async () => {
    await server.stop();
    server.close();
  });

  it('creates exactly one of two simultaneous accounts with the same email', async () => {
    const email = 'carrera@example.com';
    const responses = await together(
      () => http.post('/v1/merchant/accounts', { ...ACCOUNT, email }),
      () => http.post('/v1/merchant/accounts', { ...ACCOUNT, email }),
    );

    expect(responses.map((response) => response.status).sort()).toEqual([200, 409]);
    const rejected = present(
      responses.find((response) => response.status === 409),
      'rejected sign-up',
    );
    expect(errorCode(rejected.body)).toBe('email-taken');

    // One account exists and the shared credentials still sign in.
    expect((await http.post('/v1/merchant/sessions', { email, password: ACCOUNT.password })).status).toBe(
      200,
    );
  });

  it('runs maintenance while a live session is written: only the expired row goes', async () => {
    const now = server.clock.now();
    const expired = MerchantSession.restore({
      tokenHash: 'c'.repeat(64),
      merchantId: merchantId('merchant-expired'),
      createdAt: new Date(now.getTime() - 24 * 3_600_000),
      expiresAt: new Date(now.getTime() - 1_000),
    });
    await server.repositories.merchantSessions.save(expired);

    const [signUp, report] = await together(
      () => http.post('/v1/merchant/accounts', { ...ACCOUNT, email: 'viva@example.com' }),
      () => server.maintenance.execute(),
    );

    expect(signUp.status).toBe(200);
    expect(report.merchantSessionsDeleted).toBeGreaterThanOrEqual(1);
    // The maintenance run skipped the live row the sign-up was writing.
    expect(await server.repositories.merchantSessions.findByTokenHash('c'.repeat(64))).toBeNull();
    const token = present((signUp.body as { token?: string }).token, 'merchant session token');
    expect((await http.get('/v1/merchant/me', authorization(token))).status).toBe(200);
  });

  it('deletes each expired session once when two maintenance runs overlap', async () => {
    const now = server.clock.now();
    for (const digest of ['d', 'e']) {
      await server.repositories.merchantSessions.save(
        MerchantSession.restore({
          tokenHash: digest.repeat(64),
          merchantId: merchantId('merchant-overlap'),
          createdAt: new Date(now.getTime() - 24 * 3_600_000),
          expiresAt: new Date(now.getTime() - 1_000),
        }),
      );
    }

    const [first, second] = await together(
      () => server.maintenance.execute(),
      () => server.maintenance.execute(),
    );

    expect(first.merchantSessionsDeleted + second.merchantSessionsDeleted).toBe(2);
    expect(await server.repositories.merchantSessions.findByTokenHash('d'.repeat(64))).toBeNull();
    expect(await server.repositories.merchantSessions.findByTokenHash('e'.repeat(64))).toBeNull();
  });
});
