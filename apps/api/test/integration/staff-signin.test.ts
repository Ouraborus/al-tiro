import { describe, expect, it } from 'vitest';
import { errorCode, startTestServer, STAFF_TOKEN, type TestServer } from './support.js';

describe('staff sign-in', () => {
  let server: TestServer;

  const post = (path: string, payload: unknown, token?: string) =>
    fetch(`${server.baseUrl}${path}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(payload),
    });

  // One server for the file: it spins the whole app up on a random port.
  const withServer = async (run: () => Promise<void>): Promise<void> => {
    server = await startTestServer();
    try {
      await run();
    } finally {
      await server.stop();
    }
  };

  it('turns the store code and PIN into the token the staff endpoints accept', () =>
    withServer(async () => {
      const res = await post('/v1/staff/sessions', { storeCode: 'demo', pin: '4821' });

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        token: STAFF_TOKEN,
        store: { id: 'store-demo', name: 'Súper Al Tiro Demo' },
      });
    }));

  it('uses that token to verify a receipt', () =>
    withServer(async () => {
      const signIn = await post('/v1/staff/sessions', { storeCode: 'demo', pin: '4821' });
      const { token } = (await signIn.json()) as { token: string };

      const res = await post('/v1/staff/receipts/verify', { qrToken: 'not-a-real-token' }, token);

      expect(res.status).toBe(200);
      expect(((await res.json()) as { verdict: string }).verdict).toBe('forged');
    }));

  it('rejects a wrong PIN and a wrong store without revealing which one failed', () =>
    withServer(async () => {
      const wrongPin = await post('/v1/staff/sessions', { storeCode: 'demo', pin: '0000' });
      const wrongStore = await post('/v1/staff/sessions', { storeCode: 'nowhere', pin: '4821' });

      expect([wrongPin.status, errorCode(await wrongPin.json())]).toEqual([401, 'invalid-credentials']);
      expect([wrongStore.status, errorCode(await wrongStore.json())]).toEqual([401, 'invalid-credentials']);
    }));

  it('validates the body', () =>
    withServer(async () => {
      const res = await post('/v1/staff/sessions', { storeCode: 'demo', pin: 'abc' });

      expect([res.status, errorCode(await res.json())]).toEqual([400, 'validation-failed']);
    }));
});
