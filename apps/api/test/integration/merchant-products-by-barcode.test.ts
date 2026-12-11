import {
  CartDto,
  MerchantProductDto,
  MerchantProductListDto,
  SessionDto,
  StoreProfileDto,
} from '@al-tiro/contracts';
import { BARCODES } from '@al-tiro/testing';
import { productId, storeId } from '@al-tiro/domain';
import { describe, expect, it } from 'vitest';
import { signUpReviewer } from './reviewer.js';
import {
  authorization,
  client,
  errorCode,
  signUpMerchant,
  startTestServer,
  type SignedUpMerchant,
  type TestServer,
} from './support.js';

const BARCODE = BARCODES.ean13;
const TAX = { productKey: '50202306', unitKey: 'H87', iva: 'rate-16' } as const;

/** A store registered by the seller, with the products path the catalog screen uses. */
const aStore = async (http: ReturnType<typeof client>, seller: SignedUpMerchant) => {
  const response = await http.post('/v1/stores', { name: 'Abarrotes de Katia' }, authorization(seller.token));
  if (response.status !== 200) throw new Error(`store creation failed: ${JSON.stringify(response.body)}`);
  const store = StoreProfileDto.parse(response.body);
  return { id: store.id, entryCode: store.entryCode, products: `/v1/merchant/stores/${store.id}/products` };
};

