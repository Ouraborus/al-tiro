import {
  Checkout,
  EntryCode,
  Money,
  Store,
  cartId,
  checkoutId,
  sessionId,
  err,
  ok,
  paymentAccount,
  paymentRequestId,
  type PaymentRequestId,
} from '@al-tiro/domain';
import {
  DEMO_STORE,
  FixedClock,
  SequentialIds,
  StaticPaymentGatewayResolver,
  aLockedCart,
  aRequestedCheckout,
} from '@al-tiro/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { InMemoryOperationCounters } from '../../../src/adapters/observability/in-memory-operation-counters.js';
import {
  AllowAllLivePayments,
  AllowlistLivePayments,
} from '../../../src/adapters/payments/live-payments-policies.js';
import { PeyCodiGateway } from '../../../src/adapters/payments/pey-codi-gateway.js';
import { StoreAwarePaymentGatewayResolver } from '../../../src/adapters/payments/store-aware-payment-gateway-resolver.js';
import type { LivePaymentsPolicy } from '../../../src/application/ports/live-payments-policy.js';
import { inMemoryRepositories } from '../../../src/adapters/persistence/in-memory/in-memory-repositories.js';
import type { Logger } from '../../../src/application/ports/logger.js';
import type {
  PaymentGateway,
  PaymentStatusQuery,
  PaymentStatusSnapshot,
} from '../../../src/application/ports/payment-gateway.js';
import type { PaymentGatewayResolver } from '../../../src/application/ports/payment-gateway-resolver.js';
import type { Repositories } from '../../../src/application/ports/repositories/index.js';
import { PaymentSettlement } from '../../../src/application/services/payment-settlement.js';
import {
  LATE_PAYMENT_GRACE_MS,
  ReconcilePayments,
} from '../../../src/application/use-cases/payments/reconcile-payments.js';

const noop = () => undefined;
const silent: Logger = { info: noop, warn: noop, error: noop };

/** 2026-12-01T12:10:00Z: later than the requested-checkout delay and the grace window edge. */
const NOW = new Date('2026-12-01T12:10:00.000Z');

/** A checkout whose payment request expired 2 minutes before NOW. */
function anExpiredCheckout(overrides: { id: string; requestId: string; createdAt?: Date }): Checkout {
  const base = aRequestedCheckout(overrides.createdAt).toSnapshot();
  return Checkout.restore({
    ...base,
    id: checkoutId(overrides.id),
    sessionId: sessionId(`session-${overrides.id}`),
    status: 'expired',
    paymentRequest: base.paymentRequest && {
      ...base.paymentRequest,
      id: paymentRequestId(overrides.requestId),
      expiresAt: new Date(NOW.getTime() - 2 * 60_000),
    },
  });
}

/**
 * A requested checkout as a restart leaves it: stored in the database, with its own ids and a
 * deadline the caller controls. Its cart is the shared locked cart of the builders, so a test can
 * assert that an expiry unlocks it.
 */
function aRequested(overrides: { id: string; createdAt: Date; expiresAt: Date }): Checkout {
  const base = aRequestedCheckout(overrides.createdAt).toSnapshot();
  return Checkout.restore({
    ...base,
    id: checkoutId(overrides.id),
    sessionId: sessionId(`session-${overrides.id}`),
    paymentRequest: base.paymentRequest && {
      ...base.paymentRequest,
      id: paymentRequestId(`pr-${overrides.id}`),
      expiresAt: overrides.expiresAt,
    },
  });
}

/** Records the structured lines a sweep writes. */
function recordingLogger(): Logger & { lines: { message: string; context?: Record<string, unknown> }[] } {
  const lines: { message: string; context?: Record<string, unknown> }[] = [];
  return {
    lines,
    info: (message, context) => lines.push({ message, ...(context ? { context } : {}) }),
    warn: noop,
    error: noop,
  };
}

