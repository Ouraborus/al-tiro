import { MerchantProductDto, MerchantProductListDto } from '@al-tiro/contracts';
import { aUnitProduct, aWeighedProduct } from '@al-tiro/testing';
import { storeId as storeIdOf } from '@al-tiro/domain';
import { describe, expect, it } from 'vitest';
import {
  authorization,
  client,
  errorCode,
  signUpMerchant,
  startTestServer,
  type SignedUpMerchant,
  type TestServer,
} from './support.js';

const TAX = { productKey: '50202306', unitKey: 'H87', iva: 'rate-16' } as const;

describe('merchant product tax data over HTTP (#135)', () => {
  const withServer = async (run: (http: ReturnType<typeof client>, server: TestServer) => Promise<void>) => {
    const server = await startTestServer();
    try {
      await run(client(server.baseUrl), server);
    } finally {
      await server.stop();
    }
  };

  const createStore = async (http: ReturnType<typeof client>, merchant: SignedUpMerchant, name: string) => {
    const response = await http.post('/v1/stores', { name }, authorization(merchant.token));
    if (response.status !== 200) throw new Error(`store creation failed: ${JSON.stringify(response.body)}`);
    return (response.body as { id: string }).id;
  };

  const seed = async (server: TestServer, store: string, suffix: string) => {
    const milk = aUnitProduct({ id: `milk-${suffix}`, store: storeIdOf(store) });
    const tomato = aWeighedProduct({ id: `tomato-${suffix}`, store: storeIdOf(store) });
    await server.repositories.catalog.save(milk);
    await server.repositories.catalog.save(tomato);
    return { milk, tomato };
  };

  it('lists products, filters the ones missing tax data, and records the confirmation', async () => {
    await withServer(async (http, server) => {
      const merchant = await signUpMerchant(http);
      const store = await createStore(http, merchant, 'Abarrotes de Katia');
      const { milk, tomato } = await seed(server, store, 'k');
      const path = `/v1/merchant/stores/${store}/products`;

      const all = MerchantProductListDto.parse((await http.get(path, authorization(merchant.token))).body);
      expect(all.missingTax).toBe(2);
      expect(all.products.map((p) => p.id).sort()).toEqual([milk.id, tomato.id].sort());
      expect(all.products.find((p) => p.id === tomato.id)).toMatchObject({
        pricing: 'weighted',
        priceCentavos: 3_290,
        itemCode: '00042',
        barcode: null,
        tax: null,
        taxConfirmedAt: null,
      });

      const confirmed = await http.put(`${path}/${milk.id}/tax`, TAX, authorization(merchant.token));
      expect(confirmed.status).toBe(200);
      expect(MerchantProductDto.parse(confirmed.body)).toMatchObject({
        id: milk.id,
        tax: TAX,
        taxConfirmedAt: server.clock.now().toISOString(),
      });
      const stored = await server.repositories.catalog.findById(milk.id);
      expect(stored?.taxConfirmation?.by).toBe(merchant.merchantId);

      const missing = MerchantProductListDto.parse(
        (await http.get(`${path}?missingTax=true`, authorization(merchant.token))).body,
      );
      expect(missing.products.map((p) => p.id)).toEqual([tomato.id]);
      expect(missing.missingTax).toBe(1);
    });
  });

  it('validates tax data and hides other merchants stores and other stores products', async () => {
    await withServer(async (http, server) => {
      const owner = await signUpMerchant(http);
      const intruder = await signUpMerchant(http, { email: 'otro@example.com' });
      const store = await createStore(http, owner, 'Abarrotes de Katia');
      const otherStore = await createStore(http, owner, 'Segunda sucursal');
      const { milk } = await seed(server, store, 'k');
      const { milk: otherMilk } = await seed(server, otherStore, 'o');
      const path = `/v1/merchant/stores/${store}/products`;

      const badKey = await http.put(
        `${path}/${milk.id}/tax`,
        { ...TAX, productKey: '123' },
        authorization(owner.token),
      );
      expect([badKey.status, errorCode(badKey.body)]).toEqual([400, 'validation-failed']);
      const badIva = await http.put(
        `${path}/${milk.id}/tax`,
        { ...TAX, iva: 'rate-8' },
        authorization(owner.token),
      );
      expect([badIva.status, errorCode(badIva.body)]).toEqual([400, 'validation-failed']);
      const badQuery = await http.get(`${path}?missingTax=yes`, authorization(owner.token));
      expect([badQuery.status, errorCode(badQuery.body)]).toEqual([400, 'validation-failed']);

      // A product of the owner's other store, through this store's path.
      const crossStore = await http.put(`${path}/${otherMilk.id}/tax`, TAX, authorization(owner.token));
      expect([crossStore.status, errorCode(crossStore.body)]).toEqual([404, 'product-not-found']);
      const unknown = await http.put(`${path}/nope/tax`, TAX, authorization(owner.token));
      expect([unknown.status, errorCode(unknown.body)]).toEqual([404, 'product-not-found']);

      const foreignList = await http.get(path, authorization(intruder.token));
      expect([foreignList.status, errorCode(foreignList.body)]).toEqual([404, 'store-not-found']);
      const foreignPut = await http.put(`${path}/${milk.id}/tax`, TAX, authorization(intruder.token));
      expect([foreignPut.status, errorCode(foreignPut.body)]).toEqual([404, 'store-not-found']);
      expect((await server.repositories.catalog.findById(milk.id))?.tax).toBeUndefined();
    });
  });
});