describe('merchant products by barcode over HTTP (#333)', () => {
  const withServer = async (run: (http: ReturnType<typeof client>, server: TestServer) => Promise<void>) => {
    const server = await startTestServer();
    try {
      await run(client(server.baseUrl), server);
    } finally {
      await server.stop();
    }
  };

  it('a seller loads a product by barcode and a shopper scans it right away at that price', () =>
    withServer(async (http, server) => {
      const seller = await signUpMerchant(http);
      const store = await aStore(http, seller);
      const path = `${store.products}/by-barcode/${BARCODE}`;

      const created = await http.put(
        path,
        { name: 'Leche entera 1 L', priceCentavos: 2_650 },
        authorization(seller.token),
      );
      expect(created.status).toBe(201);
      const product = MerchantProductDto.parse(created.body);
      expect(product).toMatchObject({
        id: `${store.id}-bc-${BARCODE}`,
        name: 'Leche entera 1 L',
        pricing: 'unit',
        priceCentavos: 2_650,
        barcode: BARCODE,
        tax: null,
      });

      // Reading it back finds the same product.
      const read = await http.get(path, authorization(seller.token));
      expect(read.status).toBe(200);
      expect(MerchantProductDto.parse(read.body)).toEqual(product);

      // A shopper enters the store and scans the code: the cart line is the seller's product.
      const session = SessionDto.parse(
        (await http.post('/v1/sessions', { storeCode: store.entryCode })).body,
      );
      const cart = CartDto.parse(
        (await http.post(`/v1/sessions/${session.sessionId}/cart/items`, { barcode: BARCODE })).body,
      );
      expect(cart.lines).toEqual([
        expect.objectContaining({
          kind: 'unit',
          productId: product.id,
          name: 'Leche entera 1 L',
          unitPriceCentavos: 2_650,
          quantity: 1,
        }),
      ]);
      // The stored catalog is the shared source of truth, not a screen cache.
      expect((await server.repositories.catalog.findById(productId(product.id)))?.name).toBe(
        'Leche entera 1 L',
      );
    }));

  it('reprices an existing barcode without duplicating it or losing its tax data', () =>
    withServer(async (http, server) => {
      const seller = await signUpMerchant(http);
      const store = await aStore(http, seller);
      const path = `${store.products}/by-barcode/${BARCODE}`;

      const created = await http.put(
        path,
        { name: 'Leche entera 1 L', priceCentavos: 2_650 },
        authorization(seller.token),
      );
      expect(created.status).toBe(201);
      const product = MerchantProductDto.parse(created.body);

      // The merchant confirms the tax data the invoicing screen already collects.
      const tax = await http.put(`${store.products}/${product.id}/tax`, TAX, authorization(seller.token));
      expect(tax.status).toBe(200);

      const repriced = await http.put(
        path,
        { name: 'Leche entera light 1 L', priceCentavos: 2_990 },
        authorization(seller.token),
      );
      expect(repriced.status).toBe(200);
      const updated = MerchantProductDto.parse(repriced.body);
      expect(updated).toMatchObject({
        id: product.id,
        name: 'Leche entera light 1 L',
        priceCentavos: 2_990,
        tax: TAX,
      });
      expect(updated.taxConfirmedAt).not.toBeNull();

      // One product for the code, not two.
      expect(await server.repositories.catalog.listByStore(storeId(store.id))).toHaveLength(1);
    }));

  it('only the store owner may read or write; everyone else gets the documented refusal', () =>
    withServer(async (http, server) => {
      const seller = await signUpMerchant(http);
      const other = await signUpMerchant(http, { email: 'otra@example.com' });
      const store = await aStore(http, seller);
      const path = `${store.products}/by-barcode/${BARCODE}`;
      const body = { name: 'Leche entera 1 L', priceCentavos: 2_650 };

      const anonymous = await http.put(path, body);
      expect([anonymous.status, errorCode(anonymous.body)]).toEqual([401, 'unauthorized']);
      const anonymousGet = await http.get(path);
      expect([anonymousGet.status, errorCode(anonymousGet.body)]).toEqual([401, 'unauthorized']);

      const reviewer = await signUpReviewer(server);
      for (const response of [
        await http.put(path, body, authorization(reviewer.token)),
        await http.get(path, authorization(reviewer.token)),
      ]) {
        expect([response.status, errorCode(response.body)]).toEqual([403, 'forbidden']);
      }

      // Another merchant's store answers exactly like an unknown one.
      for (const response of [
        await http.put(path, body, authorization(other.token)),
        await http.get(path, authorization(other.token)),
      ]) {
        expect([response.status, errorCode(response.body)]).toEqual([404, 'store-not-found']);
      }
    }));

  it('removes a product, keeps it resolvable by id, and reactivates it when the barcode is loaded again', () =>
    withServer(async (http, server) => {
      const seller = await signUpMerchant(http);
      const store = await aStore(http, seller);
      const path = `${store.products}/by-barcode/${BARCODE}`;
      const auth = authorization(seller.token);

      const created = await http.put(path, { name: 'Leche entera 1 L', priceCentavos: 2_650 }, auth);
      expect(created.status).toBe(201);
      const product = MerchantProductDto.parse(created.body);

      const removed = await http.delete(path, auth);
      expect(removed.status).toBe(204);
      expect(removed.body).toBeNull();
      expect(removed.headers.get('cache-control')).toContain('no-store');

      // Scanning and listing no longer see it: the seller screen offers the create flow again.
      const read = await http.get(path, auth);
      expect([read.status, errorCode(read.body)]).toEqual([404, 'product-not-found']);
      const listed = MerchantProductListDto.parse((await http.get(store.products, auth)).body);
      expect(listed.products).toEqual([]);

      // History (past carts, receipts, metrics) still resolves the same product by id.
      const stored = await server.repositories.catalog.findById(productId(product.id));
      expect(stored?.removedAt).toBeInstanceOf(Date);

      // Loading the barcode again is a reactivation, not a second product: 200, not 201.
      const resaved = await http.put(path, { name: 'Leche entera light 1 L', priceCentavos: 2_790 }, auth);
      expect(resaved.status).toBe(200);
      expect(MerchantProductDto.parse(resaved.body)).toMatchObject({
        id: product.id,
        name: 'Leche entera light 1 L',
        priceCentavos: 2_790,
      });
      expect((await server.repositories.catalog.findById(productId(product.id)))?.removedAt).toBeUndefined();
      expect((await server.repositories.catalog.listByStore(storeId(store.id))).map((p) => p.id)).toEqual([
        product.id,
      ]);
    }));

  it('only the store owner may remove; everyone else gets the documented refusal', () =>
    withServer(async (http, server) => {
      const seller = await signUpMerchant(http);
      const other = await signUpMerchant(http, { email: 'otra@example.com' });
      const store = await aStore(http, seller);
      const path = `${store.products}/by-barcode/${BARCODE}`;
      const auth = authorization(seller.token);

      expect((await http.put(path, { name: 'Leche entera 1 L', priceCentavos: 2_650 }, auth)).status).toBe(
        201,
      );

      const anonymous = await http.delete(path);
      expect([anonymous.status, errorCode(anonymous.body)]).toEqual([401, 'unauthorized']);

      const reviewer = await signUpReviewer(server);
      const forbidden = await http.delete(path, authorization(reviewer.token));
      expect([forbidden.status, errorCode(forbidden.body)]).toEqual([403, 'forbidden']);

      // Another merchant's store answers exactly like an unknown one, and the product stays.
      const foreign = await http.delete(path, authorization(other.token));
      expect([foreign.status, errorCode(foreign.body)]).toEqual([404, 'store-not-found']);
      expect((await http.get(path, auth)).status).toBe(200);
    }));

  it('validates the barcode, the price and the name with the documented codes', () =>
    withServer(async (http) => {
      const seller = await signUpMerchant(http);
      const store = await aStore(http, seller);
      const auth = authorization(seller.token);
      const base = `${store.products}/by-barcode`;

      const invalidBarcode = await http.put(`${base}/123`, { name: 'Leche', priceCentavos: 2_650 }, auth);
      expect([invalidBarcode.status, errorCode(invalidBarcode.body)]).toEqual([422, 'invalid-barcode']);
      const invalidBarcodeGet = await http.get(`${base}/123`, auth);
      expect([invalidBarcodeGet.status, errorCode(invalidBarcodeGet.body)]).toEqual([422, 'invalid-barcode']);
      const invalidBarcodeDelete = await http.delete(`${base}/123`, auth);
      expect([invalidBarcodeDelete.status, errorCode(invalidBarcodeDelete.body)]).toEqual([
        422,
        'invalid-barcode',
      ]);

      for (const body of [
        { name: 'Leche', priceCentavos: 0 },
        { name: 'Leche', priceCentavos: 10_000_000 },
        { name: 'x'.repeat(81), priceCentavos: 2_650 },
        { name: '   ', priceCentavos: 2_650 },
      ]) {
        const response = await http.put(`${base}/${BARCODE}`, body, auth);
        expect([response.status, errorCode(response.body)]).toEqual([400, 'validation-failed']);
      }

      // A valid barcode nobody loaded yet is a 404 on read: the screen opens the create flow.
      const unknown = await http.get(`${base}/${BARCODES.ean8}`, auth);
      expect([unknown.status, errorCode(unknown.body)]).toEqual([404, 'product-not-found']);
      // Removing an unknown barcode is the same documented 404.
      const unknownDelete = await http.delete(`${base}/${BARCODES.ean8}`, auth);
      expect([unknownDelete.status, errorCode(unknownDelete.body)]).toEqual([404, 'product-not-found']);
    }));
});
