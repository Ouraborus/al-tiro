import {
  AdminOverviewDto,
  AuditSummaryDto,
  MerchantSessionDto,
  MerchantStoresResponse,
  SessionDto,
  StaffStoresDto,
  StoreProfileDto,
} from '@al-tiro/contracts';
import { Merchant, merchantId, sessionId, storeId, type AccountRole } from '@al-tiro/domain';
import { describe, expect, it } from 'vitest';
import { authorization, client, errorCode, startTestServer, type TestServer } from './support.js';

const PASSWORD = 'contrasena-segura';

/** The demo fixture every test server seeds, and the store a reviewer is provisioned for. */
const DEMO_STORE_ID = 'store-demo';
const DEMO_STORE_NAME = 'Súper Al Tiro Demo';

/** The sign-up endpoint opens a session and answers `200` (it is the historical contract). */
const SIGN_UP_STATUS = 200;

/** A unique, valid email per account: every test server starts with an empty account table. */
let emailSequence = 0;
const nextEmail = (): string => {
  emailSequence += 1;
  return `cuenta-${emailSequence}@example.com`;
};

interface TestAccount {
  readonly token: string;
  readonly merchantId: string;
  readonly role: AccountRole;
  readonly storeId: string | null;
}

type HttpClient = ReturnType<typeof client>;

/** Creates an account through the real sign-up endpoint and returns its live session. */
const signUpAccount = async (http: HttpClient, role?: AccountRole): Promise<TestAccount> => {
  const response = await http.post('/v1/merchant/accounts', {
    name: 'Cuenta de prueba',
    email: nextEmail(),
    password: PASSWORD,
    ...(role === undefined ? {} : { role }),
  });
  if (response.status !== SIGN_UP_STATUS) {
    throw new Error(`sign-up failed (${response.status}): ${JSON.stringify(response.body)}`);
  }
  const session = MerchantSessionDto.parse(response.body);
  return {
    token: session.token,
    merchantId: session.merchant.id,
    role: session.merchant.role,
    storeId: session.merchant.storeId,
  };
};

/**
 * Provisions a reviewer or an admin the way the operator does. Self sign-up deliberately refuses
 * those roles, so the account is created as a seller and the stored role is changed through the
 * domain + repository, exactly what an operator provisioning step does (ADR-0020).
 *
 * The account keeps the session it signed up with: every authenticated request re-reads the
 * stored account, so the role takes effect on the next request without a new credential.
 */
const provision = async (
  server: TestServer,
  account: TestAccount,
  role: AccountRole,
  at?: string,
): Promise<void> => {
  const stored = await server.repositories.merchants.findById(merchantId(account.merchantId));
  if (stored === null) throw new Error(`account ${account.merchantId} was not persisted`);
  // #336: a reviewer is staff of a seller; its stores are assignments.
  const employerId = merchantId('merchant-employer');
  const updated = Merchant.register({
    id: stored.id,
    name: stored.name,
    email: stored.email,
    password: stored.password,
    role,
    ...(role === 'reviewer' ? { employerId } : {}),
    now: stored.createdAt,
  });
  if (!updated.ok) throw new Error(`could not provision a ${role}: ${updated.error}`);
  await server.repositories.merchants.save(updated.value);
  if (role === 'reviewer' && at !== undefined) {
    await server.repositories.reviewerAssignments.replace(
      updated.value.id,
      [storeId(at)],
      employerId,
      stored.createdAt,
    );
  }
};

