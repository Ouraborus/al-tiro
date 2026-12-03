import { MERCHANT_SESSION_COOKIE, MerchantDto, MerchantSessionDto } from '@al-tiro/contracts';
import { describe, expect, it } from 'vitest';
import {
  authorization,
  client,
  errorCode,
  signUpMerchant,
  startTestServer,
  type TestServer,
} from './support.js';

const GOOGLE_TOKEN = 'google-id-token-for-katia.apps.googleusercontent.com';
const GOOGLE_IDENTITY = {
  subject: 'google-subject-katia',
  email: 'katia-google@example.com',
  name: 'Katia Pérez',
  emailVerified: true as const,
};
const PASSWORD = 'contrasena-segura';

type Http = ReturnType<typeof client>;

interface HttpResponse {
  readonly status: number;
  readonly headers: Headers;
  readonly body: unknown;
}

/** A fresh full app per test: fake verifier with no registered tokens, empty database. */
const withServer = async (run: (http: Http, server: TestServer) => Promise<void>): Promise<void> => {
  const server = await startTestServer();
  try {
    await run(client(server.baseUrl), server);
  } finally {
    await server.stop();
  }
};

/** Registers a token in the fake verifier, as an E2E build or a test would. */
const registerToken = (
  server: TestServer,
  token = GOOGLE_TOKEN,
  identity: typeof GOOGLE_IDENTITY = GOOGLE_IDENTITY,
): void => {
  const verifier = server.fakeGoogleIdentityVerifier;
  if (!verifier) throw new Error('ADAPTERS=fake must wire the fake Google identity verifier');
  verifier.registerToken(token, identity);
};

const signInWithGoogle = (http: Http, idToken = GOOGLE_TOKEN): Promise<HttpResponse> =>
  http.post('/v1/merchant/sessions/google', { idToken });

const cookieOf = (response: HttpResponse): Record<string, string> => {
  const line = response.headers.get('set-cookie');
  if (!line) throw new Error(`response ${response.status} did not set a cookie`);
  return { cookie: line.split(';')[0] ?? '' };
};

