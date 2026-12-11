import { MerchantSessionDto, MerchantStoresResponse, StoreDirectoryResponse } from '@al-tiro/contracts';
import { describe, expect, it } from 'vitest';
import {
  authorization,
  client,
  errorCode,
  signUpMerchant,
  startTestServer,
  type TestServer,
} from './support.js';

type HttpClient = ReturnType<typeof client>;

/** The demonstration dataset seeds the demo accounts, the admin included (ADAPTERS=fake). */
const withServer = async (run: (server: TestServer, http: HttpClient) => Promise<void>) => {
  const server = await startTestServer({ SEED_DEMO_SALES: 'true' });
  try {
    await run(server, client(server.baseUrl));
  } finally {
    await server.stop();
  }
};

const signIn = async (http: HttpClient, email: string): Promise<string> => {
  const response = await http.post('/v1/merchant/sessions', { email, password: 'al-tiro-demo' });
  expect(response.status, `sign-in for ${email}`).toBe(200);
  return MerchantSessionDto.parse(response.body).token;
};

const createStore = async (http: HttpClient, token: string, name: string) => {
  const response = await http.post('/v1/stores', { name, branch: 'CDMX' }, authorization(token));
  expect(response.status).toBe(200);
  return response.body as { id: string; entryCode: string };
};

const directoryCodes = async (http: HttpClient): Promise<string[]> => {
  const response = await http.get('/v1/stores/directory');
  return StoreDirectoryResponse.parse(response.body).stores.map((store) => store.entryCode);
};

describe('sellers rename and archive their stores; the admin archives for support (#385)', () => {
  it('the owner renames a store and keeps its entry code', () =>
    withServer(async (_server, http) => {
      const seller = await signUpMerchant(http, { name: 'Katia' });
      const store = await createStore(http, seller.token, 'Kati');

      const renamed = await http.patch(
        `/v1/merchant/stores/${store.id}`,
        { name: 'Tienda de Katia', branch: null },
        authorization(seller.token),
      );
      expect(renamed.status).toBe(200);
      expect(renamed.body).toMatchObject({
        id: store.id,
        name: 'Tienda de Katia',
        branch: null,
        entryCode: store.entryCode,
      });

      const invalid = await http.patch(
        `/v1/merchant/stores/${store.id}`,
        { name: 'K', branch: null },
        authorization(seller.token),
      );
      expect(invalid.status).toBe(400);
      expect(errorCode(invalid.body)).toBe('validation-failed');

      // Another seller sees nothing to rename.
      const other = await signUpMerchant(http, { name: 'Otra' });
      const foreign = await http.patch(
        `/v1/merchant/stores/${store.id}`,
        { name: 'Mía', branch: null },
        authorization(other.token),
      );
      expect(foreign.status).toBe(404);
      expect(errorCode(foreign.body)).toBe('store-not-found');
    }));

  it('archiving takes the store out of the directory, the seller list and its QR, idempotently', () =>
    withServer(async (_server, http) => {
      const seller = await signUpMerchant(http, { name: 'Katia' });
      const store = await createStore(http, seller.token, 'Kati');
      expect(await directoryCodes(http)).toContain(store.entryCode);

      const archived = await http.post(
        `/v1/merchant/stores/${store.id}/archive`,
        { reason: 'Era de prueba' },
        authorization(seller.token),
      );
      expect(archived.status).toBe(200);
      expect(archived.body).toMatchObject({ id: store.id });
      const again = await http.post(
        `/v1/merchant/stores/${store.id}/archive`,
        {},
        authorization(seller.token),
      );
      expect(again.status).toBe(200);
      expect(again.body).toEqual(archived.body);

      expect(await directoryCodes(http)).not.toContain(store.entryCode);
      const mine = MerchantStoresResponse.parse(
        (await http.get('/v1/merchant/stores', authorization(seller.token))).body,
      );
      expect(mine.stores.map((s) => s.id)).not.toContain(store.id);

      const buyer = await signIn(http, 'comprador@al-tiro.mx');
      const visit = await http.post('/v1/sessions', { storeCode: store.entryCode }, authorization(buyer));
      expect(visit.status).toBe(404);
      expect(errorCode(visit.body)).toBe('store-not-found');

      // The code stays reserved: nobody can register a new store on it.
      const reuse = await http.post(
        '/v1/stores',
        { name: 'Otra Kati', entryCode: store.entryCode },
        authorization(seller.token),
      );
      expect(errorCode(reuse.body)).toBe('entry-code-taken');
    }));

  it('only the admin archives any store, with a reason, and the overview says since when', () =>
    withServer(async (_server, http) => {
      const seller = await signUpMerchant(http, { name: 'Esteban' });
      const store = await createStore(http, seller.token, 'Tienda Kati CDMX');
      const admin = await signIn(http, 'admin@al-tiro.mx');

      const sellerTry = await http.post(
        `/v1/admin/stores/${store.id}/archive`,
        { reason: 'Tienda de prueba' },
        authorization(seller.token),
      );
      expect(sellerTry.status).toBe(403);

      const noReason = await http.post(`/v1/admin/stores/${store.id}/archive`, {}, authorization(admin));
      expect(noReason.status).toBe(400);
      expect(errorCode(noReason.body)).toBe('validation-failed');

      const archived = await http.post(
        `/v1/admin/stores/${store.id}/archive`,
        { reason: 'Tienda de prueba del equipo' },
        authorization(admin),
      );
      expect(archived.status).toBe(200);
      const repeated = await http.post(
        `/v1/admin/stores/${store.id}/archive`,
        { reason: 'Otra vez' },
        authorization(admin),
      );
      expect(repeated.status).toBe(200);
      expect(repeated.body).toEqual(archived.body);

      const overview = (await http.get('/v1/admin/overview', authorization(admin))).body as {
        stores: { id: string; archivedAt: string | null }[];
      };
      expect(overview.stores.find((s) => s.id === store.id)?.archivedAt).toBe(
        (archived.body as { archivedAt: string }).archivedAt,
      );
      expect(await directoryCodes(http)).not.toContain(store.entryCode);
    }));
});
