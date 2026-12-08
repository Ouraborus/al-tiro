import { MerchantDto, MerchantSessionDto } from '@al-tiro/contracts';
import { describe, expect, it } from 'vitest';
import {
  authorization,
  client,
  errorCode,
  signUpMerchant,
  startTestServer,
  type TestServer,
} from './support.js';

const EMAIL = 'katia@example.com';
const PASSWORD = 'contrasena-segura';

describe('merchant auth over HTTP', () => {
  let server: TestServer;
  const api = () => client(server.baseUrl);

  const withServer = async (run: (http: ReturnType<typeof client>) => Promise<void>): Promise<void> => {
    server = await startTestServer();
    try {
      await run(api());
    } finally {
      await server.stop();
    }
  };

  it('signs a merchant up and returns a usable session, never the password', () =>
    withServer(async (http) => {
      const response = await http.post('/v1/merchant/accounts', {
        name: 'Katia Pérez',
        email: ` ${EMAIL.toUpperCase()} `,
        password: PASSWORD,
      });
      expect(response.status).toBe(200);

      const session = MerchantSessionDto.parse(response.body);
      // No role in the body: the historical default is a seller (ADR-0020).
      expect(session.merchant).toEqual({
        id: expect.any(String),
        name: 'Katia Pérez',
        email: EMAIL,
        role: 'seller',
        storeId: null,
      });
      expect(session.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(JSON.stringify(response.body)).not.toContain(PASSWORD);

      const me = await http.get('/v1/merchant/me', authorization(session.token));
      expect([me.status, MerchantDto.parse(me.body)]).toEqual([200, session.merchant]);
    }));

  it('refuses a duplicate email case-insensitively', () =>
    withServer(async (http) => {
      await http.post('/v1/merchant/accounts', { name: 'Katia', email: EMAIL, password: PASSWORD });
      const duplicate = await http.post('/v1/merchant/accounts', {
        name: 'Otra',
        email: ` KATIA@Example.COM `,
        password: PASSWORD,
      });
      expect([duplicate.status, errorCode(duplicate.body)]).toEqual([409, 'email-taken']);
    }));

  it('validates the body before touching accounts', () =>
    withServer(async (http) => {
      const invalid = await http.post('/v1/merchant/accounts', {
        name: 'Katia',
        email: EMAIL,
        password: 'corta',
      });
      expect([invalid.status, errorCode(invalid.body)]).toEqual([400, 'validation-failed']);
    }));

  it('signs in with the right password and refuses a wrong one or an unknown email', () =>
    withServer(async (http) => {
      await http.post('/v1/merchant/accounts', { name: 'Katia', email: EMAIL, password: PASSWORD });

      const signedIn = await http.post('/v1/merchant/sessions', { email: EMAIL, password: PASSWORD });
      expect(signedIn.status).toBe(200);
      expect(MerchantSessionDto.parse(signedIn.body).merchant.email).toBe(EMAIL);

      const wrongPassword = await http.post('/v1/merchant/sessions', {
        email: EMAIL,
        password: 'otra-contrasena',
      });
      const unknownEmail = await http.post('/v1/merchant/sessions', {
        email: 'nadie@example.com',
        password: PASSWORD,
      });
      for (const response of [wrongPassword, unknownEmail]) {
        expect([response.status, errorCode(response.body)]).toEqual([401, 'invalid-credentials']);
      }
    }));

  it('answers unauthorized for a missing, unknown or expired session', () =>
    withServer(async (http) => {
      const missing = await http.get('/v1/merchant/me');
      const unknown = await http.get('/v1/merchant/me', authorization('no-existe'));
      for (const response of [missing, unknown]) {
        expect([response.status, errorCode(response.body)]).toEqual([401, 'unauthorized']);
      }

      const merchant = await signUpMerchant(http, { email: EMAIL, password: PASSWORD });
      server.clock.advance(12 * 60 * 60 * 1_000);
      const expired = await http.get('/v1/merchant/me', authorization(merchant.token));
      expect([expired.status, errorCode(expired.body)]).toEqual([401, 'unauthorized']);
    }));
});