describe('ReconcilePayments', () => {
  let repos: Repositories;
  let clock: FixedClock;
  /** Scripted provider answers; `'unavailable'` makes the poll fail, `'not-found'` forgets it. */
  let statuses: Map<PaymentRequestId, PaymentStatusSnapshot | 'unavailable' | 'not-found'>;
  let polled: PaymentRequestId[];
  /** The full query each poll received, so tests can assert it comes from the checkout. */
  let queries: PaymentStatusQuery[];

  const gateway: PaymentGateway = {
    simulated: false,
    createRequest: () => {
      throw new Error('reconciliation never creates requests');
    },
    getStatus: async (query: PaymentStatusQuery) => {
      queries.push(query);
      polled.push(query.paymentRequestId);
      const snapshot = statuses.get(query.paymentRequestId);
      if (snapshot === 'unavailable') return err('provider-unavailable');
      if (snapshot === 'not-found') return err('not-found');
      return ok(
        snapshot ?? {
          paymentRequestId: query.paymentRequestId,
          status: 'pending',
          amount: Money.of(5_300),
          reference: null,
          paidAt: null,
        },
      );
    },
    parseWebhook: () => {
      throw new Error('reconciliation never parses webhooks');
    },
  };

  const build = (
    overrides: {
      logger?: Logger;
      maxCheckoutsPerRun?: number;
      counters?: InMemoryOperationCounters;
      gateway?: PaymentGateway;
      /** Replaces the resolver, e.g. to make the store's gateway unavailable. */
      gateways?: PaymentGatewayResolver;
    } = {},
  ): ReconcilePayments => {
    const counters = overrides.counters ?? new InMemoryOperationCounters();
    return new ReconcilePayments({
      repos,
      gateways:
        overrides.gateways ?? new StaticPaymentGatewayResolver([[DEMO_STORE, overrides.gateway ?? gateway]]),
      settlement: new PaymentSettlement({
        repos,
        clock,
        ids: new SequentialIds('receipt'),
        events: { publish: noop },
        logger: silent,
        counters,
      }),
      clock,
      logger: overrides.logger ?? silent,
      counters,
      ...(overrides.maxCheckoutsPerRun ? { maxCheckoutsPerRun: overrides.maxCheckoutsPerRun } : {}),
    });
  };

  beforeEach(() => {
    repos = inMemoryRepositories();
    clock = new FixedClock(NOW);
    statuses = new Map();
    polled = [];
    queries = [];
  });

  it('polls a simulated checkout through the simulated provider and unlocks its cart on expiry (#397)', async () => {
    // The store's own gateway would answer this checkout wrongly: the flag must decide.
    const checkout = Checkout.restore({
      ...aRequested({
        id: 'co-simulated',
        createdAt: new Date(NOW.getTime() - 60_000),
        expiresAt: new Date(NOW.getTime() - 120_000),
      }).toSnapshot(),
      simulated: true,
    });
    await repos.checkouts.save(checkout);
    await repos.carts.save(aLockedCart());
    const simulatedPolls: PaymentRequestId[] = [];
    const simulatedGateway: PaymentGateway = {
      simulated: true,
      createRequest: () => {
        throw new Error('reconciliation never creates requests');
      },
      parseWebhook: () => {
        throw new Error('reconciliation never parses webhooks');
      },
      getStatus: async (query: PaymentStatusQuery) => {
        simulatedPolls.push(query.paymentRequestId);
        return ok({
          paymentRequestId: query.paymentRequestId,
          status: 'pending',
          amount: Money.of(5_300),
          reference: null,
          paidAt: null,
        });
      },
    };

    const result = await build({
      gateways: new StaticPaymentGatewayResolver([[DEMO_STORE, gateway]], {
        simulated: simulatedGateway,
      }),
    }).execute();

    expect(simulatedPolls).toEqual([paymentRequestId('pr-co-simulated')]);
    // Nothing was asked to the store's (wrong) gateway; past the deadline the sweep expired it.
    expect(polled).toHaveLength(0);
    expect(result).toMatchObject({ checked: 1, applied: 1 });
    expect((await repos.checkouts.findById(checkoutId('co-simulated')))?.status).toBe('expired');
    expect((await repos.carts.findById(checkout.cartId))?.status).toBe('open');
  });
  it('settles a payment that arrived after the request expired (lost webhook)', async () => {
    const expired = anExpiredCheckout({ id: 'co-late', requestId: 'pr-late' });
    await repos.checkouts.save(expired);
    statuses.set(paymentRequestId('pr-late'), {
      paymentRequestId: paymentRequestId('pr-late'),
      status: 'paid',
      amount: Money.of(5_300),
      reference: 'SPEI-LATE-1',
      paidAt: new Date(NOW.getTime() - 3 * 60_000),
    });

    const result = await build().execute();

    expect(result).toMatchObject({ checked: 1, applied: 1, needsReview: 0, failed: 0 });
    const settled = await repos.checkouts.findById(checkoutId('co-late'));
    expect(settled?.status).toBe('paid');
    expect(settled?.payment?.reference).toBe('SPEI-LATE-1');
    expect(await repos.receipts.findByCheckoutId(checkoutId('co-late'))).not.toBeNull();
  });

  it('keeps the late settlement idempotent: one receipt, nothing applied the second time', async () => {
    await repos.checkouts.save(anExpiredCheckout({ id: 'co-late', requestId: 'pr-late' }));
    statuses.set(paymentRequestId('pr-late'), {
      paymentRequestId: paymentRequestId('pr-late'),
      status: 'paid',
      amount: Money.of(5_300),
      reference: 'SPEI-LATE-1',
      paidAt: NOW,
    });

    await build().execute();
    const second = await build().execute();

    expect(second).toMatchObject({ checked: 0, applied: 0, needsReview: 0, failed: 0 });
    const receipts = await repos.receipts.findByCheckoutId(checkoutId('co-late'));
    expect(receipts).not.toBeNull();
  });

  it('stops polling expired checkouts outside the grace window', async () => {
    const stale = anExpiredCheckout({ id: 'co-stale', requestId: 'pr-stale' });
    const base = stale.toSnapshot();
    await repos.checkouts.save(
      Checkout.restore({
        ...base,
        paymentRequest: base.paymentRequest && {
          ...base.paymentRequest,
          expiresAt: new Date(NOW.getTime() - LATE_PAYMENT_GRACE_MS - 60_000),
        },
      }),
    );

    const result = await build().execute();

    expect(result).toMatchObject({ checked: 0, applied: 0, needsReview: 0, failed: 0 });
    expect(polled).toEqual([]);
  });

  it('leaves an expired checkout alone when the provider still reports it pending', async () => {
    await repos.checkouts.save(anExpiredCheckout({ id: 'co-late', requestId: 'pr-late' }));

    const result = await build().execute();

    expect(result).toMatchObject({ checked: 1, applied: 0, needsReview: 0, failed: 0 });
    expect((await repos.checkouts.findById(checkoutId('co-late')))?.status).toBe('expired');
  });

  it('expires a requested checkout the provider forgot once its deadline passed (#295)', async () => {
    // A restart empties the gateway's memory; the SQLite row still says `requested`.
    const locked = aLockedCart();
    await repos.carts.save(locked);
    await repos.checkouts.save(
      aRequested({
        id: 'co-stranded',
        createdAt: new Date(NOW.getTime() - 10 * 60_000),
        expiresAt: new Date(NOW.getTime() - 5 * 60_000),
      }),
    );
    statuses.set(paymentRequestId('pr-co-stranded'), 'not-found');

    const result = await build().execute();

    expect(result).toMatchObject({ checked: 1, applied: 1, needsReview: 0, failed: 0 });
    expect((await repos.checkouts.findById(checkoutId('co-stranded')))?.status).toBe('expired');
    // The shopper can retry: a stranded checkout must not keep the cart locked.
    expect((await repos.carts.findById(locked.id))?.status).toBe('open');
  });

  it('leaves a requested checkout alone before its deadline when the provider forgot it (#295)', async () => {
    await repos.checkouts.save(
      aRequested({
        id: 'co-waiting',
        createdAt: new Date(NOW.getTime() - 60_000),
        expiresAt: new Date(NOW.getTime() + 4 * 60_000),
      }),
    );
    statuses.set(paymentRequestId('pr-co-waiting'), 'not-found');

    const result = await build().execute();

    // Today's behaviour before the deadline: count the failed poll and retry on the next sweep.
    expect(result).toMatchObject({ checked: 1, applied: 0, needsReview: 0, failed: 1 });
    expect((await repos.checkouts.findById(checkoutId('co-waiting')))?.status).toBe('requested');
  });

  it('expires a past-deadline request when the store has no gateway to ask (#295)', async () => {
    // A suspended store (or credentials rebuilt away) resolves no gateway at all.
    const locked = aLockedCart();
    await repos.carts.save(locked);
    await repos.checkouts.save(
      aRequested({
        id: 'co-suspended',
        createdAt: new Date(NOW.getTime() - 10 * 60_000),
        expiresAt: new Date(NOW.getTime() - 5 * 60_000),
      }),
    );

    const result = await build({ gateways: new StaticPaymentGatewayResolver([]) }).execute();

    expect(result).toMatchObject({ checked: 1, applied: 1, needsReview: 0, failed: 0 });
    expect((await repos.checkouts.findById(checkoutId('co-suspended')))?.status).toBe('expired');
    expect((await repos.carts.findById(locked.id))?.status).toBe('open');
  });

  it('expires a requested checkout the provider forgot, within one sweep, when the run has room (#295)', async () => {
    // 48 stranded rows fill the past-deadline half of a 50-slot run; the new past-deadline
    // checkout still fits and is expired in the same sweep instead of waiting for the backlog.
    for (let index = 0; index < 48; index += 1) {
      await repos.checkouts.save(
        aRequested({
          id: `co-orphan-${index}`,
          createdAt: new Date(NOW.getTime() - 3_600_000 + index),
          expiresAt: new Date(NOW.getTime() - 1_800_000),
        }),
      );
      statuses.set(paymentRequestId(`pr-co-orphan-${index}`), 'not-found');
    }
    await repos.checkouts.save(
      aRequested({
        id: 'co-fresh-past',
        createdAt: new Date(NOW.getTime() - 60_000),
        expiresAt: new Date(NOW.getTime() - 10_000),
      }),
    );
    statuses.set(paymentRequestId('pr-co-fresh-past'), 'not-found');
    await repos.checkouts.save(
      aRequested({
        id: 'co-fresh-within',
        createdAt: new Date(NOW.getTime() - 90_000),
        expiresAt: new Date(NOW.getTime() + 4 * 60_000),
      }),
    );

    const result = await build().execute();

    expect(result.checked).toBe(50);
    expect((await repos.checkouts.findById(checkoutId('co-fresh-past')))?.status).toBe('expired');
    // Half the run went to before-deadline checkouts, so the new one with a live deadline is
    // polled too (its webhook may have been the one lost).
    expect(polled).toContain(paymentRequestId('pr-co-fresh-within'));
    expect((await repos.checkouts.findById(checkoutId('co-fresh-within')))?.status).toBe('requested');
  });

  it('gives before-deadline checkouts their share of the run, so a stranded backlog cannot starve them (#295)', async () => {
    // More stranded past-deadline rows than one sweep can poll: before #295 they occupied every
    // slot, forever, and a new checkout's lost webhook was never recovered for anyone.
    for (let index = 0; index < 50; index += 1) {
      await repos.checkouts.save(
        aRequested({
          id: `co-orphan-${index}`,
          createdAt: new Date(NOW.getTime() - 3_600_000 + index),
          expiresAt: new Date(NOW.getTime() - 1_800_000),
        }),
      );
      statuses.set(paymentRequestId(`pr-co-orphan-${index}`), 'not-found');
    }
    const recovered = aRequested({
      id: 'co-recovered',
      createdAt: new Date(NOW.getTime() - 60_000),
      expiresAt: new Date(NOW.getTime() + 4 * 60_000),
    });
    await repos.checkouts.save(recovered);
    // The provider did receive the payment; only the webhook was lost in the restart.
    statuses.set(paymentRequestId('pr-co-recovered'), {
      paymentRequestId: paymentRequestId('pr-co-recovered'),
      status: 'paid',
      amount: Money.of(5_300),
      reference: 'SPEI-RECOVERED',
      paidAt: NOW,
    });

    const result = await build().execute();

    expect(result.checked).toBe(50);
    expect(polled).toContain(paymentRequestId('pr-co-recovered'));
    const settled = await repos.checkouts.findById(checkoutId('co-recovered'));
    expect(settled?.status).toBe('paid');
    expect(await repos.receipts.findByCheckoutId(checkoutId('co-recovered'))).not.toBeNull();
  });

  it('counts each sweep and a sweep that fails, without swallowing the error', async () => {
    const counters = new InMemoryOperationCounters();
    await build({ counters }).execute();
    expect(counters.snapshot()).toMatchObject({ reconciliationsRun: 1, reconciliationsFailed: 0 });

    // A repository that cannot list its pending checkouts: the sweep fails, the next one retries.
    repos = {
      ...repos,
      checkouts: {
        ...repos.checkouts,
        listRequested: () => Promise.reject(new Error('database is locked')),
      },
    };

    await expect(build({ counters }).execute()).rejects.toThrow('database is locked');
    expect(counters.snapshot()).toMatchObject({ reconciliationsRun: 2, reconciliationsFailed: 1 });
  });

  it('skips waiting checkouts that were created a moment ago', async () => {
    clock.advance(-1_000);
    await repos.checkouts.save(anExpiredCheckout({ id: 'co-late', requestId: 'pr-late' }));
    await repos.checkouts.save(aRequestedCheckout(NOW));

    const result = await build().execute();

    // The requested checkout still has ~20 s to go; the expired one is polled.
    expect(result.checked).toBe(1);
    expect(polled).toEqual([paymentRequestId('pr-late')]);
  });

  it('polls at most the per-run limit, oldest first, and the next run continues the backlog', async () => {
    clock.advance(-1_000);
    // Three checkouts waiting for a late payment, created one minute apart.
    await repos.checkouts.save(
      anExpiredCheckout({
        id: 'co-newest',
        requestId: 'pr-newest',
        createdAt: new Date(NOW.getTime() - 180_000),
      }),
    );
    await repos.checkouts.save(
      anExpiredCheckout({
        id: 'co-oldest',
        requestId: 'pr-oldest',
        createdAt: new Date(NOW.getTime() - 300_000),
      }),
    );
    await repos.checkouts.save(
      anExpiredCheckout({
        id: 'co-middle',
        requestId: 'pr-middle',
        createdAt: new Date(NOW.getTime() - 240_000),
      }),
    );
    // The two oldest are already paid at the provider: the first sweep settles them.
    for (const id of ['pr-oldest', 'pr-middle']) {
      statuses.set(paymentRequestId(id), {
        paymentRequestId: paymentRequestId(id),
        status: 'paid',
        amount: Money.of(5_300),
        reference: `SPEI-${id}`,
        paidAt: NOW,
      });
    }

    const first = await build({ maxCheckoutsPerRun: 2 }).execute();

    expect(first.checked).toBe(2);
    expect(polled).toEqual([paymentRequestId('pr-oldest'), paymentRequestId('pr-middle')]);
    expect(first.applied).toBe(2);

    // The settled ones left the queue, so the next run reaches the one that was not polled yet.
    const second = await build({ maxCheckoutsPerRun: 2 }).execute();

    expect(second.checked).toBe(1);
    expect(polled).toEqual([
      paymentRequestId('pr-oldest'),
      paymentRequestId('pr-middle'),
      paymentRequestId('pr-newest'),
    ]);
  });

  it('logs one structured line per sweep with its counts and duration', async () => {
    clock.advance(-1_000);
    const logger = recordingLogger();
    await repos.checkouts.save(anExpiredCheckout({ id: 'co-paid', requestId: 'pr-paid' }));
    await repos.checkouts.save(anExpiredCheckout({ id: 'co-review', requestId: 'pr-review' }));
    await repos.checkouts.save(anExpiredCheckout({ id: 'co-failed', requestId: 'pr-failed' }));
    statuses.set(paymentRequestId('pr-paid'), {
      paymentRequestId: paymentRequestId('pr-paid'),
      status: 'paid',
      amount: Money.of(5_300),
      reference: 'SPEI-OK',
      paidAt: NOW,
    });
    // A different amount than the checkout: the settlement rejects it for a human to review.
    statuses.set(paymentRequestId('pr-review'), {
      paymentRequestId: paymentRequestId('pr-review'),
      status: 'paid',
      amount: Money.of(1),
      reference: 'SPEI-WRONG',
      paidAt: NOW,
    });
    statuses.set(paymentRequestId('pr-failed'), 'unavailable');

    const result = await build({ logger }).execute();

    expect(result).toMatchObject({ checked: 3, applied: 1, needsReview: 1, failed: 1 });
    expect(result.durationMs).toBeGreaterThanOrEqual(0);
    const line = logger.lines.find((entry) => entry.message === 'reconciliation run finished');
    expect(line?.context).toEqual({
      checked: 3,
      applied: 1,
      needsReview: 1,
      failed: 1,
      durationMs: result.durationMs,
    });
  });

  it('builds the status query from the persisted checkout, not from process memory (#290)', async () => {
    clock.advance(-1_000);
    const checkout = aRequestedCheckout(new Date(NOW.getTime() - 60_000));
    await repos.checkouts.save(checkout);

    await build().execute();

    expect(queries).toEqual([
      {
        paymentRequestId: checkout.paymentRequest?.id,
        checkoutId: checkout.id,
        amount: checkout.amount,
        channel: 'push',
      },
    ]);
  });

  it("leaves a requested checkout unpaid when the key holds another sale's PAID transaction (#290)", async () => {
    clock.advance(-1_000);
    const base = aRequestedCheckout(new Date(NOW.getTime() - 60_000)).toSnapshot();
    const inProcess = new PeyCodiGateway({
      baseUrl: 'https://pey.invalid',
      apiKey: 'key_test',
      webhookSecret: 'whsec_test',
      clock,
      ids: new SequentialIds('codi'),
      maxRetries: 0,
      fetch: (async (input: string) => {
        const url = String(input);
        if (url.endsWith('/codi/pn')) {
          return new Response(JSON.stringify({ transactionId: 'tx-other-sale', codiId: 'codi-other' }), {
            status: 200,
          });
        }
        expect(url).toBe('https://pey.invalid/transaction/api-key');
        // Another sale's paid transaction, in production's shape: no `payableId`, our ids under
        // `metadata.externalMetadata`. The amounts are equal, so only the matching rule protects us.
        return new Response(
          JSON.stringify({
            items: [
              {
                id: 'tx-other-sale',
                status: 'PAID',
                amount: 53,
                datePaid: Math.floor(NOW.getTime() / 1_000),
                metadata: { externalMetadata: { checkoutId: 'co-other', storeId: 'store-demo' } },
              },
            ],
          }),
          { status: 200 },
        );
      }) as unknown as typeof fetch,
    });
    // The request is created by the same process: before #290 the in-memory request plus the
    // `payableId` wildcard confirmed this checkout as paid.
    const created = await inProcess.createRequest({
      storeId: base.storeId,
      checkoutId: base.id,
      amount: base.amount,
      concept: 'Compra Al Tiro',
      channel: { kind: 'push', phone: '5512345678' },
      expiresInSeconds: 300,
      idempotencyKey: 'checkout-key',
    });
    if (!created.ok) throw new Error('setup');
    const checkout = Checkout.restore({
      ...base,
      paymentRequest: base.paymentRequest && {
        ...base.paymentRequest,
        id: created.value.id,
        expiresAt: created.value.expiresAt,
      },
    });
    await repos.checkouts.save(checkout);

    const result = await build({ gateway: inProcess }).execute();

    expect(result).toMatchObject({ checked: 1, applied: 0, needsReview: 0, failed: 0 });
    expect((await repos.checkouts.findById(checkout.id))?.status).toBe('requested');
    expect(await repos.receipts.findByCheckoutId(checkout.id)).toBeNull();
  });

  // #294: a push create that timed out keeps the checkout `requested` with a provisional request
  // id. Reconciliation is the fallback when no webhook arrives: nothing at the provider past the
  // deadline means `expired`, and the cart is unlocked so the shopper can try again.
  it('expires a timed-out push request the provider never answered and unlocks the cart (#294)', async () => {
    clock.advance(-1_000);
    const base = aRequestedCheckout(new Date(NOW.getTime() - 60_000)).toSnapshot();
    await repos.checkouts.save(
      Checkout.restore({
        ...base,
        paymentRequest: base.paymentRequest && {
          ...base.paymentRequest,
          id: paymentRequestId('unconfirmed-co-1'),
          expiresAt: new Date(NOW.getTime() - 60_000),
        },
      }),
    );
    await repos.carts.save(aLockedCart());

    const result = await build().execute();

    expect(result).toMatchObject({ checked: 1, applied: 1, needsReview: 0, failed: 0 });
    expect(polled).toEqual([paymentRequestId('unconfirmed-co-1')]);
    expect((await repos.checkouts.findById(checkoutId('co-1')))?.status).toBe('expired');
    expect((await repos.carts.findById(cartId('cart-1')))?.status).toBe('open');
  });

  // #294: the provisional id was never sent to pey, so a transaction that echoes it as `payableId`
  // cannot be this request. Only our checkoutId in the charge metadata can prove it.
  it('never matches a provisional request by payableId alone (#294)', async () => {
    clock.advance(-1_000);
    const base = aRequestedCheckout(new Date(NOW.getTime() - 60_000)).toSnapshot();
    await repos.checkouts.save(
      Checkout.restore({
        ...base,
        paymentRequest: base.paymentRequest && {
          ...base.paymentRequest,
          id: paymentRequestId('unconfirmed-co-1'),
        },
      }),
    );
    const inProcess = new PeyCodiGateway({
      baseUrl: 'https://pey.invalid',
      apiKey: 'key_test',
      webhookSecret: 'whsec_test',
      clock,
      ids: new SequentialIds('codi'),
      maxRetries: 0,
      fetch: (async (input: string) => {
        expect(String(input)).toBe('https://pey.invalid/transaction/api-key');
        return new Response(
          JSON.stringify({
            items: [
              {
                id: 'tx-echo',
                status: 'PAID',
                payableId: 'unconfirmed-co-1',
                amount: 53,
                datePaid: Math.floor(NOW.getTime() / 1_000),
                metadata: { externalMetadata: { checkoutId: 'co-other', storeId: 'store-demo' } },
              },
            ],
          }),
          { status: 200 },
        );
      }) as unknown as typeof fetch,
    });

    const result = await build({ gateway: inProcess }).execute();

    expect(result).toMatchObject({ checked: 1, applied: 0, needsReview: 0, failed: 0 });
    expect((await repos.checkouts.findById(checkoutId('co-1')))?.status).toBe('requested');
    expect(await repos.receipts.findByCheckoutId(checkoutId('co-1'))).toBeNull();
  });

  describe('under the live-payments policy (#31)', () => {
    let liveForStore: number;
    let livePolled: PaymentRequestId[];
    const live: PaymentGateway = {
      ...gateway,
      simulated: false,
      getStatus: async (query: PaymentStatusQuery) => {
        livePolled.push(query.paymentRequestId);
        return ok({
          paymentRequestId: query.paymentRequestId,
          status: 'pending',
          amount: Money.of(5_300),
          reference: null,
          paidAt: null,
        });
      },
    };

    const buildWithPolicy = (livePayments: LivePaymentsPolicy): ReconcilePayments => {
      const counters = new InMemoryOperationCounters();
      return new ReconcilePayments({
        repos,
        gateways: new StoreAwarePaymentGatewayResolver({
          stores: repos.stores,
          live: {
            forStore: async () => {
              liveForStore += 1;
              return live;
            },
          },
          demo: gateway,
          livePayments,
        }),
        settlement: new PaymentSettlement({
          repos,
          clock,
          ids: new SequentialIds('receipt'),
          events: { publish: noop },
          logger: silent,
          counters,
        }),
        clock,
        logger: silent,
        counters,
      });
    };

    beforeEach(async () => {
      liveForStore = 0;
      livePolled = [];
      const code = EntryCode.parse('demo');
      if (!code.ok) throw new Error('setup');
      const registered = Store.register({
        id: DEMO_STORE,
        name: 'Tienda',
        branch: null,
        entryCode: code.value,
        paymentMode: 'live',
        now: new Date(0),
      });
      const account = paymentAccount({
        provider: 'pey',
        apiKeyId: '01JKEYAJENA',
        secretRef: `store/${DEMO_STORE}/pey`,
        connectedAt: new Date(0),
      });
      if (!registered.ok || !account.ok) throw new Error('setup');
      await repos.stores.save(registered.value.connectPaymentAccount(account.value));
      await repos.checkouts.save(aRequestedCheckout());
    });

    it('polls a store recorded live but outside the list through the simulated provider only', async () => {
      const result = await buildWithPolicy(new AllowlistLivePayments([])).execute();
      expect(result.checked).toBe(1);
      expect(polled).toHaveLength(1);
      expect(liveForStore).toBe(0);
      expect(livePolled).toEqual([]);
    });

    it('polls an allowed live store with its own credentials', async () => {
      expect((await buildWithPolicy(new AllowAllLivePayments()).execute()).checked).toBe(1);
      expect(liveForStore).toBe(1);
      expect(livePolled).toHaveLength(1);
      expect(polled).toEqual([]);
    });
  });
});
