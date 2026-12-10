import { AdminAccountsDto, MerchantSessionDto } from '@al-tiro/contracts';
import { describe, expect, it } from 'vitest';
import { authorization, client, errorCode, startTestServer, type TestServer } from './support.js';

/** The published demonstration password of every seeded account (docs/OPERATIONS.md). */
const DEMO_PASSWORD = 'al-tiro-demo';
const DEMO_SELLER_EMAIL = 'demo@al-tiro.mx';
const DEMO_REVIEWER_EMAIL = 'revisor@al-tiro.mx';
const DEMO_BUYER_EMAIL = 'comprador@al-tiro.mx';
const DEMO_ADMIN_EMAIL = 'admin@al-tiro.mx';

type HttpClient = ReturnType<typeof client>;

/** Starts the real app with the demonstration dataset (#108) so the demo accounts exist. */
const withDemoServer = async (run: (server: TestServer, http: HttpClient) => Promise<void>) => {
  const server = await startTestServer({ SEED_DEMO_SALES: 'true' });
  try {
    await run(server, client(server.baseUrl));
  } finally {
    await server.stop();
  }
};

/** Signs a seeded account in through the unified login and returns its bearer token. */
const signIn = async (http: HttpClient, email: string): Promise<string> => {
  const response = await http.post('/v1/merchant/sessions', {
    email,
    password: DEMO_PASSWORD,
  });
  expect(response.status, `sign-in for ${email}`).toBe(200);
  return MerchantSessionDto.parse(response.body).token;
};

/** Every key of a JSON value, at any depth: the schema test uses it to prove none is secret. */
const allKeys = (value: unknown): string[] => {
  if (Array.isArray(value)) return value.flatMap(allKeys);
  if (value !== null && typeof value === 'object') {
    return Object.entries(value).flatMap(([key, child]) => [key, ...allKeys(child)]);
  }
  return [];
};

