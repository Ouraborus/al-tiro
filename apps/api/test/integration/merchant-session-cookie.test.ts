import {
  MERCHANT_CSRF_HEADER,
  MERCHANT_CSRF_HEADER_VALUE,
  MERCHANT_SESSION_COOKIE,
  MerchantDto,
  MerchantSessionDto,
  MerchantSignedOutResponse,
} from '@al-tiro/contracts';
import { describe, expect, it } from 'vitest';
import { client, errorCode, startTestServer, type TestServer } from './support.js';

const PASSWORD = 'contrasena-segura';
const EMAIL = 'katia@example.com';
const NEW_STORE = { name: 'Abarrotes La Esquina' };
const CSRF = { [MERCHANT_CSRF_HEADER]: MERCHANT_CSRF_HEADER_VALUE };

type Http = ReturnType<typeof client>;

interface HttpResponse {
  readonly status: number;
  readonly headers: Headers;
  readonly body: unknown;
}

/** A fresh full app per test, so every cookie/session starts from zero. */
const withServer = async (run: (http: Http, server: TestServer) => Promise<void>): Promise<void> => {
  const server = await startTestServer();
  try {
    await run(client(server.baseUrl), server);
  } finally {
    await server.stop();
  }
};

/** The raw `Set-Cookie` line of a response. */
const setCookie = (response: HttpResponse): string => {
  const value = response.headers.get('set-cookie');
  if (!value) throw new Error(`response ${response.status} did not set a cookie`);
  return value;
};

/** The `Cookie` request header for a `Set-Cookie` line. */
const cookieOf = (line: string): Record<string, string> => ({
  cookie: line.split(';')[0] ?? '',
});

/** The cookie attributes, trimmed, without the `name=value` pair. */
const attributes = (line: string): string[] => line.split(';').map((part) => part.trim());

const signUp = (http: Http, email = EMAIL): Promise<HttpResponse> =>
  http.post('/v1/merchant/accounts', { name: 'Katia Pérez', email, password: PASSWORD });

/** Signs a merchant up and returns both the JSON session and its browser cookie. */
const signUpWithCookie = async (http: Http, email = EMAIL) => {
  const response = await signUp(http, email);
  expect(response.status).toBe(200);
  const line = setCookie(response);
  return { session: MerchantSessionDto.parse(response.body), setCookie: line, cookie: cookieOf(line) };
};

