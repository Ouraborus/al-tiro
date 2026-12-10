import { Store, storeId, paymentAccount } from '@al-tiro/domain';
import { describe, expect, it } from 'vitest';
import { authorization, client, signUpMerchant, startTestServer } from './support.js';

/** The public directory never exposes tenant-only data, whatever the store. */
const TENANT_ONLY_FIELDS = ['id', 'merchantId', 'paymentAccount', 'owner', 'email'];

describe('buyer store directory (#341)', () => {
  it('lists the seeded demo stores and the store a merchant registered at /alta', async () => {
    const server = await startTestServer();
    try {
      const http = client(server.baseUrl);
      const merchant = await signUpMerchant(http);
      const registered = await http.post(
        '/v1/stores',
        { name: 'Abarrotes La Esquina' },
        authorization(merchant.token),
      );
      expect(registered.status).toBe(200);
      const entryCode = (registered.body as { entryCode: string }).entryCode;

      const { status, body } = await http.get('/v1/stores/directory');
      expect(status).toBe(200);

      const stores = (body as { stores: { name: string; entryCode: string; paymentMode: string }[] }).stores;
      expect(stores.map((store) => store.entryCode)).toEqual(
        expect.arrayContaining(['demo', 'katia', entryCode]),
      );
      // Sorted by name, the way the PWA renders it.
      expect(stores.map((store) => store.name)).toEqual(
        [...stores.map((store) => store.name)].sort((a, b) => a.localeCompare(b, 'es')),
      );
      // A merchant's store is public now: its name and QR code, nothing else.
      expect(stores.find((store) => store.entryCode === entryCode)).toEqual({
        name: 'Abarrotes La Esquina',
        entryCode,
        paymentMode: 'demo',
      });
      for (const store of stores) {
        for (const field of TENANT_ONLY_FIELDS) expect(store).not.toHaveProperty(field);
      }
    } finally {
      await server.stop();
    }
  });

  it('leaves out a store whose payment account is suspended', async () => {
    const server = await startTestServer();
    try {
      const http = client(server.baseUrl);
      const merchant = await signUpMerchant(http);
      const registered = await http.post(
        '/v1/stores',
        { name: 'Abarrotes Suspendidos' },
        authorization(merchant.token),
      );
      const entryCode = (registered.body as { entryCode: string }).entryCode;

      const store = await server.repositories.stores.findByEntryCode(entryCode);
      if (!store) throw new Error('registered store was not saved');
      const account = paymentAccount({
        provider: 'pey',
        apiKeyId: 'key-suspended',
        secretRef: `store/${store.id}/pey`,
        connectedAt: server.clock.now(),
      });
      if (!account.ok) throw new Error(account.error);
      await server.repositories.stores.save(
        store.connectPaymentAccount(account.value).suspend('account-error', server.clock.now()),
      );

      const listed = await http.get('/v1/stores/directory');
      const stores = (listed.body as { stores: { entryCode: string }[] }).stores;
      expect(stores.map((store) => store.entryCode)).not.toContain(entryCode);
      expect(listed.status).toBe(200);
    } finally {
      await server.stop();
    }
  });

  it('caps the directory at 200 stores and documents that it has no pagination yet', async () => {
    const server = await startTestServer();
    try {
      // One store per name: the fixtures plus enough to overflow the cap.
      for (let i = 0; i < 205; i++) {
        const id = `store-cap-${String(i).padStart(3, '0')}`;
        await server.repositories.stores.save(
          Store.restore({
            id: storeId(id),
            name: `Tienda ${String(i).padStart(3, '0')}`,
            branch: null,
            entryCode: `tienda-${String(i).padStart(3, '0')}`,
            paymentMode: 'demo',
            createdAt: new Date(0),
          }),
        );
      }

      const { status, body } = await client(server.baseUrl).get('/v1/stores/directory');
      expect(status).toBe(200);
      expect((body as { stores: unknown[] }).stores).toHaveLength(200);
    } finally {
      await server.stop();
    }
  });
});
