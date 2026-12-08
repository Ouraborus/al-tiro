import { NeedsReviewPaymentsDto } from '@al-tiro/contracts';
import { Checkout, checkoutId, sessionId, type StoreId } from '@al-tiro/domain';
import { DEMO_STORE, OTHER_STORE, aRequestedCheckout } from '@al-tiro/testing';
import { describe, expect, it } from 'vitest';
import { client, errorCode, startTestServer, type TestServer } from './support.js';
import { reviewerHeaders, signUpReviewer } from './reviewer.js';

const PATH = '/v1/staff/payments/needs-review';

const marked = (id: string, store: StoreId, reason: string, recordedAt: Date): Checkout => {
  const base = aRequestedCheckout().toSnapshot();
  return Checkout.restore({
    ...base,
    id: checkoutId(id),
    sessionId: sessionId(`session-${id}`),
    storeId: store,
    needsReview: { reason, outcome: 'paid', recordedAt },
  });
};

const withServer = async (run: (http: ReturnType<typeof client>, server: TestServer) => Promise<void>) => {
  const server = await startTestServer();
  try {
    await run(client(server.baseUrl), server);
  } finally {
    await server.stop();
  }
};

describe('GET /v1/staff/payments/needs-review (#180)', () => {
  it('requires a staff credential', { timeout: 20_000 }, () =>
    withServer(async (http) => {
      const response = await http.get(PATH);
      expect([response.status, errorCode(response.body)]).toEqual([401, 'unauthorized']);
    }),
  );

  it(
    'lists the store’s unresolved payments, oldest first, with integer centavos and age',
    { timeout: 20_000 },
    () =>
      withServer(async (http, server) => {
        await server.repositories.checkouts.save(
          marked('co-new', DEMO_STORE, 'invalid-transition', new Date('2026-12-01T11:30:00.000Z')),
        );
        await server.repositories.checkouts.save(
          marked('co-old', DEMO_STORE, 'amount-mismatch', new Date('2026-12-01T11:00:00.000Z')),
        );
        // Another store's payment must never be visible to this store's staff.
        await server.repositories.checkouts.save(
          marked('co-other', OTHER_STORE, 'amount-mismatch', new Date('2026-12-01T11:10:00.000Z')),
        );

        const reviewer = await signUpReviewer(server);
        const response = await http.get(PATH, reviewerHeaders(reviewer));
        expect(response.status).toBe(200);

        const body = NeedsReviewPaymentsDto.parse(response.body);
        expect(body.storeId).toBe('store-demo');
        expect(body.count).toBe(2);
        expect(body.payments.map((payment) => payment.checkoutId)).toEqual(['co-old', 'co-new']);
        expect(body.payments[0]).toEqual({
          checkoutId: 'co-old',
          sessionId: 'session-co-old',
          totalCentavos: 5_300,
          checkoutStatus: 'requested',
          outcome: 'paid',
          reason: 'amount-mismatch',
          detectedAt: '2026-12-01T11:00:00.000Z',
          ageMinutes: 60,
        });
        // The endpoint reports the problem, never the shopper: no emails or names in the payload.
        expect(JSON.stringify(body)).not.toContain('@');
        expect(JSON.stringify(body)).not.toContain('Katia');
      }),
  );

  it('answers an empty list when nothing needs review', { timeout: 20_000 }, () =>
    withServer(async (http, server) => {
      const reviewer = await signUpReviewer(server);
      const response = await http.get(PATH, reviewerHeaders(reviewer));
      expect(NeedsReviewPaymentsDto.parse(response.body)).toEqual({
        storeId: 'store-demo',
        count: 0,
        payments: [],
      });
    }),
  );
});