describe('merchant session cookie transport over HTTP (#116)', () => {
  it(
    'signs up with an HttpOnly, SameSite=Lax, host-only session cookie and keeps the JSON token',
    { timeout: 20_000 },
    () =>
      withServer(async (http) => {
        const response = await signUp(http);
        expect(response.status).toBe(200);

        const session = MerchantSessionDto.parse(response.body);
        const line = setCookie(response);
        const parsed = attributes(line);

        // The cookie value is exactly the opaque token the JSON body returns: one session, two
        // transports. API clients, the MCP server and the bearer tests keep using the body token.
        expect(parsed[0]).toBe(`${MERCHANT_SESSION_COOKIE}=${session.token}`);
        expect(session.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
        expect(parsed).toContain('HttpOnly');
        expect(parsed).toContain('SameSite=Lax');
        expect(parsed).toContain('Path=/');
        // The fixed test clock issued a 12 h session, so the Max-Age is the whole TTL.
        expect(parsed).toContain('Max-Age=43200');
        // Plain http (tests, dev, E2E through the Vite proxy): no Secure, and never a Domain.
        expect(parsed).not.toContain('Secure');
        expect(line).not.toMatch(/domain=/i);
      }),
  );

  it(
    'authenticates GET requests with only the cookie and signs in with the same session',
    { timeout: 20_000 },
    () =>
      withServer(async (http) => {
        const signedUp = await signUpWithCookie(http);

        const me = await http.get('/v1/merchant/me', signedUp.cookie);
        expect([me.status, MerchantDto.parse(me.body)]).toEqual([200, signedUp.session.merchant]);

        const stores = await http.get('/v1/merchant/stores', signedUp.cookie);
        expect([stores.status, stores.body]).toEqual([
          200,
          { stores: [], catalogTemplate: { entryCode: 'demo' } },
        ]);

        // Signing in again opens a new session and sets a fresh cookie.
        const signedIn = await http.post('/v1/merchant/sessions', { email: EMAIL, password: PASSWORD });
        expect(signedIn.status).toBe(200);
        const signInCookie = cookieOf(setCookie(signedIn));
        const meAgain = await http.get('/v1/merchant/me', signInCookie);
        expect([meAgain.status, MerchantDto.parse(meAgain.body).email]).toEqual([200, EMAIL]);

        // An unknown cookie is a plain 401, exactly like an unknown bearer.
        const unknown = await http.get('/v1/merchant/me', { cookie: `${MERCHANT_SESSION_COOKIE}=no-existe` });
        expect([unknown.status, errorCode(unknown.body)]).toEqual([401, 'unauthorized']);
      }),
  );

  it('parses the cookie next to other cookies and tolerates extra spaces', { timeout: 20_000 }, () =>
    withServer(async (http) => {
      const { session } = await signUpWithCookie(http);
      const messy = {
        cookie: `otra=valor;  ${MERCHANT_SESSION_COOKIE}=${session.token} ; ultima=1`,
      };
      const me = await http.get('/v1/merchant/me', messy);
      expect([me.status, MerchantDto.parse(me.body).email]).toEqual([200, session.merchant.email]);
    }),
  );

  it('requires the CSRF header only for cookie-authenticated mutations', { timeout: 20_000 }, () =>
    withServer(async (http) => {
      const { session, cookie } = await signUpWithCookie(http);

      // A cookie POST without the header is refused before the use case: no store is created.
      const forged = await http.post('/v1/stores', NEW_STORE, cookie);
      expect([forged.status, errorCode(forged.body)]).toEqual([403, 'forbidden']);
      expect(await http.get('/v1/merchant/stores', cookie)).toMatchObject({ body: { stores: [] } });

      const wrong = await http.post('/v1/stores', NEW_STORE, { ...cookie, [MERCHANT_CSRF_HEADER]: '0' });
      expect([wrong.status, errorCode(wrong.body)]).toEqual([403, 'forbidden']);

      const created = await http.post('/v1/stores', NEW_STORE, { ...cookie, ...CSRF });
      expect([created.status, created.body]).toMatchObject([200, { name: 'Abarrotes La Esquina' }]);

      // PUT is a mutation too (#135): refused without the header, let through with it.
      const storeId = (created.body as { id: string }).id;
      const taxPath = `/v1/merchant/stores/${storeId}/products/p-nada/tax`;
      const tax = { productKey: '50202306', unitKey: 'H87', iva: 'rate-16' };
      const forgedPut = await http.put(taxPath, tax, cookie);
      expect([forgedPut.status, errorCode(forgedPut.body)]).toEqual([403, 'forbidden']);
      const put = await http.put(taxPath, tax, { ...cookie, ...CSRF });
      expect([put.status, errorCode(put.body)]).toEqual([404, 'product-not-found']);

      // GET is never CSRF-checked.
      expect((await http.get('/v1/merchant/me', cookie)).status).toBe(200);

      // A bearer client carries no ambient credential, so the same mutation needs no header.
      const bearerStore = await http.post(
        '/v1/stores',
        { name: 'Tienda Bearer' },
        { authorization: `Bearer ${session.token}` },
      );
      expect(bearerStore.status).toBe(200);
    }),
  );

  it('lets the explicit bearer header win over the cookie', { timeout: 20_000 }, () =>
    withServer(async (http) => {
      const first = await signUpWithCookie(http, 'primero@example.com');
      const second = await signUpWithCookie(http, 'segundo@example.com');

      // Cookie of merchant A, bearer of merchant B: the bearer is the identity.
      const me = await http.get('/v1/merchant/me', {
        ...first.cookie,
        authorization: `Bearer ${second.session.token}`,
      });
      expect([me.status, MerchantDto.parse(me.body).email]).toEqual([200, 'segundo@example.com']);

      // Being bearer-sourced also exempts the mutation from the CSRF header.
      const created = await http.post(
        '/v1/stores',
        { name: 'Tienda B' },
        {
          ...first.cookie,
          authorization: `Bearer ${second.session.token}`,
        },
      );
      expect(created.status).toBe(200);
      expect(await http.get('/v1/merchant/stores', first.cookie)).toMatchObject({ body: { stores: [] } });
    }),
  );

  it('adds Secure only when the request reached the API over https', { timeout: 20_000 }, () =>
    withServer(async (http) => {
      await signUp(http);
      // Render terminates TLS in front of the API and `trust proxy` is set, so the forwarded
      // protocol decides. Plain http (localhost, dev, E2E) must not set Secure.
      const secure = await http.post(
        '/v1/merchant/sessions',
        { email: EMAIL, password: PASSWORD },
        { 'x-forwarded-proto': 'https' },
      );
      expect(secure.status).toBe(200);
      expect(attributes(setCookie(secure))).toContain('Secure');

      const plain = await http.post('/v1/merchant/sessions', { email: EMAIL, password: PASSWORD });
      expect(attributes(setCookie(plain))).not.toContain('Secure');
    }),
  );

  it('signs out: revokes the session, clears the cookie and is idempotent', { timeout: 20_000 }, () =>
    withServer(async (http) => {
      const { session, cookie } = await signUpWithCookie(http);

      // A cookie sign-out without the CSRF header is refused and leaves the session alive.
      const forged = await http.post('/v1/merchant/sessions/sign-out', undefined, cookie);
      expect([forged.status, errorCode(forged.body)]).toEqual([403, 'forbidden']);
      expect((await http.get('/v1/merchant/me', cookie)).status).toBe(200);

      const signedOut = await http.post('/v1/merchant/sessions/sign-out', undefined, { ...cookie, ...CSRF });
      expect(signedOut.status).toBe(200);
      expect(MerchantSignedOutResponse.parse(signedOut.body)).toEqual({ signedOut: true });
      const clearing = attributes(setCookie(signedOut));
      expect(clearing[0]).toBe(`${MERCHANT_SESSION_COOKIE}=`);
      expect(clearing).toContain('Max-Age=0');
      expect(clearing).toContain('HttpOnly');
      expect(clearing).toContain('SameSite=Lax');
      expect(clearing).toContain('Path=/');

      // The server-side session is gone: the old cookie cannot be replayed.
      const replayed = await http.get('/v1/merchant/me', cookie);
      expect([replayed.status, errorCode(replayed.body)]).toEqual([401, 'unauthorized']);
      // The same token as a bearer is revoked too.
      const bearer = await http.get('/v1/merchant/me', { authorization: `Bearer ${session.token}` });
      expect([bearer.status, errorCode(bearer.body)]).toEqual([401, 'unauthorized']);

      // Idempotent: signing out again, with a dead or absent credential, still answers true and
      // clears the cookie. It never reveals whether a session existed.
      for (const headers of [{ ...cookie, ...CSRF }, CSRF]) {
        const again = await http.post('/v1/merchant/sessions/sign-out', undefined, headers);
        expect(again.status).toBe(200);
        expect(MerchantSignedOutResponse.parse(again.body)).toEqual({ signedOut: true });
        expect(attributes(setCookie(again))).toContain('Max-Age=0');
      }
    }),
  );

  it('never logs the session token', { timeout: 20_000 }, () =>
    withServer(async (http, server) => {
      const { session, cookie } = await signUpWithCookie(http);
      await http.get('/v1/merchant/me', cookie);
      await http.post('/v1/merchant/sessions/sign-out', undefined, { ...cookie, ...CSRF });
      expect(JSON.stringify(server.logger.entries)).not.toContain(session.token);
    }),
  );
});
