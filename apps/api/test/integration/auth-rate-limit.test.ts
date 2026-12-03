import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { InMemoryAuthAttemptStore } from '../../src/adapters/persistence/in-memory/in-memory-auth-attempt-store.js';
import { client, errorCode, signUpMerchant, startTestServer, type TestServer } from './support.js';

const EMAIL = 'katia@example.com';
const PASSWORD = 'contrasena-segura';
const WRONG_PASSWORD = 'otra-contrasena';
const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');

/** A fresh full app per test, so each limiter starts from zero. */
const withServer = async (
  run: (http: ReturnType<typeof client>, server: TestServer) => Promise<void>,
): Promise<void> => {
  const server = await startTestServer();
  try {
    await run(client(server.baseUrl), server);
  } finally {
    await server.stop();
  }
};

interface HttpResponse {
  readonly status: number;
  readonly headers: Headers;
  readonly body: unknown;
}

const merchantSignIn = (
  http: ReturnType<typeof client>,
  email: string,
  password: string,
): Promise<HttpResponse> => http.post('/v1/merchant/sessions', { email, password });

describe('authentication rate limiting over HTTP (#110)', () => {
  it(
    'blocks the sixth merchant sign-in for one email with 429, Retry-After and a generic body',
    { timeout: 20_000 },
    () =>
      withServer(async (http) => {
        await signUpMerchant(http, { email: EMAIL, password: PASSWORD });

        for (let attempt = 1; attempt <= 5; attempt += 1) {
          const wrong = await merchantSignIn(http, EMAIL, WRONG_PASSWORD);
          expect([wrong.status, errorCode(wrong.body)]).toEqual([401, 'invalid-credentials']);
        }

        // The right password is refused before the use case runs: the bucket is already blocked.
        const blocked = await merchantSignIn(http, EMAIL, PASSWORD);
        expect([blocked.status, errorCode(blocked.body)]).toEqual([429, 'rate-limited']);
        expect(blocked.headers.get('retry-after')).toBe('900');
        expect(blocked.headers.get('cache-control')).toBeNull();
        // The answer reveals nothing about the account behind the email.
        expect(JSON.stringify(blocked.body)).not.toContain(EMAIL);
      }),
  );

  it('clears the email bucket after a successful sign-in', { timeout: 20_000 }, () =>
    withServer(async (http) => {
      await signUpMerchant(http, { email: EMAIL, password: PASSWORD });
      for (let attempt = 0; attempt < 4; attempt += 1) {
        expect((await merchantSignIn(http, EMAIL, WRONG_PASSWORD)).status).toBe(401);
      }

      expect((await merchantSignIn(http, EMAIL, PASSWORD)).status).toBe(200);
      // Without clearing the identity bucket, the fifth wrong attempt after the success would
      // be the 6th failure of the window and answer 429.
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const wrong = await merchantSignIn(http, EMAIL, WRONG_PASSWORD);
        expect([wrong.status, errorCode(wrong.body)]).toEqual([401, 'invalid-credentials']);
      }
    }),
  );

  it('answers the same blocked body for a known and an unknown email', { timeout: 20_000 }, () =>
    withServer(async (http) => {
      await signUpMerchant(http, { email: EMAIL, password: PASSWORD });
      const exhaust = async (email: string) => {
        for (let attempt = 0; attempt < 5; attempt += 1) {
          expect((await merchantSignIn(http, email, WRONG_PASSWORD)).status).toBe(401);
        }
        return merchantSignIn(http, email, WRONG_PASSWORD);
      };

      const known = await exhaust(EMAIL);
      const unknown = await exhaust('nadie@example.com');
      expect([known.status, unknown.status]).toEqual([429, 429]);
      // The answer is identical except for the per-request id that support needs (#171).
      const withoutRequestId = (body: unknown) => {
        const clone = structuredClone(body) as { error: { requestId?: string } };
        delete clone.error.requestId;
        return clone;
      };
      expect((known.body as { error: { requestId?: string } }).error.requestId).toEqual(expect.any(String));
      expect(withoutRequestId(known.body)).toEqual(withoutRequestId(unknown.body));
      expect(known.headers.get('retry-after')).toBe(unknown.headers.get('retry-after'));
      expect(JSON.stringify(unknown.body)).not.toContain('nadie');
    }),
  );

  it('does not extend the fixed window on every failure', { timeout: 20_000 }, () =>
    withServer(async (http, server) => {
      await signUpMerchant(http, { email: EMAIL, password: PASSWORD });
      for (let attempt = 0; attempt < 4; attempt += 1) {
        expect((await merchantSignIn(http, EMAIL, WRONG_PASSWORD)).status).toBe(401);
      }

      // Fourth failure above opened the window at the start instant; this one is 10 minutes in.
      server.clock.advance(10 * 60_000);
      expect((await merchantSignIn(http, EMAIL, WRONG_PASSWORD)).status).toBe(401);

      const blocked = await merchantSignIn(http, EMAIL, WRONG_PASSWORD);
      expect([blocked.status, errorCode(blocked.body)]).toEqual([429, 'rate-limited']);
      // 5 minutes remain, not 15: the failures did not move the deadline.
      expect(blocked.headers.get('retry-after')).toBe('300');

      server.clock.advance(5 * 60_000);
      expect((await merchantSignIn(http, EMAIL, WRONG_PASSWORD)).status).toBe(401);
    }),
  );

  it('blocks the eleventh staff sign-in for one store code', { timeout: 20_000 }, () =>
    withServer(async (http) => {
      for (let attempt = 0; attempt < 10; attempt += 1) {
        const wrong = await http.post('/v1/staff/sessions', { storeCode: 'demo', pin: '0000' });
        expect([wrong.status, errorCode(wrong.body)]).toEqual([401, 'invalid-credentials']);
      }

      const blocked = await http.post('/v1/staff/sessions', { storeCode: 'demo', pin: '4821' });
      expect([blocked.status, errorCode(blocked.body)]).toEqual([429, 'rate-limited']);
      expect(blocked.headers.get('retry-after')).toBe('900');

      // Another store from the same client IP still signs in (the IP bucket is at 10 of 20).
      const otherStore = await http.post('/v1/staff/sessions', { storeCode: 'katia', pin: '4822' });
      expect(otherStore.status).toBe(200);
    }),
  );

  it('limits merchant sign-ups per IP, counting every accepted request', { timeout: 20_000 }, () =>
    withServer(async (http) => {
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const created = await http.post('/v1/merchant/accounts', {
          name: `Comercio ${attempt}`,
          email: `duena-${attempt}@example.com`,
          password: PASSWORD,
        });
        expect(created.status).toBe(200);
      }

      const blocked = await http.post('/v1/merchant/accounts', {
        name: 'Comercio 6',
        email: 'duena-6@example.com',
        password: PASSWORD,
      });
      expect([blocked.status, errorCode(blocked.body)]).toEqual([429, 'rate-limited']);
      expect(blocked.headers.get('retry-after')).toBe('3600');
    }),
  );

  it('persists only digests of the email and the store code', () =>
    withServer(async (http, server) => {
      await signUpMerchant(http, { email: EMAIL, password: PASSWORD });
      await merchantSignIn(http, EMAIL, WRONG_PASSWORD);
      await http.post('/v1/staff/sessions', { storeCode: 'demo', pin: '0000' });

      const attempts = server.repositories.authAttempts;
      if (!(attempts instanceof InMemoryAuthAttemptStore)) throw new Error('expected in-memory attempts');
      const keys = attempts.snapshot().map((row) => row.key);
      expect(keys).toContain(`merchant-sign-in:email:${sha256(EMAIL)}`);
      expect(keys).toContain(`staff-sign-in:store:${sha256('demo')}`);
      const stored = JSON.stringify(keys);
      expect(stored).not.toContain(EMAIL);
      expect(stored).not.toContain('staff-sign-in:store:demo');
    }));
});
