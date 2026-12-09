import { MerchantStoresResponse, SessionDto } from '@al-tiro/contracts';
import { merchantId } from '@al-tiro/domain';
import { BARCODES } from '@al-tiro/testing';
import { describe, expect, it } from 'vitest';
import {
  authorization,
  client,
  errorCode,
  signUpMerchant,
  startTestServer,
  type TestServer,
} from './support.js';

const NEW_STORE = { name: 'Abarrotes La Esquina', copyCatalogFrom: 'demo' };

describe('store onboarding over HTTP', () => {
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

  it('registers a store, copies the catalog and opens a session on its entry code', () =>
    withServer(async (http) => {
      const merchant = await signUpMerchant(http);
      const created = await http.post('/v1/stores', NEW_STORE, authorization(merchant.token));

      expect(created.status).toBe(200);
      expect(created.body).toMatchObject({
        name: 'Abarrotes La Esquina',
        entryCode: 'abarrotes-la-esquina',
        paymentMode: 'demo',
        entryPath: '/s/abarrotes-la-esquina',
        copiedProducts: 3,
      });

      // The store is stamped with the signed-in merchant.
      const stored = await server.repositories.stores.findByEntryCode('abarrotes-la-esquina');
      expect(stored?.ownedBy(merchantId(merchant.merchantId))).toBe(true);

      const session = SessionDto.parse(
        (await http.post('/v1/sessions', { storeCode: 'abarrotes-la-esquina' })).body,
      );
      expect(session.store).toEqual({
        id: expect.any(String),
        name: 'Abarrotes La Esquina',
        paymentMode: 'demo',
      });

      // The copied catalog is scannable immediately.
      const scanned = await http.post(`/v1/sessions/${session.sessionId}/cart/items`, {
        barcode: BARCODES.ean13,
      });
      expect(scanned.status).toBe(200);
      expect(scanned.body).toMatchObject({ itemCount: 1 });
    }));

  it('requires a merchant session and refuses a bogus token', () =>
    withServer(async (http) => {
      const anonymous = await http.post('/v1/stores', NEW_STORE);
      expect([anonymous.status, errorCode(anonymous.body)]).toEqual([401, 'unauthorized']);

      const bogus = await http.post('/v1/stores', NEW_STORE, authorization('not-a-real-token'));
      expect([bogus.status, errorCode(bogus.body)]).toEqual([401, 'unauthorized']);
    }));

  it('keeps two stores apart: same barcode, different products and carts', () =>
    withServer(async (http) => {
      const merchant = await signUpMerchant(http);
      await http.post('/v1/stores', NEW_STORE, authorization(merchant.token));
      const first = SessionDto.parse((await http.post('/v1/sessions', { storeCode: 'demo' })).body);
      const second = SessionDto.parse(
        (await http.post('/v1/sessions', { storeCode: 'abarrotes-la-esquina' })).body,
      );

      const inDemo = await http.post(`/v1/sessions/${first.sessionId}/cart/items`, {
        barcode: BARCODES.ean13,
      });
      const inNew = await http.post(`/v1/sessions/${second.sessionId}/cart/items`, {
        barcode: BARCODES.ean13,
      });

      const demoLine = (inDemo.body as { lines: { productId: string }[] }).lines[0];
      const newLine = (inNew.body as { lines: { productId: string }[] }).lines[0];
      expect(demoLine?.productId).toBeDefined();
      expect(newLine?.productId).toBeDefined();
      expect(demoLine?.productId).not.toBe(newLine?.productId);

      // A session id only works on its own store's cart.
      const otherCart = await http.get(`/v1/sessions/${second.sessionId}/cart`);
      expect((otherCart.body as { itemCount: number }).itemCount).toBe(1);
    }));

  it('refuses a duplicate entry code and an invalid body', () =>
    withServer(async (http) => {
      const merchant = await signUpMerchant(http);
      const headers = authorization(merchant.token);
      await http.post('/v1/stores', NEW_STORE, headers);

      const duplicate = await http.post(
        '/v1/stores',
        { name: 'Otra tienda', entryCode: 'abarrotes-la-esquina' },
        headers,
      );
      expect([duplicate.status, errorCode(duplicate.body)]).toEqual([409, 'entry-code-taken']);

      const invalid = await http.post('/v1/stores', { name: '' }, headers);
      expect([invalid.status, errorCode(invalid.body)]).toEqual([400, 'validation-failed']);

      const unknownSource = await http.post(
        '/v1/stores',
        { name: 'Sin catálogo', copyCatalogFrom: 'nadie' },
        headers,
      );
      expect(unknownSource.status).toBe(404);
    }));

  it('gives a new store its own entry code when the name is already used', () =>
    withServer(async (http) => {
      const merchant = await signUpMerchant(http);
      const headers = authorization(merchant.token);
      const first = await http.post('/v1/stores', NEW_STORE, headers);
      const second = await http.post('/v1/stores', NEW_STORE, headers);

      const codes = [first.body, second.body].map((b) => (b as { entryCode: string }).entryCode);
      expect(codes[0]).toBe('abarrotes-la-esquina');
      expect(codes[1]).not.toBe(codes[0]);
      expect(codes[1]).toMatch(/^abarrotes-la-esquina-/);
    }));

  it("refuses another merchant's entry code and leaves no store behind (#296)", () =>
    withServer(async (http) => {
      const owner = await signUpMerchant(http, { name: 'Comercio A' });
      const source = await http.post(
        '/v1/stores',
        { name: 'Abarrotes A', entryCode: 'abarrotes-a', copyCatalogFrom: 'demo' },
        authorization(owner.token),
      );
      expect(source.status).toBe(200);

      const other = await signUpMerchant(http, { name: 'Comercio B' });
      const copied = await http.post(
        '/v1/stores',
        { name: 'Copia Ajena', copyCatalogFrom: 'abarrotes-a' },
        authorization(other.token),
      );

      // A public entry code is not an authorization to read another tenant's catalog (#296).
      expect([copied.status, errorCode(copied.body)]).toEqual([404, 'store-not-found']);
      // B has no store and the refusal saved nothing.
      const list = MerchantStoresResponse.parse(
        (await http.get('/v1/merchant/stores', authorization(other.token))).body,
      );
      expect(list.stores).toEqual([]);
      expect(await server.repositories.stores.findByEntryCode('copia-ajena')).toBeNull();
      // A keeps its store and its catalog copy.
      expect(await server.repositories.stores.findByEntryCode('abarrotes-a')).not.toBeNull();
    }));

  it('offers the debug demo catalog as the one catalog template (#296)', () =>
    withServer(async (http) => {
      const merchant = await signUpMerchant(http);
      const listed = MerchantStoresResponse.parse(
        (await http.get('/v1/merchant/stores', authorization(merchant.token))).body,
      );

      expect(listed.catalogTemplate).toEqual({ entryCode: 'demo' });
    }));
});