describe('account roles across the API (ADR-0020)', () => {
  let server: TestServer;
  const api = (): HttpClient => client(server.baseUrl);

  const withServer = async (run: (http: HttpClient) => Promise<void>): Promise<void> => {
    server = await startTestServer();
    try {
      await run(api());
    } finally {
      await server.stop();
    }
  };

  it('signs a buyer and a seller up with the role each chose, and keeps seller as the default', () =>
    withServer(async (http) => {
      const buyerResponse = await http.post('/v1/merchant/accounts', {
        name: 'Compradora',
        email: nextEmail(),
        password: PASSWORD,
        role: 'buyer',
      });
      expect(buyerResponse.status).toBe(SIGN_UP_STATUS);
      expect(MerchantSessionDto.parse(buyerResponse.body).merchant).toMatchObject({
        role: 'buyer',
        storeId: null,
      });

      const sellerResponse = await http.post('/v1/merchant/accounts', {
        name: 'Vendedora',
        email: nextEmail(),
        password: PASSWORD,
        role: 'seller',
      });
      expect(sellerResponse.status).toBe(SIGN_UP_STATUS);
      expect(MerchantSessionDto.parse(sellerResponse.body).merchant).toMatchObject({
        role: 'seller',
        storeId: null,
      });

      // No role at all: an older client keeps creating the store owner it always created.
      const legacyResponse = await http.post('/v1/merchant/accounts', {
        name: 'Cuenta antigua',
        email: nextEmail(),
        password: PASSWORD,
      });
      expect(legacyResponse.status).toBe(SIGN_UP_STATUS);
      expect(MerchantSessionDto.parse(legacyResponse.body).merchant).toMatchObject({
        role: 'seller',
        storeId: null,
      });
    }));

  it('refuses reviewer and admin as self sign-up roles: they are provisioned, not claimed', () =>
    withServer(async (http) => {
      for (const role of ['reviewer', 'admin'] as const) {
        const response = await http.post('/v1/merchant/accounts', {
          name: 'Intento de escalada',
          email: nextEmail(),
          password: PASSWORD,
          role,
        });
        expect([response.status, errorCode(response.body)]).toEqual([400, 'validation-failed']);
      }
    }));

  it('keeps a buyer out of the seller store surfaces, and lets a seller use them', () =>
    withServer(async (http) => {
      const buyer = await signUpAccount(http, 'buyer');
      const seller = await signUpAccount(http, 'seller');

      const buyerList = await http.get('/v1/merchant/stores', authorization(buyer.token));
      const buyerCreate = await http.post(
        '/v1/stores',
        { name: 'Abarrotes Norte' },
        authorization(buyer.token),
      );
      for (const response of [buyerList, buyerCreate]) {
        expect([response.status, errorCode(response.body)]).toEqual([403, 'forbidden']);
      }

      const sellerList = await http.get('/v1/merchant/stores', authorization(seller.token));
      expect(sellerList.status).toBe(200);
      expect(MerchantStoresResponse.parse(sellerList.body)).toEqual({
        stores: [],
        catalogTemplate: { entryCode: 'demo' },
      });

      const sellerCreate = await http.post(
        '/v1/stores',
        { name: 'Abarrotes Norte' },
        authorization(seller.token),
      );
      expect(sellerCreate.status).toBe(200);
      expect(sellerCreate.body).toMatchObject({ name: 'Abarrotes Norte' });
    }));

  it('lets a reviewer verify, a seller verify at its own stores, and still refuses buyers and admins', () =>
    withServer(async (http) => {
      const reviewerAccount = await signUpAccount(http, 'seller');
      await provision(server, reviewerAccount, 'reviewer', DEMO_STORE_ID);
      const seller = await signUpAccount(http, 'seller');
      const created = await http.post(
        '/v1/stores',
        { name: 'Abarrotes del Vendedor' },
        authorization(seller.token),
      );
      expect(created.status).toBe(200);
      const sellerStore = StoreProfileDto.parse(created.body);
      const buyer = await signUpAccount(http, 'buyer');
      const adminAccount = await signUpAccount(http, 'seller');
      await provision(server, adminAccount, 'admin');

      const staffSession = await http.get('/v1/staff/session', authorization(reviewerAccount.token));
      expect(staffSession.status).toBe(200);
      expect(StaffStoresDto.parse(staffSession.body)).toEqual({
        stores: [{ id: DEMO_STORE_ID, name: DEMO_STORE_NAME }],
      });

      const checks = await http.get('/v1/staff/checks', authorization(reviewerAccount.token));
      expect(checks.status).toBe(200);
      expect(AuditSummaryDto.parse(checks.body)).toEqual({ checks: 0, mismatches: 0 });

      // A seller is staff of its own stores (#337): the same staff session the reviewer has.
      const sellerSession = await http.get('/v1/staff/session', authorization(seller.token));
      expect(sellerSession.status).toBe(200);
      expect(StaffStoresDto.parse(sellerSession.body)).toEqual({
        stores: [{ id: sellerStore.id, name: 'Abarrotes del Vendedor' }],
      });

      // Buyers and admins are not staff: a valid session, same answer as no credential.
      for (const account of [buyer, adminAccount]) {
        const session = await http.get('/v1/staff/session', authorization(account.token));
        const storeChecks = await http.get('/v1/staff/checks', authorization(account.token));
        for (const response of [session, storeChecks]) {
          expect([response.status, errorCode(response.body)]).toEqual([401, 'unauthorized']);
        }
      }
    }));

  it('gives the admin the platform overview and refuses sellers, buyers and anonymous callers', () =>
    withServer(async (http) => {
      const adminAccount = await signUpAccount(http, 'seller');
      await provision(server, adminAccount, 'admin');
      const seller = await signUpAccount(http, 'seller');
      const buyer = await signUpAccount(http, 'buyer');

      const anonymous = await http.get('/v1/admin/overview');
      expect([anonymous.status, errorCode(anonymous.body)]).toEqual([401, 'unauthorized']);

      for (const account of [seller, buyer]) {
        const forbidden = await http.get('/v1/admin/overview', authorization(account.token));
        expect([forbidden.status, errorCode(forbidden.body)]).toEqual([403, 'forbidden']);
      }

      const overviewResponse = await http.get('/v1/admin/overview', authorization(adminAccount.token));
      expect(overviewResponse.status).toBe(200);
      const overview = AdminOverviewDto.parse(overviewResponse.body);
      // The totals are derived from the same rows the panel lists: no drift between both halves.
      expect(overview.totals.stores).toBe(overview.stores.length);
      expect(overview.stores.map((store) => store.id)).toEqual(
        expect.arrayContaining([DEMO_STORE_ID, 'store-katia']),
      );
      // The boot fixtures are nobody's: no seller owns them.
      expect(overview.stores.every((store) => store.owner === null)).toBe(true);
      expect(overview.totals.accounts).toEqual({ sellers: 1, buyers: 1, reviewers: 0, admins: 1 });

      // Every total is exactly the sum of the rows below it, split real/demonstration (#300).
      const sum = (pick: (store: (typeof overview.stores)[number]) => number) =>
        overview.stores.reduce((total, store) => total + pick(store), 0);
      const split = (kind: 'real' | 'demonstration') => ({
        salesCentavos:
          kind === 'real'
            ? sum((store) => (store.demoData || store.paymentMode === 'demo' ? 0 : store.salesCentavos))
            : sum((store) => (store.demoData || store.paymentMode === 'demo' ? store.salesCentavos : 0)),
      });
      expect(overview.totals.real.salesCentavos).toBe(split('real').salesCentavos);
      expect(overview.totals.demonstration.salesCentavos).toBe(split('demonstration').salesCentavos);
      expect(overview.totals.real.transactions + overview.totals.demonstration.transactions).toBe(
        sum((store) => store.transactions),
      );
      expect(overview.totals.real.checks.total + overview.totals.demonstration.checks.total).toBe(
        sum((store) => store.checks.total),
      );

      // An empty or inverted window is a client error, not an internal one.
      for (const [from, to] of [
        ['2026-12-02T00:00:00.000Z', '2026-12-01T00:00:00.000Z'],
        ['2026-12-02T00:00:00.000Z', '2026-12-02T00:00:00.000Z'],
      ] as const) {
        const invalidWindow = await http.get(
          `/v1/admin/overview?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
          authorization(adminAccount.token),
        );
        expect([invalidWindow.status, errorCode(invalidWindow.body)]).toEqual([400, 'validation-failed']);
      }
    }));

  it('never publishes a real seller contact to the admin overview (#300)', () =>
    withServer(async (http) => {
      const adminAccount = await signUpAccount(http, 'seller');
      await provision(server, adminAccount, 'admin');

      const realEmail = 'real-seller@example.com';
      const signUp = await http.post('/v1/merchant/accounts', {
        name: 'Real Vendedora',
        email: realEmail,
        password: PASSWORD,
        role: 'seller',
      });
      const real = MerchantSessionDto.parse(signUp.body);
      const created = await http.post('/v1/stores', { name: 'Tienda Privada' }, authorization(real.token));
      expect(created.status).toBe(200);

      const response = await http.get('/v1/admin/overview', authorization(adminAccount.token));
      expect(response.status).toBe(200);
      // Neither the full email nor the full name is reachable with the published admin login.
      expect(JSON.stringify(response.body)).not.toContain(realEmail);
      expect(JSON.stringify(response.body)).not.toContain('Real Vendedora');

      const overview = AdminOverviewDto.parse(response.body);
      const row = overview.stores.find((store) => store.name === 'Tienda Privada');
      expect(row?.owner).toEqual({
        id: real.merchant.id,
        name: 'Real V.',
        email: 'r•••@example.com',
      });
    }));

  it('stamps the buyer account on a shopping session, and leaves an anonymous visit unowned', () =>
    withServer(async (http) => {
      const buyer = await signUpAccount(http, 'buyer');

      const ownedResponse = await http.post(
        '/v1/sessions',
        { storeCode: 'demo' },
        authorization(buyer.token),
      );
      expect(ownedResponse.status).toBe(201);
      const owned = SessionDto.parse(ownedResponse.body);
      const storedOwned = await server.repositories.sessions.findById(sessionId(owned.sessionId));
      expect(storedOwned?.buyerAccountId).toBe(merchantId(buyer.merchantId));

      // The API still serves clients that start a visit without an account.
      const anonymousResponse = await http.post('/v1/sessions', { storeCode: 'demo' });
      expect(anonymousResponse.status).toBe(201);
      const anonymous = SessionDto.parse(anonymousResponse.body);
      const storedAnonymous = await server.repositories.sessions.findById(sessionId(anonymous.sessionId));
      expect(storedAnonymous?.buyerAccountId).toBeNull();

      // A seller session is a valid account but not a buyer: it cannot claim a visit.
      const seller = await signUpAccount(http, 'seller');
      const refused = await http.post('/v1/sessions', { storeCode: 'demo' }, authorization(seller.token));
      expect([refused.status, errorCode(refused.body)]).toEqual([403, 'forbidden']);
    }));
});