describe('GET /v1/admin/accounts (#344)', () => {
  it('shows every seller with its stores and every reviewer with employer and assigned stores', () =>
    withDemoServer(async (server, http) => {
      const admin = await signIn(http, DEMO_ADMIN_EMAIL);

      const response = await http.get('/v1/admin/accounts', authorization(admin));
      expect(response.status).toBe(200);
      const accounts = AdminAccountsDto.parse(response.body);

      // The fictional demo seller owns the seeded store, exactly as the dashboard shows it.
      const seller = accounts.sellers.find((account) => account.id === 'merchant-demo');
      expect(seller).toMatchObject({
        name: 'Comercio de demostración',
        email: DEMO_SELLER_EMAIL,
      });
      expect(seller?.createdAt).toEqual(expect.any(String));
      expect(seller?.stores).toEqual([
        {
          id: 'store-demo',
          name: 'Súper Al Tiro Demo',
          entryCode: 'demo',
          suspended: false,
          paymentMode: 'demo',
        },
      ]);

      // The demo reviewer is staff of that seller and verifies in the one assigned store.
      const reviewer = accounts.reviewers.find((account) => account.id === 'merchant-demo-reviewer');
      expect(reviewer).toMatchObject({
        name: 'Revisor de demostración',
        email: DEMO_REVIEWER_EMAIL,
        employerId: 'merchant-demo',
        disabled: false,
      });
      expect(reviewer?.stores).toEqual([{ id: 'store-demo', name: 'Súper Al Tiro Demo' }]);

      // Buyers are a count, never a list: their visits are shopper data (#344).
      expect(accounts.buyers.count).toBeGreaterThanOrEqual(1);

      // The admin and the buyer are not mistaken for sellers or reviewers.
      expect(accounts.sellers.map((account) => account.id)).not.toContain('merchant-demo-admin');
      expect(accounts.reviewers.map((account) => account.id)).not.toContain('merchant-demo-buyer');
    }));

  it('lists a seller registered at /alta with its own stores and the reviewers it created', () =>
    withDemoServer(async (_server, http) => {
      const admin = await signIn(http, DEMO_ADMIN_EMAIL);
      const signedUp = await http.post('/v1/merchant/accounts', {
        name: 'Vendedora Real',
        email: 'vendedora-real@example.com',
        password: 'contrasena-segura',
        role: 'seller',
      });
      expect(signedUp.status).toBe(200);
      const sellerSession = MerchantSessionDto.parse(signedUp.body);
      const created = await http.post(
        '/v1/stores',
        { name: 'Abarrotes de la Vendedora' },
        authorization(sellerSession.token),
      );
      expect(created.status).toBe(200);
      const store = created.body as { id: string };

      const reviewerResponse = await http.post(
        '/v1/merchant/staff',
        {
          name: 'Revisor de la Vendedora',
          email: 'revisor-real@example.com',
          temporaryPassword: 'temporal-segura',
          storeIds: [store.id],
        },
        authorization(sellerSession.token),
      );
      expect(reviewerResponse.status).toBe(201);
      const reviewer = reviewerResponse.body as { id: string };

      const response = await http.get('/v1/admin/accounts', authorization(admin));
      const accounts = AdminAccountsDto.parse(response.body);

      const seller = accounts.sellers.find((account) => account.id === sellerSession.merchant.id);
      // The admin password is public for the judges (#359): a real contact is masked, never shown.
      expect(seller).toMatchObject({ name: 'Vendedora R.', email: 'v•••@example.com' });
      expect(JSON.stringify(accounts)).not.toContain('vendedora-real@example.com');
      expect(JSON.stringify(accounts)).not.toContain('revisor-real@example.com');
      expect(seller?.stores).toEqual([
        expect.objectContaining({ id: store.id, name: 'Abarrotes de la Vendedora' }),
      ]);
      const listedReviewer = accounts.reviewers.find((account) => account.id === reviewer.id);
      expect(listedReviewer).toMatchObject({
        name: 'Revisor D.',
        email: 'r•••@example.com',
        employerId: sellerSession.merchant.id,
        disabled: false,
        stores: [{ id: store.id, name: 'Abarrotes de la Vendedora' }],
      });
    }));

  it('refuses sellers, reviewers and buyers with 403 and anonymous callers with 401', () =>
    withDemoServer(async (_server, http) => {
      // No credential: the endpoint is as unreachable as every other admin read.
      const anonymous = await http.get('/v1/admin/accounts');
      expect([anonymous.status, errorCode(anonymous.body)]).toEqual([401, 'unauthorized']);

      for (const email of [DEMO_SELLER_EMAIL, DEMO_REVIEWER_EMAIL, DEMO_BUYER_EMAIL]) {
        const token = await signIn(http, email);
        const forbidden = await http.get('/v1/admin/accounts', authorization(token));
        expect([forbidden.status, errorCode(forbidden.body)], email).toEqual([403, 'forbidden']);
      }
    }));

  it('validates against the contract and never returns password, token or provider-secret fields', () =>
    withDemoServer(async (_server, http) => {
      const admin = await signIn(http, DEMO_ADMIN_EMAIL);
      const response = await http.get('/v1/admin/accounts', authorization(admin));
      expect(response.status).toBe(200);

      const accounts = AdminAccountsDto.parse(response.body);
      // The payload is exactly the three groups the design names, and nothing else.
      expect(Object.keys(accounts).sort()).toEqual(['buyers', 'reviewers', 'sellers']);

      const sellerKeys = Object.keys(accounts.sellers[0] ?? {}).sort();
      expect(sellerKeys).toEqual(['createdAt', 'email', 'id', 'name', 'stores']);
      const sellerStoreKeys = Object.keys(
        accounts.sellers.flatMap((seller) => seller.stores)[0] ?? {},
      ).sort();
      expect(sellerStoreKeys).toEqual(['entryCode', 'id', 'name', 'paymentMode', 'suspended']);
      const reviewerKeys = Object.keys(accounts.reviewers[0] ?? {}).sort();
      expect(reviewerKeys).toEqual(['disabled', 'email', 'employerId', 'id', 'name', 'stores']);
      const reviewerStoreKeys = Object.keys(
        accounts.reviewers.flatMap((reviewer) => reviewer.stores)[0] ?? {},
      ).sort();
      expect(reviewerStoreKeys).toEqual(['id', 'name']);

      // No key anywhere names a credential, a session or a pey secret.
      const secretKey = /pass(word)?|hash|salt|token|secret|api-?key|whsec|cookie/i;
      expect(allKeys(response.body).filter((key) => secretKey.test(key))).toEqual([]);

      // And no value leaks the published demo password or the admin's own session token.
      const serialized = JSON.stringify(response.body);
      expect(serialized).not.toContain(DEMO_PASSWORD);
      expect(serialized).not.toContain(admin);
    }));
});