describe('store onboarding in a production environment (#296)', () => {
  it('creates the store with an empty catalog and offers no catalog template', async () => {
    // A production tenant deployment has no demonstration fixtures (ADR-0021), even with the
    // fake adapters this test runs; fixtures are the debug environment's, not an adapter's.
    const server = await startTestServer({ APP_ENV: 'production' });
    try {
      const http = client(server.baseUrl);
      const merchant = await signUpMerchant(http);
      const headers = authorization(merchant.token);

      const listed = MerchantStoresResponse.parse((await http.get('/v1/merchant/stores', headers)).body);
      expect(listed.catalogTemplate).toBeNull();

      // The PWA omits `copyCatalogFrom`; the store is created with no catalog, not a failure.
      const created = await http.post('/v1/stores', { name: 'Abarrotes La Esquina' }, headers);
      expect(created.status).toBe(200);
      expect(created.body).toMatchObject({ entryCode: 'abarrotes-la-esquina', copiedProducts: 0 });

      // `demo` is not a tenant here: a copy is refused, and the refusal leaves no orphan store.
      const copy = await http.post(
        '/v1/stores',
        { name: 'Sucursal Copiada', copyCatalogFrom: 'demo' },
        headers,
      );
      expect([copy.status, errorCode(copy.body)]).toEqual([404, 'store-not-found']);
      expect(await server.repositories.stores.findByEntryCode('sucursal-copiada')).toBeNull();

      const after = MerchantStoresResponse.parse((await http.get('/v1/merchant/stores', headers)).body);
      expect(after.stores.map((store) => store.entryCode)).toEqual(['abarrotes-la-esquina']);
    } finally {
      await server.stop();
    }
  });
});