describe('merchant Google sign-in over HTTP (#117)', () => {
  it(
    'creates a passwordless merchant, sets the HttpOnly cookie and opens a usable session',
    { timeout: 20_000 },
    () =>
      withServer(async (http, server) => {
        registerToken(server);
        const response = await signInWithGoogle(http, GOOGLE_TOKEN);
        expect(response.status).toBe(200);

        const session = MerchantSessionDto.parse(response.body);
        expect(session.merchant.email).toBe(GOOGLE_IDENTITY.email);
        expect(session.merchant.name).toBe(GOOGLE_IDENTITY.name);
        expect(session.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
        // The ID token never comes back, and no password exists for this account.
        expect(JSON.stringify(response.body)).not.toContain(GOOGLE_TOKEN);
        const stored = await server.repositories.merchants.findByEmail(GOOGLE_IDENTITY.email);
        expect(stored?.password).toBeNull();

        const setCookie = response.headers.get('set-cookie') ?? '';
        expect(setCookie.split(';').map((part) => part.trim())).toEqual(
          expect.arrayContaining([
            `${MERCHANT_SESSION_COOKIE}=${session.token}`,
            'HttpOnly',
            'SameSite=Lax',
            'Path=/',
            'Max-Age=43200',
          ]),
        );

        // The browser transport works with only the cookie, like any other merchant session.
        const me = await http.get('/v1/merchant/me', cookieOf(response));
        expect([me.status, MerchantDto.parse(me.body)]).toEqual([200, session.merchant]);
      }),
  );

  it(
    'signs the returning identity in without a duplicate merchant, even with another email casing',
    { timeout: 20_000 },
    () =>
      withServer(async (http, server) => {
        registerToken(server);
        const first = await signInWithGoogle(http);
        expect(first.status).toBe(200);
        const firstSession = MerchantSessionDto.parse(first.body);

        registerToken(server, 'google-id-token-second', {
          ...GOOGLE_IDENTITY,
          email: ` ${GOOGLE_IDENTITY.email.toUpperCase()} `,
        });
        const second = await signInWithGoogle(http, 'google-id-token-second');
        expect(second.status).toBe(200);
        const secondSession = MerchantSessionDto.parse(second.body);

        expect(secondSession.merchant.id).toBe(firstSession.merchant.id);
        expect(secondSession.merchant.email).toBe(GOOGLE_IDENTITY.email);
        expect(secondSession.token).not.toBe(firstSession.token);
        expect(await server.repositories.merchants.findByEmail(GOOGLE_IDENTITY.email)).not.toBeNull();
      }),
  );

  it('refuses to link a Google identity to an existing password account (#173)', { timeout: 20_000 }, () =>
    withServer(async (http, server) => {
      const created = await signUpMerchant(http, {
        email: GOOGLE_IDENTITY.email,
        password: PASSWORD,
      });
      registerToken(server, GOOGLE_TOKEN, {
        ...GOOGLE_IDENTITY,
        email: GOOGLE_IDENTITY.email.toUpperCase(),
      });

      const google = await signInWithGoogle(http);

      // A documented account conflict, not a generic failure: the merchant can act on it.
      expect([google.status, errorCode(google.body)]).toEqual([409, 'account-requires-password']);
      // No session was opened and no identity was attached to the password account.
      expect(google.headers.get('set-cookie')).toBeNull();
      expect(await server.repositories.merchantIdentities.find('google', GOOGLE_IDENTITY.subject)).toBeNull();
      // The existing account is untouched and its password still works.
      const stored = await server.repositories.merchants.findByEmail(GOOGLE_IDENTITY.email);
      expect([stored?.id, stored?.password === null]).toEqual([created.merchantId, false]);
      const password = await http.post('/v1/merchant/sessions', {
        email: GOOGLE_IDENTITY.email,
        password: PASSWORD,
      });
      expect([password.status, MerchantSessionDto.parse(password.body).merchant.id]).toEqual([
        200,
        created.merchantId,
      ]);
    }),
  );

  it('does not let the account-takeover sequence complete (#173)', { timeout: 20_000 }, () =>
    withServer(async (http, server) => {
      // 1. The attacker registers the victim's address with a password of their own.
      const attacker = await signUpMerchant(http, {
        email: 'victima@example.com',
        password: 'contrasena-del-atacante',
      });

      // 2-3. The victim proves the address with Google: the identity is never attached.
      registerToken(server, 'victim-google-id-token-for-victima.apps.googleusercontent.com', {
        subject: 'victim-google-subject',
        email: 'victima@example.com',
        name: 'Víctima',
        emailVerified: true,
      });
      const victim = await signInWithGoogle(
        http,
        'victim-google-id-token-for-victima.apps.googleusercontent.com',
      );
      expect([victim.status, errorCode(victim.body)]).toEqual([409, 'account-requires-password']);
      expect(victim.headers.get('set-cookie')).toBeNull();
      expect(await server.repositories.merchantIdentities.find('google', 'victim-google-subject')).toBeNull();

      // The attacker keeps the account they registered, and nothing changed its name or email.
      const owner = await server.repositories.merchants.findByEmail('victima@example.com');
      expect(owner?.id).toBe(attacker.merchantId);
      const password = await http.post('/v1/merchant/sessions', {
        email: 'victima@example.com',
        password: 'contrasena-del-atacante',
      });
      expect(password.status).toBe(200);
      expect(MerchantSessionDto.parse(password.body).merchant.name).toBe('Abarrotes La Esquina');
    }),
  );

  it(
    'refuses email + password for a Google-created merchant with the same generic 401',
    { timeout: 20_000 },
    () =>
      withServer(async (http, server) => {
        registerToken(server);
        expect((await signInWithGoogle(http)).status).toBe(200);

        const passwordless = await http.post('/v1/merchant/sessions', {
          email: GOOGLE_IDENTITY.email,
          password: PASSWORD,
        });
        const unknown = await http.post('/v1/merchant/sessions', {
          email: 'nadie@example.com',
          password: PASSWORD,
        });
        // Indistinguishable: no way to learn that the account is passwordless.
        for (const response of [passwordless, unknown]) {
          expect([response.status, errorCode(response.body)]).toEqual([401, 'invalid-credentials']);
        }
        // Identical except for the per-request id (#171).
        const withoutRequestId = (body: unknown) => {
          const clone = structuredClone(body) as { error: { requestId?: string } };
          delete clone.error.requestId;
          return clone;
        };
        expect(withoutRequestId(passwordless.body)).toEqual(withoutRequestId(unknown.body));
      }),
  );

  it('validates the body before touching the verifier', { timeout: 20_000 }, () =>
    withServer(async (http) => {
      const response = await http.post('/v1/merchant/sessions/google', { idToken: 'short' });
      expect([response.status, errorCode(response.body)]).toEqual([400, 'validation-failed']);
    }),
  );

  it('answers 401 invalid-credentials for an unregistered token and never logs it', { timeout: 20_000 }, () =>
    withServer(async (http, server) => {
      const response = await signInWithGoogle(http, 'unregistered-google-id-token');
      expect([response.status, errorCode(response.body)]).toEqual([401, 'invalid-credentials']);
      const logged = JSON.stringify(server.logger.entries);
      expect(logged).not.toContain('unregistered-google-id-token');
      expect(logged).not.toContain(GOOGLE_IDENTITY.subject);
    }),
  );

  it('answers 503 identity-provider-unavailable when Google cannot be reached', { timeout: 20_000 }, () =>
    withServer(async (http, server) => {
      registerToken(server);
      server.fakeGoogleIdentityVerifier?.scriptProviderUnavailable();
      const response = await signInWithGoogle(http);
      expect([response.status, errorCode(response.body)]).toEqual([503, 'identity-provider-unavailable']);
      expect(JSON.stringify(server.logger.entries)).not.toContain(GOOGLE_TOKEN);
    }),
  );

  it('rate limits the anonymous endpoint per IP after the bucket is exhausted', { timeout: 20_000 }, () =>
    withServer(async (http) => {
      const invalidToken = 'not-a-registered-google-token';
      // The default bucket is 20 failures / 15 min; every rejected token counts.
      for (let attempt = 0; attempt < 20; attempt += 1) {
        const response = await signInWithGoogle(http, invalidToken);
        expect([response.status, errorCode(response.body)]).toEqual([401, 'invalid-credentials']);
      }
      const blocked = await signInWithGoogle(http, invalidToken);
      expect([blocked.status, errorCode(blocked.body)]).toEqual([429, 'rate-limited']);
      expect(blocked.headers.get('retry-after')).toBe('900');
      expect(JSON.stringify(blocked.body)).not.toContain(invalidToken);
    }),
  );

  it('keeps the bearer transport and the JSON token for API clients', { timeout: 20_000 }, () =>
    withServer(async (http, server) => {
      registerToken(server);
      const session = MerchantSessionDto.parse((await signInWithGoogle(http)).body);
      const me = await http.get('/v1/merchant/me', authorization(session.token));
      expect([me.status, MerchantDto.parse(me.body).id]).toEqual([200, session.merchant.id]);
    }),
  );
});
