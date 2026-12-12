import {
  Barcode,
  Cart,
  Checkout,
  DEFAULT_TIME_ZONE,
  EntryCode,
  GOOGLE_IDENTITY_PROVIDER,
  Merchant,
  Money,
  MerchantIdentity,
  MerchantSession,
  Store,
  Receipt,
  ShoppingSession,
  cartId,
  checkoutId,
  merchantId,
  paymentRequestId,
  productId,
  receiptId,
  sessionId,
  storeId,
  paymentAccount,
  type AccountRole,
  type MerchantId,
  type Product,
  type StoreId,
} from '@al-tiro/domain';
import {
  BARCODES,
  DEMO_STORE,
  OTHER_STORE,
  PAYMENT_REQUEST,
  aLockedCart,
  aPaidCheckout,
  aRequestedCheckout,
  aUnitProduct,
  aWeighedProduct,
  anOpenCart,
} from '@al-tiro/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  ApiKeyInUseError,
  EmailInUseError,
  IdentityInUseError,
  type GlobalInvoiceRecord,
  type Repositories,
} from '../../src/application/ports/repositories/index.js';

const unwrapReceipt = (id: string) => {
  const issued = Receipt.issue({ id: receiptId(id), checkout: aPaidCheckout(), now: new Date() });
  if (!issued.ok) throw new Error(issued.error);
  return issued.value.receipt;
};

const barcode = (raw: string): Barcode => {
  const parsed = Barcode.parse(raw);
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.value;
};

const unwrapCode = (raw: string) => {
  const parsed = EntryCode.parse(raw);
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.value;
};

const snapshotOf = (product: Product | null) =>
  product && {
    ...product,
    barcode: product.barcode?.value ?? null,
    pricing:
      product.pricing.kind === 'unit'
        ? { ...product.pricing, price: product.pricing.price.centavos }
        : { ...product.pricing, pricePerKg: product.pricing.pricePerKg.centavos },
  };

/**
 * Repository contract. Every persistence adapter (in-memory, SQLite, later Postgres) must pass
 * it, so swapping storage is a composition-root change.
 */
export function describeRepositoriesContract(name: string, setup: () => Repositories): void {
  describe(`Repositories contract: ${name}`, () => {
    let repos: Repositories;

    beforeEach(() => {
      repos = setup();
    });

    describe('catalog', () => {
      it('finds products by id, barcode and scale item code within a store', async () => {
        const milk = aUnitProduct();
        const tomato = aWeighedProduct();
        await repos.catalog.save(milk);
        await repos.catalog.save(tomato);

        expect(snapshotOf(await repos.catalog.findById(milk.id))).toEqual(snapshotOf(milk));
        expect(snapshotOf(await repos.catalog.findByBarcode(DEMO_STORE, barcode(BARCODES.ean13)))).toEqual(
          snapshotOf(milk),
        );
        expect((await repos.catalog.findByItemCode(DEMO_STORE, '00042'))?.id).toBe(tomato.id);
        expect(await repos.catalog.findById(productId('nope'))).toBeNull();
      });

      it('keeps the confirmed tax data of a product, and products saved without it have none', async () => {
        const tax = {
          productKey: '50131700',
          unitKey: 'H87' as const,
          iva: 'rate-0' as const,
        };
        const milk = { ...aUnitProduct(), tax };
        const tomato = aWeighedProduct();
        await repos.catalog.save(milk);
        await repos.catalog.save(tomato);
        expect((await repos.catalog.findById(milk.id))?.tax).toEqual(tax);
        expect((await repos.catalog.findById(tomato.id))?.tax).toBeUndefined();

        const at = new Date('2026-12-03T12:00:00.000Z');
        await repos.catalog.save({ ...milk, taxConfirmation: { by: merchantId('m-1'), at } });
        const confirmed = await repos.catalog.findById(milk.id);
        expect(confirmed?.taxConfirmation).toEqual({ by: 'm-1', at });
        expect(confirmed?.taxConfirmation?.at).toBeInstanceOf(Date);
      });

      it('returns real value objects', async () => {
        await repos.catalog.save(aUnitProduct());
        const found = await repos.catalog.findByBarcode(DEMO_STORE, barcode(BARCODES.ean13));
        expect(found?.barcode?.isVariableMeasure()).toBe(false);
        expect(found?.pricing.kind === 'unit' && found.pricing.price.times(2).centavos).toBe(5_300);
      });

      it('isolates stores: the same barcode can exist in another store', async () => {
        await repos.catalog.save(aUnitProduct());
        const other = aUnitProduct({ id: 'p-other-leche', store: OTHER_STORE, priceCentavos: 2_900 });
        expect(await repos.catalog.save(other)).toEqual({ ok: true, value: undefined });

        const inOther = await repos.catalog.findByBarcode(OTHER_STORE, barcode(BARCODES.ean13));
        expect(inOther?.id).toBe('p-other-leche');
        expect(await repos.catalog.findByItemCode(OTHER_STORE, '00042')).toBeNull();
      });

      it('rejects a second product with the same barcode or item code in a store', async () => {
        await repos.catalog.save(aUnitProduct());
        await repos.catalog.save(aWeighedProduct());
        expect(await repos.catalog.save(aUnitProduct({ id: 'p-dup' }))).toEqual({
          ok: false,
          error: 'duplicate-barcode',
        });
        expect(await repos.catalog.save(aWeighedProduct({ id: 'p-dup2' }))).toEqual({
          ok: false,
          error: 'duplicate-item-code',
        });
      });

      it('updates a product saved again with the same id', async () => {
        await repos.catalog.save(aUnitProduct());
        await repos.catalog.save(aUnitProduct({ priceCentavos: 2_800 }));
        const found = await repos.catalog.findById(aUnitProduct().id);
        expect(found?.pricing.kind === 'unit' && found.pricing.price.centavos).toBe(2_800);
      });

      it('hides a removed product from scanning and listing, but keeps it by id (#386)', async () => {
        const at = new Date('2026-12-04T12:00:00.000Z');
        const milk = { ...aUnitProduct(), removedAt: at };
        const tomato = { ...aWeighedProduct(), removedAt: at };
        await repos.catalog.save(milk);
        await repos.catalog.save(tomato);

        expect(await repos.catalog.findByBarcode(DEMO_STORE, barcode(BARCODES.ean13))).toBeNull();
        expect(await repos.catalog.findByItemCode(DEMO_STORE, '00042')).toBeNull();
        expect(await repos.catalog.listByStore(DEMO_STORE)).toEqual([]);

        // History still resolves the same product, with its removal stamp.
        expect((await repos.catalog.findById(milk.id))?.removedAt).toEqual(at);
        // Reactivation needs the removed row: the save use case asks for it explicitly.
        expect(
          (
            await repos.catalog.findByBarcode(DEMO_STORE, barcode(BARCODES.ean13), {
              includeRemoved: true,
            })
          )?.id,
        ).toBe(milk.id);

        // Saving it again without `removedAt` makes it live and scannable once more.
        await repos.catalog.save(aUnitProduct());
        const live = await repos.catalog.findByBarcode(DEMO_STORE, barcode(BARCODES.ean13));
        expect(live?.removedAt).toBeUndefined();
        expect((await repos.catalog.listByStore(DEMO_STORE)).map((p) => p.id)).toEqual([milk.id]);
      });

      it('lists a store catalog sorted by name, without other stores', async () => {
        await repos.catalog.save(aUnitProduct({ id: 'p-b', name: 'Tortillas 1 kg', barcode: BARCODES.ean8 }));
        await repos.catalog.save(aUnitProduct({ id: 'p-a', name: 'Arroz 1 kg', barcode: BARCODES.upcA }));
        await repos.catalog.save(aUnitProduct({ id: 'p-x', store: OTHER_STORE }));
        const names = (await repos.catalog.listByStore(DEMO_STORE)).map((p) => p.name);
        expect(names).toEqual(['Arroz 1 kg', 'Tortillas 1 kg']);
      });
    });

    describe('sessions', () => {
      it('saves, finds and updates a session', async () => {
        const session = ShoppingSession.start({
          id: sessionId('s-1'),
          storeId: DEMO_STORE,
          now: new Date('2026-12-01T12:00:00Z'),
        });
        await repos.sessions.save(session);
        expect((await repos.sessions.findById(session.id))?.toSnapshot()).toEqual(session.toSnapshot());

        const completed = session.complete();
        if (!completed.ok) throw new Error('setup');
        await repos.sessions.save(completed.value);
        expect((await repos.sessions.findById(session.id))?.status).toBe('completed');
        expect(await repos.sessions.findById(sessionId('nope'))).toBeNull();
      });

      it('rejects a stale save instead of losing a completed session (#175)', async () => {
        const session = ShoppingSession.start({
          id: sessionId('s-versioned'),
          storeId: DEMO_STORE,
          now: new Date('2026-12-01T12:00:00Z'),
        });
        await repos.sessions.save(session);
        const completed = session.complete();
        const abandoned = session.abandon();
        if (!completed.ok || !abandoned.ok) throw new Error('setup');

        expect(await repos.sessions.save(completed.value, session.version)).toBe('saved');
        expect(await repos.sessions.save(abandoned.value, session.version)).toBe('stale');
        // The reload sees the winner: a completed session, at its new version. The stale writer
        // cannot re-apply `abandon`, which is exactly the lost-update the guard prevents.
        const stored = await repos.sessions.findById(session.id);
        expect(stored?.status).toBe('completed');
        expect(stored?.version).toBe(session.version + 1);
        expect(stored?.abandon()).toEqual({ ok: false, error: 'session-not-active' });
      });

      it('deletes expired sessions of one store before a cutoff, bounded and oldest first (#105)', async () => {
        const sessionOf = (id: string, expiresAt: Date, store = DEMO_STORE) =>
          ShoppingSession.restore({
            id: sessionId(id),
            storeId: store,
            startedAt: new Date(expiresAt.getTime() - 60 * 60 * 1_000),
            expiresAt,
            status: 'active',
          });
        const cutoff = new Date('2026-12-02T00:00:00.000Z');
        await repos.sessions.save(sessionOf('s-ancient', new Date('2026-11-01T00:00:00.000Z')));
        await repos.sessions.save(sessionOf('s-old', new Date('2026-12-01T00:00:00.000Z')));
        await repos.sessions.save(sessionOf('s-fresh', new Date('2026-12-03T00:00:00.000Z')));
        await repos.sessions.save(sessionOf('s-other', new Date('2026-11-01T00:00:00.000Z'), OTHER_STORE));

        // One row per call: bounded, and the oldest expiry leaves first.
        expect(await repos.sessions.deleteExpiredBefore(DEMO_STORE, cutoff, 1)).toBe(1);
        expect(await repos.sessions.findById(sessionId('s-ancient'))).toBeNull();
        expect(await repos.sessions.findById(sessionId('s-old'))).not.toBeNull();
        expect(await repos.sessions.deleteExpiredBefore(DEMO_STORE, cutoff, 10)).toBe(1);
        expect(await repos.sessions.findById(sessionId('s-old'))).toBeNull();
        // Inside the window and another store's rows survive, and a second sweep deletes nothing.
        expect(await repos.sessions.findById(sessionId('s-fresh'))).not.toBeNull();
        expect(await repos.sessions.findById(sessionId('s-other'))).not.toBeNull();
        expect(await repos.sessions.deleteExpiredBefore(DEMO_STORE, cutoff, 10)).toBe(0);
      });
    });

    describe('carts', () => {
      it('round-trips a cart and finds it by session', async () => {
        const withItems = anOpenCart().addWeighed(aWeighedProduct(), 745);
        if (!withItems.ok) throw new Error('setup');
        await repos.carts.save(withItems.value);

        const byId = await repos.carts.findById(withItems.value.id);
        expect(byId?.toSnapshot()).toEqual(withItems.value.toSnapshot());
        expect(byId?.total.centavos).toBe(2_451);
        expect((await repos.carts.findBySessionId(withItems.value.sessionId))?.id).toBe(withItems.value.id);
      });

      it('keeps the latest version of a cart', async () => {
        await repos.carts.save(anOpenCart());
        await repos.carts.save(aLockedCart());
        expect((await repos.carts.findById(aLockedCart().id))?.status).toBe('locked');
      });

      it('round-trips the applied scan ids that make scan retries idempotent (#183)', async () => {
        const withItem = anOpenCart().addUnits(aUnitProduct());
        if (!withItem.ok) throw new Error(`setup: ${withItem.error}`);
        const firstScan = '2f4b54c8-7d0a-4f0e-9a1b-1c2d3e4f5a6b';
        const secondScan = '9e8d7c6b-5a49-4382-9170-6f5e4d3c2b1a';
        const tracked = withItem.value.recordScan(firstScan).recordScan(secondScan);
        await repos.carts.save(tracked);

        const stored = await repos.carts.findById(tracked.id);
        expect(stored?.toSnapshot()).toEqual(tracked.toSnapshot());
        expect(stored?.hasAppliedScan(firstScan)).toBe(true);
        expect(stored?.hasAppliedScan('7a6b5c4d-3e2f-4a1b-8c9d-0e1f2a3b4c5d')).toBe(false);

        // A later cart edit keeps the ids, so an old retry is still recognised.
        if (!stored) throw new Error('setup: cart not stored');
        const edited = stored.addUnits(aUnitProduct({ id: 'p-pan', barcode: BARCODES.ean8 }));
        if (!edited.ok) throw new Error(`setup: ${edited.error}`);
        await repos.carts.save(edited.value);
        const reloaded = await repos.carts.findById(tracked.id);
        expect(reloaded?.itemCount).toBe(2);
        expect(reloaded?.hasAppliedScan(secondScan)).toBe(true);
      });

      it('rejects a stale cart save instead of losing a scan (#175)', async () => {
        const cart = anOpenCart();
        await repos.carts.save(cart);
        const left = cart.addUnits(aUnitProduct());
        const right = cart.addUnits(aUnitProduct({ id: 'p-pan', barcode: BARCODES.ean8 }));
        if (!left.ok || !right.ok) throw new Error('setup');

        expect(await repos.carts.save(left.value, cart.version)).toBe('saved');
        expect(await repos.carts.save(right.value, cart.version)).toBe('stale');

        // The losing write added nothing: the winner's snapshot is exactly the stored cart.
        const stored = await repos.carts.findById(cart.id);
        expect(stored?.toSnapshot()).toEqual(left.value.toSnapshot());
        if (!stored) throw new Error('setup');

        // Reload and retry on the fresh snapshot: the version matches again.
        const retried = stored.addUnits(aUnitProduct({ id: 'p-pan', barcode: BARCODES.ean8 }));
        if (!retried.ok) throw new Error('setup');
        expect(await repos.carts.save(retried.value, stored.version)).toBe('saved');
        expect((await repos.carts.findById(cart.id))?.lines.map((line) => line.productId)).toEqual([
          'p-leche',
          'p-pan',
        ]);
      });

      it('deletes one store carts whose session expired before a cutoff (#105)', async () => {
        const sessionOf = (id: string, expiresAt: Date, store = DEMO_STORE) =>
          ShoppingSession.restore({
            id: sessionId(id),
            storeId: store,
            startedAt: new Date(expiresAt.getTime() - 60 * 60 * 1_000),
            expiresAt,
            status: 'active',
          });
        const cartOf = (id: string, session: string, store = DEMO_STORE) =>
          Cart.open({ id: cartId(id), storeId: store, sessionId: sessionId(session) });
        const cutoff = new Date('2026-12-02T00:00:00.000Z');

        await repos.sessions.save(sessionOf('session-ancient', new Date('2026-11-01T00:00:00.000Z')));
        await repos.sessions.save(sessionOf('session-old', new Date('2026-12-01T00:00:00.000Z')));
        await repos.sessions.save(sessionOf('session-fresh', new Date('2026-12-03T00:00:00.000Z')));
        await repos.sessions.save(
          sessionOf('session-other', new Date('2026-11-01T00:00:00.000Z'), OTHER_STORE),
        );
        await repos.carts.save(cartOf('cart-ancient', 'session-ancient'));
        await repos.carts.save(cartOf('cart-old', 'session-old'));
        await repos.carts.save(cartOf('cart-fresh', 'session-fresh'));
        await repos.carts.save(cartOf('cart-other', 'session-other', OTHER_STORE));

        // One row per call: bounded, and the oldest session expiry leaves first.
        expect(await repos.carts.deleteExpiredBefore(DEMO_STORE, cutoff, 1)).toBe(1);
        expect(await repos.carts.findById(cartId('cart-ancient'))).toBeNull();
        expect(await repos.carts.findById(cartId('cart-old'))).not.toBeNull();
        expect(await repos.carts.deleteExpiredBefore(DEMO_STORE, cutoff, 10)).toBe(1);
        expect(await repos.carts.findById(cartId('cart-old'))).toBeNull();
        expect(await repos.carts.findById(cartId('cart-fresh'))).not.toBeNull();
        expect(await repos.carts.findById(cartId('cart-other'))).not.toBeNull();
        expect(await repos.carts.deleteExpiredBefore(DEMO_STORE, cutoff, 10)).toBe(0);
      });
    });

    describe('checkouts', () => {
      /** A requested checkout with its own identity, session and provider request. */
      const requestedCheckoutOf = (options: {
        id: string;
        session: string;
        request: string;
        at?: Date;
      }): Checkout => {
        const base = aRequestedCheckout(options.at).toSnapshot();
        return Checkout.restore({
          ...base,
          id: checkoutId(options.id),
          sessionId: sessionId(options.session),
          paymentRequest: base.paymentRequest && {
            ...base.paymentRequest,
            id: paymentRequestId(options.request),
          },
        });
      };

      /** A state no writer should be able to reach from an already-paid snapshot. */
      const asStale = (checkout: Checkout, status: 'expired' | 'failed'): Checkout =>
        Checkout.restore({
          ...checkout.toSnapshot(),
          status,
          payment: null,
          failureReason: status === 'failed' ? 'stale-writer' : null,
        });

      it('round-trips the immutable simulated flag and keeps a real checkout real (#397)', async () => {
        const simulated = Checkout.restore({
          ...aRequestedCheckout().toSnapshot(),
          simulated: true,
        });
        await repos.checkouts.save(simulated);
        const found = await repos.checkouts.findById(simulated.id);
        expect(found?.simulated).toBe(true);
        expect(found?.toSnapshot().simulated).toBe(true);

        const real = aRequestedCheckout();
        await repos.checkouts.save(real);
        expect((await repos.checkouts.findById(real.id))?.simulated).toBe(false);
      });
      it('finds a checkout by id and by payment request id, with its state machine intact', async () => {
        const requested = aRequestedCheckout();
        await repos.checkouts.save(requested);
        const found = await repos.checkouts.findByPaymentRequestId(PAYMENT_REQUEST);
        expect(found?.toSnapshot()).toEqual(requested.toSnapshot());

        const paid = found?.confirmPayment(
          {
            paymentRequestId: PAYMENT_REQUEST,
            amount: requested.amount,
            reference: null,
            paidAt: new Date(),
          },
          new Date(),
        );
        expect(paid?.ok).toBe(true);
        expect(await repos.checkouts.findByPaymentRequestId(paymentRequestId('pr-unknown'))).toBeNull();
        expect(await repos.checkouts.findById(checkoutId('co-unknown'))).toBeNull();
      });

      it('finds the latest checkout of a session and lists those waiting for the provider', async () => {
        const older = aRequestedCheckout(new Date('2026-12-01T12:00:00.000Z'));
        await repos.checkouts.save(older);
        const failed = older.fail('rejected-by-bank', new Date('2026-12-01T12:01:00.000Z'));
        if (!failed.ok) throw new Error('setup');
        const newer = Checkout.restore({
          ...aRequestedCheckout(new Date('2026-12-01T12:05:00.000Z')).toSnapshot(),
          id: checkoutId('co-2'),
          sessionId: older.sessionId,
          paymentRequest: null,
          status: 'created',
        });
        await repos.checkouts.save(failed.value.checkout);
        await repos.checkouts.save(newer);

        expect((await repos.checkouts.findLatestBySessionId(older.sessionId))?.id).toBe('co-2');
        expect(await repos.checkouts.findLatestBySessionId(sessionId('nope'))).toBeNull();
        // `co-2` is only created (no provider request yet): the retry is not waiting.
        expect(await repos.checkouts.listRequested()).toEqual([]);

        // Different sessions, so both may be active at once; ordered by creation time.
        const third = requestedCheckoutOf({
          id: 'co-3',
          session: 'session-3',
          request: 'pr-3',
          at: new Date('2026-12-01T11:00:00.000Z'),
        });
        const fourth = requestedCheckoutOf({
          id: 'co-4',
          session: 'session-4',
          request: 'pr-4',
          at: new Date('2026-12-01T12:20:00.000Z'),
        });
        await repos.checkouts.save(third);
        await repos.checkouts.save(fourth);
        expect((await repos.checkouts.listRequested()).map((c) => c.id)).toEqual(['co-3', 'co-4']);
      });

      it('lists the checkouts that expired inside a window, oldest first', async () => {
        // One session each: an active checkout blocks a second one for the same session.
        const expiredAt = (id: string, requestId: string, expiresAt: Date): Checkout => {
          const base = aRequestedCheckout().toSnapshot();
          return Checkout.restore({
            ...base,
            id: checkoutId(id),
            sessionId: sessionId(`session-${id}`),
            status: 'expired',
            paymentRequest: base.paymentRequest && {
              ...base.paymentRequest,
              id: paymentRequestId(requestId),
              expiresAt,
            },
          });
        };
        await repos.checkouts.save(expiredAt('co-old', 'pr-old', new Date('2026-12-01T10:00:00.000Z')));
        await repos.checkouts.save(expiredAt('co-recent', 'pr-recent', new Date('2026-12-01T11:30:00.000Z')));
        await repos.checkouts.save(
          requestedCheckoutOf({
            id: 'co-waiting',
            session: 'session-waiting',
            request: 'pr-waiting',
            at: new Date('2026-12-01T11:50:00.000Z'),
          }),
        );
        await repos.checkouts.save(
          Checkout.restore({
            ...aPaidCheckout().toSnapshot(),
            id: checkoutId('co-paid'),
            sessionId: sessionId('session-paid'),
          }),
        );

        const recent = await repos.checkouts.listExpiredSince(new Date('2026-12-01T11:00:00.000Z'));
        expect(recent.map((c) => c.id)).toEqual(['co-recent']);
        expect(await repos.checkouts.listExpiredSince(new Date('2026-12-01T12:00:00.000Z'))).toEqual([]);
      });

      it('keeps the latest status', async () => {
        await repos.checkouts.save(aRequestedCheckout());
        await repos.checkouts.save(aPaidCheckout());
        expect((await repos.checkouts.findById(aPaidCheckout().id))?.status).toBe('paid');
      });

      it('never rewrites a stored paid checkout as expired or failed (#174)', async () => {
        const paid = aPaidCheckout();
        await repos.checkouts.save(paid);

        for (const stale of [asStale(paid, 'expired'), asStale(paid, 'failed')]) {
          const refused = await repos.checkouts.save(stale);
          expect(refused.saved).toBe(false);
          if (refused.saved) throw new Error('unreachable');
          expect(refused.refusal).toBe('paid-is-terminal');
          expect(refused.stored?.status).toBe('paid');
        }

        // The canonical snapshot is untouched: the receipt and the checkout still agree.
        expect((await repos.checkouts.findById(paid.id))?.toSnapshot()).toEqual(paid.toSnapshot());
      });

      it('refuses a second active checkout for one session and frees it when the first closes', async () => {
        const first = aRequestedCheckout();
        await repos.checkouts.save(first);
        const second = requestedCheckoutOf({
          id: 'co-2',
          session: 'session-1',
          request: 'pr-2',
          at: new Date('2026-12-01T12:05:00.000Z'),
        });

        const refused = await repos.checkouts.save(second);
        expect(refused.saved).toBe(false);
        if (refused.saved) throw new Error('unreachable');
        expect(refused.refusal).toBe('active-checkout-exists');
        expect((await repos.checkouts.findLatestBySessionId(first.sessionId))?.id).toBe(first.id);

        // A failed request closes the slot: the shopper can retry without being charged twice.
        const failed = first.fail('rejected-by-bank', new Date('2026-12-01T12:01:00.000Z'));
        if (!failed.ok) throw new Error('setup');
        expect(await repos.checkouts.save(failed.value.checkout)).toEqual({ saved: true });
        expect(await repos.checkouts.save(second)).toEqual({ saved: true });
      });

      it('treats a paid checkout as taking the session slot', async () => {
        await repos.checkouts.save(aPaidCheckout());
        const retry = requestedCheckoutOf({
          id: 'co-retry',
          session: 'session-1',
          request: 'pr-retry',
        });
        const refused = await repos.checkouts.save(retry);
        expect(refused.saved).toBe(false);
        if (refused.saved) throw new Error('unreachable');
        expect(refused.refusal).toBe('active-checkout-exists');
      });

      it("lists one buyer's paid purchases newest first, pages by paidAt, and never shows another buyer (#342)", async () => {
        const buyer = merchantId('buyer-one');
        const otherBuyer = merchantId('buyer-two');
        const paidPurchase = (id: string, buyerAccountId: typeof buyer | null, paidAt: Date): Checkout => {
          const base = aPaidCheckout(paidAt).toSnapshot();
          return Checkout.restore({
            ...base,
            id: checkoutId(id),
            sessionId: sessionId(`session-${id}`),
            // Every builder reuses PAYMENT_REQUEST: the column is unique, so each row needs its own.
            paymentRequest: base.paymentRequest && {
              ...base.paymentRequest,
              id: paymentRequestId(`pr-${id}`),
            },
            buyerAccountId,
          });
        };

        const older = new Date('2026-12-01T12:05:00.000Z');
        const newer = new Date('2026-12-01T12:10:00.000Z');
        await repos.checkouts.save(paidPurchase('co-buyer-new', buyer, newer));
        await repos.checkouts.save(paidPurchase('co-buyer-old', buyer, older));
        await repos.checkouts.save(
          paidPurchase('co-other-buyer', otherBuyer, new Date('2026-12-01T12:20:00.000Z')),
        );
        // A checkout created without a buyer (an API client) is nobody's purchase.
        await repos.checkouts.save(paidPurchase('co-anonymous', null, new Date('2026-12-01T12:30:00.000Z')));
        // A requested checkout of the buyer is not a purchase yet.
        await repos.checkouts.save(
          Checkout.restore({
            ...aRequestedCheckout(new Date('2026-12-01T12:40:00.000Z')).toSnapshot(),
            id: checkoutId('co-buyer-requested'),
            sessionId: sessionId('session-co-buyer-requested'),
            buyerAccountId: buyer,
          }),
        );

        const all = await repos.checkouts.listPaidByBuyer(buyer, { limit: 20 });
        expect(all.map((checkout) => checkout.id)).toEqual(['co-buyer-new', 'co-buyer-old']);
        expect(await repos.checkouts.listPaidByBuyer(otherBuyer, { limit: 20 })).toHaveLength(1);
        expect(await repos.checkouts.listPaidByBuyer(merchantId('buyer-unknown'), { limit: 20 })).toEqual([]);

        // `before` is exclusive and dates the page: the newest purchase is not repeated.
        const page = await repos.checkouts.listPaidByBuyer(buyer, { before: newer, limit: 20 });
        expect(page.map((checkout) => checkout.id)).toEqual(['co-buyer-old']);
        expect(await repos.checkouts.listPaidByBuyer(buyer, { limit: 1 })).toHaveLength(1);
      });

      it('lets exactly one of two concurrent inserts for a session win (#174)', async () => {
        const left = requestedCheckoutOf({ id: 'co-left', session: 'session-race', request: 'pr-left' });
        const right = requestedCheckoutOf({ id: 'co-right', session: 'session-race', request: 'pr-right' });

        const results = await Promise.all([repos.checkouts.save(left), repos.checkouts.save(right)]);

        expect(results.map((result) => (result.saved ? 'saved' : result.refusal)).sort()).toEqual([
          'active-checkout-exists',
          'saved',
        ]);
        expect((await repos.checkouts.listRequested()).map((c) => c.id)).toHaveLength(1);
      });

      it('reports a stale checkout save and keeps the winning payment (#175)', async () => {
        const requested = aRequestedCheckout();
        await repos.checkouts.save(requested);
        const now = new Date('2026-12-01T12:01:00.000Z');
        const paid = requested.confirmPayment(
          {
            paymentRequestId: PAYMENT_REQUEST,
            amount: requested.amount,
            reference: 'SPEI-WINNER',
            paidAt: now,
          },
          now,
        );
        const cancelled = requested.fail('cancelled-by-bank', now);
        if (!paid.ok || !cancelled.ok) throw new Error('setup');

        expect(await repos.checkouts.save(paid.value.checkout, requested.version)).toEqual({
          saved: true,
        });
        const stale = await repos.checkouts.save(cancelled.value.checkout, requested.version);
        expect(stale).toMatchObject({ saved: false, refusal: 'stale' });
        if (stale.saved) throw new Error('unreachable');
        // The refused write returns the canonical row: paid, with the winner's reference.
        expect(stale.stored?.status).toBe('paid');
        expect(stale.stored?.payment?.reference).toBe('SPEI-WINNER');

        const stored = await repos.checkouts.findById(requested.id);
        expect(stored?.status).toBe('paid');
        expect(stored?.version).toBe(requested.version + 1);
        expect(await repos.checkouts.listRequested()).toEqual([]);
      });

      it('lists and counts the checkouts that need review, scoped by store and oldest first (#180)', async () => {
        const marked = (id: string, store: typeof DEMO_STORE, at: Date, reason: string): Checkout => {
          const base = aRequestedCheckout().toSnapshot();
          return Checkout.restore({
            ...base,
            id: checkoutId(id),
            sessionId: sessionId(`session-${id}`),
            storeId: store,
            paymentRequest: base.paymentRequest && {
              ...base.paymentRequest,
              id: paymentRequestId(`pr-${id}`),
            },
            needsReview: { reason, outcome: 'paid', recordedAt: at },
          });
        };
        await repos.checkouts.save(
          marked('co-new', DEMO_STORE, new Date('2026-12-01T12:05:00.000Z'), 'invalid-transition'),
        );
        await repos.checkouts.save(
          marked('co-old', DEMO_STORE, new Date('2026-12-01T12:01:00.000Z'), 'amount-mismatch'),
        );
        await repos.checkouts.save(
          marked('co-other', OTHER_STORE, new Date('2026-12-01T12:02:00.000Z'), 'amount-mismatch'),
        );
        // A normal checkout is never listed.
        await repos.checkouts.save(aPaidCheckout());

        const forDemo = await repos.checkouts.findNeedsReview(DEMO_STORE);
        expect(forDemo.map((c) => [c.id, c.needsReview?.reason])).toEqual([
          ['co-old', 'amount-mismatch'],
          ['co-new', 'invalid-transition'],
        ]);
        expect((await repos.checkouts.findNeedsReview(OTHER_STORE)).map((c) => c.id)).toEqual(['co-other']);
        expect(await repos.checkouts.countNeedsReview()).toBe(3);

        // Accepting a later outcome clears the mark: the query stops returning the checkout.
        const cleared = marked(
          'co-new',
          DEMO_STORE,
          new Date('2026-12-01T12:05:00.000Z'),
          'x',
        ).clearNeedsReview();
        await repos.checkouts.save(cleared);
        expect((await repos.checkouts.findNeedsReview(DEMO_STORE)).map((c) => c.id)).toEqual(['co-old']);
        expect(await repos.checkouts.countNeedsReview()).toBe(2);
      });

      it('updates the needs-review mark on a paid checkout without rewriting it (#180)', async () => {
        const paid = aPaidCheckout();
        expect(await repos.checkouts.save(paid)).toEqual({ saved: true });

        await repos.checkouts.markNeedsReview(paid.id, {
          reason: 'invalid-transition',
          outcome: 'expired',
          recordedAt: new Date('2026-12-01T12:02:00.000Z'),
        });
        const stored = await repos.checkouts.findById(paid.id);
        expect(stored?.status).toBe('paid');
        expect(stored?.needsReview).toMatchObject({ reason: 'invalid-transition', outcome: 'expired' });
        expect((await repos.checkouts.findNeedsReview(DEMO_STORE)).map((c) => c.id)).toContain(paid.id);

        // The mark is metadata: the paid-terminal guard still refuses a stale status rewrite.
        expect((await repos.checkouts.save(asStale(paid, 'expired'))).saved).toBe(false);

        await repos.checkouts.clearNeedsReview(paid.id);
        expect((await repos.checkouts.findById(paid.id))?.needsReview).toBeNull();
        // Clearing a missing checkout is a no-op, like the other idempotent writes.
        await repos.checkouts.clearNeedsReview(checkoutId('co-missing'));
      });

      it('deletes old unpaid checkouts but never one referenced by a receipt (#105)', async () => {
        const cutoff = new Date('2026-12-02T00:00:00.000Z');
        const oldUnpaid = requestedCheckoutOf({
          id: 'co-unpaid-old',
          session: 'session-unpaid-old',
          request: 'pr-unpaid-old',
          at: new Date('2026-11-01T00:00:00.000Z'),
        });
        await repos.checkouts.save(oldUnpaid);
        await repos.checkouts.save(
          requestedCheckoutOf({
            id: 'co-unpaid-recent',
            session: 'session-unpaid-recent',
            request: 'pr-unpaid-recent',
            at: new Date('2026-12-03T00:00:00.000Z'),
          }),
        );
        const otherUnpaid = Checkout.restore({
          ...oldUnpaid.toSnapshot(),
          id: checkoutId('co-unpaid-other'),
          storeId: OTHER_STORE,
          sessionId: sessionId('session-unpaid-other'),
          paymentRequest: {
            ...(oldUnpaid.toSnapshot().paymentRequest as NonNullable<
              ReturnType<Checkout['toSnapshot']>['paymentRequest']
            >),
            id: paymentRequestId('pr-unpaid-other'),
          },
        });
        await repos.checkouts.save(otherUnpaid);
        // A paid checkout older than the window, but referenced by a receipt: it must be skipped.
        const paid = Checkout.restore({
          ...aPaidCheckout().toSnapshot(),
          id: checkoutId('co-paid-protected'),
          sessionId: sessionId('session-paid-protected'),
          createdAt: new Date('2026-11-01T00:00:00.000Z'),
        });
        await repos.checkouts.save(paid);
        const issued = Receipt.issue({
          id: receiptId('r-protected'),
          checkout: paid,
          now: new Date('2026-11-01T00:00:00.000Z'),
        });
        if (!issued.ok) throw new Error('setup');
        await repos.receipts.save(issued.value.receipt);

        expect(await repos.checkouts.deleteUnpaidBefore(DEMO_STORE, cutoff, 1)).toBe(1);
        expect(await repos.checkouts.findById(checkoutId('co-unpaid-old'))).toBeNull();
        // The receipt's checkout, the recent one and the other store's all survive.
        expect(await repos.checkouts.findById(checkoutId('co-paid-protected'))).not.toBeNull();
        expect(await repos.checkouts.findById(checkoutId('co-unpaid-recent'))).not.toBeNull();
        expect(await repos.checkouts.findById(checkoutId('co-unpaid-other'))).not.toBeNull();
        expect(await repos.checkouts.deleteUnpaidBefore(DEMO_STORE, cutoff, 10)).toBe(0);
      });
    });

    describe('stores', () => {
      it('round-trips the invoicing setup with certificate metadata only (#122)', async () => {
        const registered = Store.register({
          id: storeId('store-a'),
          name: 'Abarrotes La Esquina',
          branch: null,
          entryCode: unwrapCode('abarrotes'),
          paymentMode: 'demo',
          now: new Date('2026-12-01T10:00:00.000Z'),
        });
        if (!registered.ok) throw new Error('setup');
        const issuer = {
          rfc: 'EKU9003173C9',
          name: 'ESCUELA KEMPER URGATE',
          regime: '601',
          postalCode: '42501',
        };
        const certificate = {
          number: '30001000000500003416',
          rfc: 'EKU9003173C9',
          validFrom: new Date('2026-01-01T00:00:00.000Z'),
          validUntil: new Date('2030-01-01T00:00:00.000Z'),
        };
        const configured = registered.value
          .configureInvoicing(issuer, 'al-tiro', new Date('2026-12-02T10:00:00.000Z'))
          .withInvoicingCertificate(certificate, new Date('2026-12-02T10:05:00.000Z'));
        await repos.stores.save(configured);

        const stored = (await repos.stores.findById(storeId('store-a')))?.invoicing;
        expect(stored).toEqual({
          issuer,
          mode: 'al-tiro',
          certificate,
          updatedAt: new Date('2026-12-02T10:05:00.000Z'),
        });
        expect(stored?.certificate?.validUntil).toBeInstanceOf(Date);
      });

      it('finds a store by id and by entry code, and lists them oldest first', async () => {
        const first = Store.register({
          id: storeId('store-a'),
          name: 'Abarrotes La Esquina',
          branch: null,
          entryCode: unwrapCode('abarrotes'),
          paymentMode: 'demo',
          now: new Date('2026-12-01T10:00:00.000Z'),
        });
        const second = Store.register({
          id: storeId('store-b'),
          name: 'Papelería Centro',
          branch: 'Centro',
          entryCode: unwrapCode('papeleria'),
          paymentMode: 'demo',
          now: new Date('2026-12-01T11:00:00.000Z'),
        });
        if (!first.ok || !second.ok) throw new Error('setup');
        await repos.stores.save(second.value);
        await repos.stores.save(first.value);

        expect((await repos.stores.findById(storeId('store-a')))?.name).toBe('Abarrotes La Esquina');
        expect((await repos.stores.findByEntryCode('papeleria'))?.branch).toBe('Centro');
        expect(await repos.stores.findByEntryCode('nadie')).toBeNull();
        expect((await repos.stores.list()).map((s) => s.id)).toEqual(['store-a', 'store-b']);
      });

      it('keeps the latest version of a store', async () => {
        const registered = Store.register({
          id: storeId('store-a'),
          name: 'Abarrotes',
          branch: null,
          entryCode: unwrapCode('abarrotes'),
          paymentMode: 'demo',
          now: new Date('2026-12-01T10:00:00.000Z'),
        });
        if (!registered.ok) throw new Error('setup');
        await repos.stores.save(registered.value);

        const updated = Store.register({
          id: storeId('store-a'),
          name: 'Abarrotes La Esquina',
          branch: 'Norte',
          entryCode: unwrapCode('abarrotes'),
          paymentMode: 'demo',
          now: new Date('2026-12-01T10:00:00.000Z'),
        });
        if (!updated.ok) throw new Error('setup');
        await repos.stores.save(updated.value);

        expect((await repos.stores.findById(storeId('store-a')))?.displayName).toBe(
          'Abarrotes La Esquina · Norte',
        );
      });

      it('finds a store by its payment account key, and follows key changes', async () => {
        const registered = Store.register({
          id: storeId('store-a'),
          name: 'Abarrotes',
          branch: null,
          entryCode: unwrapCode('abarrotes'),
          paymentMode: 'live',
          now: new Date('2026-12-01T10:00:00.000Z'),
        });
        const keyA = paymentAccount({
          provider: 'pey',
          secretRef: 'store/store-a/pey',
          apiKeyId: 'key_a',
          bankAccountId: 'bank_a',
          connectedAt: new Date(0),
        });
        const keyB = paymentAccount({
          provider: 'pey',
          secretRef: 'store/store-a/pey',
          apiKeyId: 'key_b',
          connectedAt: new Date(0),
        });
        if (!registered.ok || !keyA.ok || !keyB.ok) throw new Error('setup');

        await repos.stores.save(registered.value);
        expect(await repos.stores.findByApiKeyId('key_a')).toBeNull();
        expect(await repos.stores.findByBankAccountId('bank_a')).toBeNull();

        const connected = registered.value.connectPaymentAccount(keyA.value);
        await repos.stores.save(connected);
        const found = await repos.stores.findByApiKeyId('key_a');
        expect(found?.id).toBe('store-a');
        expect(found?.paymentAccount).toEqual(keyA.value);
        // `bank.account.updated` deliveries find their store by the bank account too.
        expect((await repos.stores.findByBankAccountId('bank_a'))?.id).toBe('store-a');
        expect(await repos.stores.findByBankAccountId('bank_unknown')).toBeNull();

        await repos.stores.save(connected.connectPaymentAccount(keyB.value));
        expect(await repos.stores.findByApiKeyId('key_a')).toBeNull();
        expect((await repos.stores.findByApiKeyId('key_b'))?.id).toBe('store-a');
        // The replaced account's bank account no longer selects this store.
        expect(await repos.stores.findByBankAccountId('bank_a')).toBeNull();

        await repos.stores.save(connected.disconnectPaymentAccount());
        expect(await repos.stores.findByApiKeyId('key_b')).toBeNull();
        expect(await repos.stores.findByBankAccountId('bank_a')).toBeNull();
      });

      it('persists a suspended payment account and clears it on resume', async () => {
        const registered = Store.register({
          id: storeId('store-suspended'),
          name: 'Abarrotes',
          branch: null,
          entryCode: unwrapCode('suspendida'),
          paymentMode: 'demo',
          now: new Date('2026-12-01T10:00:00.000Z'),
        });
        const account = paymentAccount({
          provider: 'pey',
          secretRef: 'store/store-suspended/pey',
          apiKeyId: 'key_s',
          connectedAt: new Date(0),
        });
        if (!registered.ok || !account.ok) throw new Error('setup');
        const suspendedAt = new Date('2026-12-02T13:00:00.000Z');
        const suspended = registered.value
          .connectPaymentAccount(account.value)
          .suspend('account-error', suspendedAt);
        await repos.stores.save(suspended);

        const found = await repos.stores.findById(storeId('store-suspended'));
        expect(found?.isSuspended).toBe(true);
        expect(found?.suspensionReason).toBe('account-error');
        expect(found?.paymentAccount?.suspendedAt).toEqual(suspendedAt);

        await repos.stores.save(found ? found.resume() : suspended);
        const resumed = await repos.stores.findById(storeId('store-suspended'));
        expect(resumed?.isSuspended).toBe(false);
        expect(resumed?.paymentAccount?.suspendedAt).toBeNull();
        expect(resumed?.paymentAccount?.suspensionReason).toBeNull();
      });

      it('refuses to give one provider key to two stores', async () => {
        const store = (id: string, code: string) => {
          const registered = Store.register({
            id: storeId(id),
            name: `Tienda ${code}`,
            branch: null,
            entryCode: unwrapCode(code),
            paymentMode: 'live',
            now: new Date('2026-12-01T10:00:00.000Z'),
          });
          const key = paymentAccount({
            provider: 'pey',
            secretRef: `store/${id}/pey`,
            apiKeyId: 'key_shared',
            connectedAt: new Date(0),
          });
          if (!registered.ok || !key.ok) throw new Error('setup');
          return registered.value.connectPaymentAccount(key.value);
        };
        await repos.stores.save(store('store-a', 'tienda-a'));
        await repos.stores.save(store('store-a', 'tienda-a')); // the owner may save again

        await expect(repos.stores.save(store('store-b', 'tienda-b'))).rejects.toBeInstanceOf(
          ApiKeyInUseError,
        );
        expect((await repos.stores.findByApiKeyId('key_shared'))?.id).toBe('store-a');
        expect(await repos.stores.findById(storeId('store-b'))).toBeNull();
      });

      it('lists the stores of one merchant oldest first, with the id as tiebreak', async () => {
        const registered = (id: string, code: string, owner: string | null, now: Date) => {
          const store = Store.register({
            id: storeId(id),
            name: `Tienda ${id}`,
            branch: null,
            entryCode: unwrapCode(code),
            paymentMode: 'demo',
            merchantId: owner === null ? null : merchantId(owner),
            now,
          });
          if (!store.ok) throw new Error('setup');
          return store.value;
        };
        // Same createdAt on purpose: the id decides, so both adapters answer the same order.
        await repos.stores.save(
          registered('store-b', 'tienda-b', 'merchant-a', new Date('2026-12-01T10:00:00.000Z')),
        );
        await repos.stores.save(
          registered('store-a', 'tienda-a', 'merchant-a', new Date('2026-12-01T10:00:00.000Z')),
        );
        await repos.stores.save(
          registered('store-c', 'tienda-c', 'merchant-a', new Date('2026-12-01T12:00:00.000Z')),
        );
        await repos.stores.save(
          registered('store-other', 'tienda-otra', 'merchant-b', new Date('2026-12-01T09:00:00.000Z')),
        );
        // Seeded stores have no owner and must never match a merchant.
        await repos.stores.save(
          registered('store-demo', 'tienda-demo', null, new Date('2026-12-01T08:00:00.000Z')),
        );

        expect((await repos.stores.findByMerchantId(merchantId('merchant-a'))).map((s) => s.id)).toEqual([
          'store-a',
          'store-b',
          'store-c',
        ]);
        expect((await repos.stores.findByMerchantId(merchantId('merchant-b'))).map((s) => s.id)).toEqual([
          'store-other',
        ]);
        expect(await repos.stores.findByMerchantId(merchantId('nadie'))).toEqual([]);
      });

      it('persists the owning merchant and the payment mode', async () => {
        const registered = Store.register({
          id: storeId('store-owned'),
          name: 'Abarrotes de Katia',
          branch: null,
          entryCode: unwrapCode('katia-tienda'),
          paymentMode: 'demo',
          merchantId: merchantId('merchant-a'),
          now: new Date('2026-12-01T10:00:00.000Z'),
        });
        if (!registered.ok) throw new Error('setup');
        await repos.stores.save(registered.value);

        const found = await repos.stores.findById(storeId('store-owned'));
        expect(found?.merchantId).toBe('merchant-a');
        expect(found?.ownedBy(merchantId('merchant-a'))).toBe(true);
        expect(found?.ownedBy(merchantId('merchant-b'))).toBe(false);

        await repos.stores.save(found ? found.withPaymentMode('live') : registered.value);
        expect((await repos.stores.findById(storeId('store-owned')))?.paymentMode).toBe('live');
        expect((await repos.stores.findById(storeId('store-owned')))?.merchantId).toBe('merchant-a');
      });
    });

    describe('audit checks', () => {
      const at = (iso: string) => new Date(iso);

      it('counts checks and mismatches inside the window, per store', async () => {
        const current = { storeId: storeId('store-a') };
        await repos.auditChecks.upsert({
          ...current,
          receiptId: 'r-1',
          id: 'c-1',
          outcome: 'matched',
          totalCentavos: 1_000,
          checkedAt: at('2026-12-01T10:00:00.000Z'),
        });
        await repos.auditChecks.upsert({
          ...current,
          receiptId: 'r-2',
          id: 'c-2',
          outcome: 'mismatch',
          totalCentavos: 2_650,
          checkedAt: at('2026-12-01T11:00:00.000Z'),
        });
        await repos.auditChecks.upsert({
          ...current,
          receiptId: 'r-old',
          id: 'c-3',
          outcome: 'mismatch',
          totalCentavos: 4_200,
          checkedAt: at('2026-11-01T11:00:00.000Z'),
        });
        await repos.auditChecks.upsert({
          storeId: storeId('store-b'),
          receiptId: 'r-2',
          id: 'c-4',
          outcome: 'mismatch',
          totalCentavos: 9_900,
          checkedAt: at('2026-12-01T11:00:00.000Z'),
        });

        expect(await repos.auditChecks.summary(storeId('store-a'), at('2026-11-15T00:00:00.000Z'))).toEqual({
          checks: 2,
          mismatches: 1,
        });
        expect(await repos.auditChecks.summary(storeId('store-b'), at('2026-11-15T00:00:00.000Z'))).toEqual({
          checks: 1,
          mismatches: 1,
        });
        expect(await repos.auditChecks.summary(storeId('store-a'), at('2026-12-02T00:00:00.000Z'))).toEqual({
          checks: 0,
          mismatches: 0,
        });
      });

      it('keeps one row per receipt: a repeat is a no-op and a mismatch is sticky (#307)', async () => {
        const base = { storeId: storeId('store-a'), receiptId: 'r-one', totalCentavos: 2_650 };
        const since = at('2026-11-15T00:00:00.000Z');

        expect(
          await repos.auditChecks.upsert({
            ...base,
            id: 'c-1',
            outcome: 'matched',
            checkedAt: at('2026-12-01T10:00:00.000Z'),
          }),
        ).toBe('created');
        // A double tap or a retry: same outcome, nothing written.
        expect(
          await repos.auditChecks.upsert({
            ...base,
            id: 'c-2',
            outcome: 'matched',
            checkedAt: at('2026-12-01T10:05:00.000Z'),
          }),
        ).toBe('unchanged');
        expect(await repos.auditChecks.summary(storeId('store-a'), since)).toEqual({
          checks: 1,
          mismatches: 0,
        });

        // The reused-pass flow checks the same receipt again and finds a difference: escalate.
        expect(
          await repos.auditChecks.upsert({
            ...base,
            id: 'c-3',
            outcome: 'mismatch',
            checkedAt: at('2026-12-01T11:00:00.000Z'),
          }),
        ).toBe('escalated');
        expect(await repos.auditChecks.summary(storeId('store-a'), since)).toEqual({
          checks: 1,
          mismatches: 1,
        });
        expect(
          (await repos.auditChecks.recent(storeId('store-a'), { since, limit: 10 })).map((check) => ({
            receiptId: check.receiptId,
            outcome: check.outcome,
            checkedAt: check.checkedAt.toISOString(),
          })),
        ).toEqual([{ receiptId: 'r-one', outcome: 'mismatch', checkedAt: '2026-12-01T11:00:00.000Z' }]);

        // A later matched never erases the found difference.
        expect(
          await repos.auditChecks.upsert({
            ...base,
            id: 'c-4',
            outcome: 'matched',
            checkedAt: at('2026-12-01T12:00:00.000Z'),
          }),
        ).toBe('unchanged');
        expect(await repos.auditChecks.summary(storeId('store-a'), since)).toEqual({
          checks: 1,
          mismatches: 1,
        });

        // The key is (store, receipt): another store checks its own receipt with the same id, and
        // a different receipt in this store is its own row.
        expect(
          await repos.auditChecks.upsert({
            storeId: storeId('store-b'),
            receiptId: 'r-one',
            id: 'c-5',
            outcome: 'matched',
            totalCentavos: 1_000,
            checkedAt: at('2026-12-01T12:00:00.000Z'),
          }),
        ).toBe('created');
        expect(
          await repos.auditChecks.upsert({
            storeId: storeId('store-a'),
            receiptId: 'r-two',
            id: 'c-6',
            outcome: 'matched',
            totalCentavos: 1_000,
            checkedAt: at('2026-12-01T12:00:00.000Z'),
          }),
        ).toBe('created');
        expect(await repos.auditChecks.summary(storeId('store-a'), since)).toEqual({
          checks: 2,
          mismatches: 1,
        });
      });

      it('lists the store’s evidence newest first with its amount, inside the window (#85)', async () => {
        const current = { storeId: storeId('store-a') };
        // Distinct receipts (#307). Two checks share an instant: the id breaks the tie, descending.
        for (const check of [
          {
            id: 'c-old',
            receiptId: 'r-old',
            outcome: 'mismatch' as const,
            total: 100,
            iso: '2026-10-01T10:00:00.000Z',
          },
          {
            id: 'c-matched',
            receiptId: 'r-matched',
            outcome: 'matched' as const,
            total: 300,
            iso: '2026-12-01T09:00:00.000Z',
          },
          {
            id: 'c-a',
            receiptId: 'r-a',
            outcome: 'mismatch' as const,
            total: 2_650,
            iso: '2026-12-01T11:00:00.000Z',
          },
          {
            id: 'c-b',
            receiptId: 'r-b',
            outcome: 'mismatch' as const,
            total: 4_200,
            iso: '2026-12-01T12:00:00.000Z',
          },
          {
            id: 'c-c',
            receiptId: 'r-c',
            outcome: 'mismatch' as const,
            total: 5_300,
            iso: '2026-12-01T12:00:00.000Z',
          },
        ]) {
          await repos.auditChecks.upsert({
            ...current,
            receiptId: check.receiptId,
            id: check.id,
            outcome: check.outcome,
            totalCentavos: check.total,
            checkedAt: at(check.iso),
          });
        }
        await repos.auditChecks.upsert({
          storeId: storeId('store-b'),
          receiptId: 'r-2',
          id: 'c-other',
          outcome: 'mismatch',
          totalCentavos: 9_900,
          checkedAt: at('2026-12-01T12:00:00.000Z'),
        });

        const since = at('2026-11-15T00:00:00.000Z');
        const evidence = await repos.auditChecks.recent(storeId('store-a'), {
          since,
          limit: 10,
          outcome: 'mismatch',
        });
        const mapped = evidence.map((check) => ({
          receiptId: check.receiptId,
          totalCentavos: check.totalCentavos,
          outcome: check.outcome,
          checkedAt: check.checkedAt.toISOString(),
        }));
        // `id` is not part of the read model; assert the public shape through the mapping.
        expect(mapped).toEqual([
          {
            receiptId: 'r-c',
            totalCentavos: 5_300,
            outcome: 'mismatch',
            checkedAt: '2026-12-01T12:00:00.000Z',
          },
          {
            receiptId: 'r-b',
            totalCentavos: 4_200,
            outcome: 'mismatch',
            checkedAt: '2026-12-01T12:00:00.000Z',
          },
          {
            receiptId: 'r-a',
            totalCentavos: 2_650,
            outcome: 'mismatch',
            checkedAt: '2026-12-01T11:00:00.000Z',
          },
        ]);

        // The bound applies after ordering; the window excludes the October check.
        expect(
          (
            await repos.auditChecks.recent(storeId('store-a'), {
              since,
              limit: 2,
              outcome: 'mismatch',
            })
          ).map((check) => check.totalCentavos),
        ).toEqual([5_300, 4_200]);
        // Without an outcome the matched check is included too, newest first.
        expect(
          (await repos.auditChecks.recent(storeId('store-a'), { since, limit: 10 })).map(
            (check) => check.outcome,
          ),
        ).toEqual(['mismatch', 'mismatch', 'mismatch', 'matched']);
        // Store scoping: another store's evidence never leaks in.
        expect(
          (await repos.auditChecks.recent(storeId('store-b'), { since, limit: 10 })).map(
            (check) => check.receiptId,
          ),
        ).toEqual(['r-2']);
      });

      it('deletes checks outside the retention window for every store (#85)', async () => {
        const record = (id: string, store: ReturnType<typeof storeId>, iso: string) =>
          repos.auditChecks.upsert({
            id,
            storeId: store,
            receiptId: `r-${id}`,
            outcome: 'mismatch',
            totalCentavos: 1_000,
            checkedAt: at(iso),
          });
        await record('c-a-old', storeId('store-a'), '2026-09-01T00:00:00.000Z');
        await record('c-b-old', storeId('store-b'), '2026-09-01T00:00:00.000Z');
        await record('c-a-new', storeId('store-a'), '2026-12-01T00:00:00.000Z');

        const cutoff = at('2026-10-01T00:00:00.000Z');
        expect(await repos.auditChecks.deleteOlderThan(cutoff)).toBe(2);
        // Idempotent: a second sweep has nothing left to delete.
        expect(await repos.auditChecks.deleteOlderThan(cutoff)).toBe(0);
        expect(
          (
            await repos.auditChecks.recent(storeId('store-a'), {
              since: at('2026-01-01T00:00:00.000Z'),
              limit: 10,
            })
          ).map((check) => check.totalCentavos),
        ).toEqual([1_000]);
      });
    });

    describe('receipts', () => {
      it('round-trips the simulated mark of a receipt (#397)', async () => {
        const simulated = Receipt.issue({
          id: receiptId('r-simulated'),
          checkout: aPaidCheckout(undefined, { simulated: true }),
          now: new Date(),
        });
        if (!simulated.ok) throw new Error('setup');
        expect(await repos.receipts.save(simulated.value.receipt)).toBe('saved');
        const stored = await repos.receipts.findByCheckoutId(simulated.value.receipt.checkoutId);
        expect(stored?.simulated).toBe(true);
        expect(stored?.toSnapshot().simulated).toBe(true);

        // Its own checkout/checkout id, so the one-receipt-per-checkout rule does not hide it.
        const realCheckout = Checkout.restore({
          ...aPaidCheckout().toSnapshot(),
          id: checkoutId('co-real-receipt'),
        });
        const real = Receipt.issue({ id: receiptId('r-real'), checkout: realCheckout, now: new Date() });
        if (!real.ok) throw new Error('setup');
        await repos.receipts.save(real.value.receipt);
        expect((await repos.receipts.findById(real.value.receipt.id))?.simulated).toBe(false);
      });
      it('finds a receipt by id and by checkout, and persists verification count', async () => {
        const issued = Receipt.issue({ id: receiptId('r-1'), checkout: aPaidCheckout(), now: new Date() });
        if (!issued.ok) throw new Error('setup');
        const receipt = issued.value.receipt;
        await repos.receipts.save(receipt);
        expect((await repos.receipts.findByCheckoutId(receipt.checkoutId))?.toSnapshot()).toEqual(
          receipt.toSnapshot(),
        );

        const scanned = receipt.verify({ storeId: DEMO_STORE, now: new Date(), scanId: 'scan-1' }).receipt;
        await repos.receipts.save(scanned);
        expect((await repos.receipts.findById(receipt.id))?.verificationCount).toBe(1);
        expect(await repos.receipts.findById(receiptId('nope'))).toBeNull();
        expect(await repos.receipts.findByCheckoutId(checkoutId('nope'))).toBeNull();
      });

      it('persists the first scan so a retried scan is recognised (#298)', async () => {
        const issued = Receipt.issue({
          id: receiptId('r-scan'),
          checkout: aPaidCheckout(),
          now: new Date('2026-12-01T12:02:00.000Z'),
        });
        if (!issued.ok) throw new Error('setup');
        await repos.receipts.save(issued.value.receipt);

        const firstScanAt = new Date('2026-12-01T12:03:00.000Z');
        const decision = { check: true, reason: 'spot-check' } as const;
        const scanned = issued.value.receipt.verify({
          storeId: DEMO_STORE,
          now: firstScanAt,
          scanId: 'scan-1',
        });
        const decided = scanned.receipt.recordFirstDecision(decision);
        expect(await repos.receipts.save(decided, issued.value.receipt.version)).toBe('saved');

        const stored = await repos.receipts.findById(issued.value.receipt.id);
        expect(stored?.firstScan).toEqual({ scanId: 'scan-1', at: firstScanAt, decision });
        // The reloaded aggregate still treats the same scan as a replay: no second count.
        const replay = stored?.verify({
          storeId: DEMO_STORE,
          now: new Date('2026-12-01T12:04:00.000Z'),
          scanId: 'scan-1',
        });
        expect(replay?.verdict).toBe('valid');
        expect(replay?.receipt.verificationCount).toBe(1);
        expect((await repos.receipts.findById(issued.value.receipt.id))?.firstScan).toEqual({
          scanId: 'scan-1',
          at: firstScanAt,
          decision,
        });
      });

      it('keeps one receipt per checkout when a delivery repeats it (#174)', async () => {
        const first = unwrapReceipt('r-first');
        expect(await repos.receipts.save(first)).toBe('saved');

        // A concurrent delivery issued its own receipt for the same checkout: it must not win.
        const second = Receipt.restore({ ...first.toSnapshot(), id: receiptId('r-second') });
        expect(await repos.receipts.save(second)).toBe('duplicate');
        expect((await repos.receipts.findByCheckoutId(first.checkoutId))?.id).toBe('r-first');
        expect(await repos.receipts.findById(receiptId('r-second'))).toBeNull();

        // Re-saving the owner is an update (e.g. the verification count), not a duplicate.
        const scanned = first.verify({ storeId: DEMO_STORE, now: new Date(), scanId: 'scan-1' }).receipt;
        expect(await repos.receipts.save(scanned)).toBe('saved');
        expect((await repos.receipts.findById(first.id))?.verificationCount).toBe(1);
      });

      it('rejects a stale verification count instead of losing a scan (#175)', async () => {
        const first = unwrapReceipt('r-versioned');
        await repos.receipts.save(first);
        const scan = (now: Date, scanId: string) =>
          first.verify({ storeId: DEMO_STORE, now, scanId }).receipt;
        const left = scan(new Date('2026-12-01T12:03:00.000Z'), 'scan-left');
        const right = scan(new Date('2026-12-01T12:04:00.000Z'), 'scan-right');

        expect(await repos.receipts.save(left, first.version)).toBe('saved');
        expect(await repos.receipts.save(right, first.version)).toBe('stale');
        expect((await repos.receipts.findById(first.id))?.verificationCount).toBe(1);

        // Reload and retry on the fresh snapshot.
        const fresh = await repos.receipts.findById(first.id);
        if (!fresh) throw new Error('setup');
        const retried = fresh.verify({ storeId: DEMO_STORE, now: new Date(), scanId: 'scan-retry' }).receipt;
        expect(await repos.receipts.save(retried, fresh.version)).toBe('saved');
        expect((await repos.receipts.findById(first.id))?.verificationCount).toBe(2);
      });

      it('lists a store receipts issued in [from, to), oldest first (#125)', async () => {
        const at = (iso: string, id: string, store = DEMO_STORE) =>
          Receipt.restore({
            ...unwrapReceipt(id).toSnapshot(),
            storeId: store,
            checkoutId: checkoutId(`c-${id}`),
            issuedAt: new Date(iso),
          });
        await repos.receipts.save(at('2026-12-02T10:00:00.000Z', 'r-late'));
        await repos.receipts.save(at('2026-12-02T06:00:00.000Z', 'r-start'));
        await repos.receipts.save(at('2026-12-03T06:00:00.000Z', 'r-end'));
        await repos.receipts.save(at('2026-12-02T05:59:59.999Z', 'r-before'));
        await repos.receipts.save(at('2026-12-02T09:00:00.000Z', 'r-other', OTHER_STORE));

        const listed = await repos.receipts.listIssuedBetween(
          DEMO_STORE,
          new Date('2026-12-02T06:00:00.000Z'),
          new Date('2026-12-03T06:00:00.000Z'),
        );
        expect(listed.map((r) => r.id)).toEqual(['r-start', 'r-late']);
        expect(listed[0]?.total.centavos).toBe(5_300);
      });

      it('round-trips the tax data snapshotted on receipt lines (#141)', async () => {
        const tax = { productKey: '50202306', unitKey: 'H87', iva: 'rate-16' } as const;
        const base = Receipt.issue({ id: receiptId('r-tax'), checkout: aPaidCheckout(), now: new Date() });
        if (!base.ok) throw new Error('setup');
        const snapshot = base.value.receipt.toSnapshot();
        const receipt = Receipt.restore({
          ...snapshot,
          lines: snapshot.lines.map((line) => ({ ...line, tax })),
        });
        await repos.receipts.save(receipt);
        const stored = await repos.receipts.findById(receiptId('r-tax'));
        expect(stored?.toSnapshot()).toEqual(receipt.toSnapshot());
        expect(stored?.lines.every((line) => line.tax?.iva === 'rate-16')).toBe(true);
      });

      it('deletes a receipt together with its paid checkout, store-scoped and bounded (#105)', async () => {
        const cutoff = new Date('2025-12-02T00:00:00.000Z');
        const at = (iso: string) => new Date(iso);
        const paidOf = (
          id: string,
          session: string,
          createdAt: Date,
          request: string,
          store = DEMO_STORE,
        ): Checkout => {
          const base = aPaidCheckout().toSnapshot();
          return Checkout.restore({
            ...base,
            id: checkoutId(id),
            storeId: store,
            sessionId: sessionId(session),
            createdAt,
            paymentRequest: base.paymentRequest && {
              ...base.paymentRequest,
              id: paymentRequestId(request),
            },
          });
        };
        const receiptOf = (id: string, checkout: Checkout, issuedAt: Date, store = DEMO_STORE) =>
          Receipt.restore({
            ...unwrapReceipt(id).toSnapshot(),
            storeId: store,
            checkoutId: checkout.id,
            issuedAt,
          });

        const oldPair = paidOf(
          'co-pair-old',
          'session-pair-old',
          at('2025-01-01T00:00:00.000Z'),
          'pr-pair-old',
        );
        const newPair = paidOf(
          'co-pair-new',
          'session-pair-new',
          at('2026-01-01T00:00:00.000Z'),
          'pr-pair-new',
        );
        const otherPair = paidOf(
          'co-pair-other',
          'session-pair-other',
          at('2025-01-01T00:00:00.000Z'),
          'pr-pair-other',
          OTHER_STORE,
        );
        await repos.checkouts.save(oldPair);
        await repos.checkouts.save(newPair);
        await repos.checkouts.save(otherPair);
        await repos.receipts.save(receiptOf('r-pair-old', oldPair, at('2025-01-01T00:00:00.000Z')));
        await repos.receipts.save(receiptOf('r-pair-new', newPair, at('2026-01-01T00:00:00.000Z')));
        await repos.receipts.save(
          receiptOf('r-pair-other', otherPair, at('2025-01-01T00:00:00.000Z'), OTHER_STORE),
        );

        expect(await repos.receipts.deleteIssuedBefore(DEMO_STORE, cutoff, 1)).toBe(1);
        // The receipt and the paid checkout it certifies leave together.
        expect(await repos.receipts.findById(receiptId('r-pair-old'))).toBeNull();
        expect(await repos.checkouts.findById(checkoutId('co-pair-old'))).toBeNull();
        // A receipt inside the window and another store's pair are untouched.
        expect(await repos.receipts.findById(receiptId('r-pair-new'))).not.toBeNull();
        expect(await repos.checkouts.findById(checkoutId('co-pair-new'))).not.toBeNull();
        expect(await repos.receipts.findById(receiptId('r-pair-other'))).not.toBeNull();
        expect(await repos.checkouts.findById(checkoutId('co-pair-other'))).not.toBeNull();
        expect(await repos.receipts.deleteIssuedBefore(DEMO_STORE, cutoff, 10)).toBe(0);
      });
    });

    describe('global invoices (#125)', () => {
      const record = (overrides: Partial<GlobalInvoiceRecord> = {}): GlobalInvoiceRecord => ({
        storeId: DEMO_STORE,
        periodKey: 'daily:2026-12-02',
        periodicity: 'daily',
        periodStart: new Date('2026-12-02T06:00:00.000Z'),
        periodEnd: new Date('2026-12-03T06:00:00.000Z'),
        deadline: new Date('2026-12-04T06:00:00.000Z'),
        status: 'pending',
        reason: null,
        receiptIds: [receiptId('r-1'), receiptId('r-2')],
        gross: Money.of(5_300),
        total: null,
        roundingDifference: 1,
        uuid: null,
        stampedAt: null,
        attempts: 1,
        lastError: 'timeout',
        lastAttemptAt: new Date('2026-12-03T07:00:00.000Z'),
        timeZone: 'America/Cancun',
        frozenReceiptIds: [receiptId('r-1')],
        ...overrides,
      });

      it('round-trips a record and replaces it by store and period', async () => {
        await repos.globalInvoices.save(record());
        expect(await repos.globalInvoices.find(DEMO_STORE, 'daily:2026-12-02')).toEqual(record());

        const stamped = record({
          status: 'stamped',
          uuid: 'uuid-1',
          total: Money.of(5_299),
          stampedAt: new Date('2026-12-03T08:00:00.000Z'),
          attempts: 2,
          lastError: null,
        });
        await repos.globalInvoices.save(stamped);
        const found = await repos.globalInvoices.find(DEMO_STORE, 'daily:2026-12-02');
        expect(found).toEqual(stamped);
        expect(found?.gross).toBeInstanceOf(Money);
        expect(found?.periodStart).toBeInstanceOf(Date);
        expect(await repos.globalInvoices.find(OTHER_STORE, 'daily:2026-12-02')).toBeNull();
      });

      it('round-trips a reissue: the intent, the replacement link and the cancellation (#126)', async () => {
        const cancelled = record({
          status: 'cancelled',
          uuid: 'uuid-1',
          total: Money.of(5_299),
          stampedAt: new Date('2026-12-03T08:00:00.000Z'),
          lastError: null,
          frozenReceiptIds: [],
          cancelledAt: new Date('2026-12-05T10:00:00.000Z'),
          reissue: {
            excludedReceiptIds: [receiptId('r-2')],
            replacementKey: 'daily:2026-12-02-r1',
            step: 'done',
            sent: true,
            requestedAt: new Date('2026-12-05T09:00:00.000Z'),
          },
        });
        const replacement = record({
          periodKey: 'daily:2026-12-02-r1',
          status: 'stamped',
          uuid: 'uuid-2',
          receiptIds: [receiptId('r-1')],
          total: Money.of(1_160),
          stampedAt: new Date('2026-12-05T09:30:00.000Z'),
          lastError: null,
          frozenReceiptIds: [],
          replaces: 'daily:2026-12-02',
        });
        await repos.globalInvoices.save(cancelled);
        await repos.globalInvoices.save(replacement);
        const found = await repos.globalInvoices.find(DEMO_STORE, 'daily:2026-12-02');
        expect(found).toEqual(cancelled);
        expect(found?.cancelledAt).toBeInstanceOf(Date);
        expect(found?.reissue?.requestedAt).toBeInstanceOf(Date);
        expect(await repos.globalInvoices.find(DEMO_STORE, 'daily:2026-12-02-r1')).toEqual(replacement);
        // Neither is unfinished work for the job.
        expect(await repos.globalInvoices.listUnfinished()).toEqual([]);

        await repos.globalInvoices.save({ ...replacement, reissue: null });
        expect((await repos.globalInvoices.find(DEMO_STORE, 'daily:2026-12-02-r1'))?.reissue).toBeNull();
      });

      it('tells whether a store has any record, of any status (#146)', async () => {
        expect(await repos.globalInvoices.hasAnyForStore(DEMO_STORE)).toBe(false);
        await repos.globalInvoices.save(record({ storeId: OTHER_STORE, status: 'empty' }));
        expect(await repos.globalInvoices.hasAnyForStore(DEMO_STORE)).toBe(false);
        await repos.globalInvoices.save(record({ status: 'empty' }));
        expect(await repos.globalInvoices.hasAnyForStore(DEMO_STORE)).toBe(true);
      });

      it('lists by store newest first, and unfinished records oldest first across stores', async () => {
        const day = (n: number) => new Date(Date.UTC(2026, 11, n, 6));
        await repos.globalInvoices.save(
          record({ periodKey: 'daily:2026-12-01', periodStart: day(1), status: 'stamped' }),
        );
        await repos.globalInvoices.save(
          record({ periodKey: 'daily:2026-12-03', periodStart: day(3), status: 'blocked' }),
        );
        await repos.globalInvoices.save(record({ periodKey: 'daily:2026-12-02', periodStart: day(2) }));
        await repos.globalInvoices.save(
          record({ storeId: OTHER_STORE, periodKey: 'daily:2026-12-01', periodStart: day(1) }),
        );
        await repos.globalInvoices.save(
          record({
            storeId: OTHER_STORE,
            periodKey: 'daily:2026-12-04',
            periodStart: day(4),
            status: 'empty',
          }),
        );

        expect((await repos.globalInvoices.listByStore(DEMO_STORE)).map((r) => r.periodKey)).toEqual([
          'daily:2026-12-03',
          'daily:2026-12-02',
          'daily:2026-12-01',
        ]);
        expect(
          (await repos.globalInvoices.listUnfinished()).map((r) => `${r.storeId} ${r.periodKey}`),
        ).toEqual([
          `${OTHER_STORE} daily:2026-12-01`,
          `${DEMO_STORE} daily:2026-12-02`,
          `${DEMO_STORE} daily:2026-12-03`,
        ]);
      });
    });

    describe('job leases (#125)', () => {
      const t0 = new Date('2026-12-03T07:00:00.000Z');
      const later = (ms: number) => new Date(t0.getTime() + ms);

      it('gives a free lease to one owner until it expires or is released', async () => {
        expect(await repos.jobLeases.acquire('job', 'a', t0, 60_000)).toBe(true);
        expect(await repos.jobLeases.acquire('job', 'b', later(59_999), 60_000)).toBe(false);
        // The owner can extend its own lease.
        expect(await repos.jobLeases.acquire('job', 'a', later(30_000), 60_000)).toBe(true);
        expect(await repos.jobLeases.acquire('job', 'b', later(60_000), 60_000)).toBe(false);
        expect(await repos.jobLeases.acquire('job', 'b', later(90_000), 60_000)).toBe(true);

        // Only the owner releases.
        await repos.jobLeases.release('job', 'a');
        expect(await repos.jobLeases.acquire('job', 'a', later(100_000), 60_000)).toBe(false);
        await repos.jobLeases.release('job', 'b');
        expect(await repos.jobLeases.acquire('job', 'a', later(100_000), 60_000)).toBe(true);
      });

      it('keeps leases of different names apart', async () => {
        expect(await repos.jobLeases.acquire('one', 'a', t0, 60_000)).toBe(true);
        expect(await repos.jobLeases.acquire('two', 'b', t0, 60_000)).toBe(true);
      });
    });

    describe('provider event deliveries (#222)', () => {
      const t0 = new Date('2026-12-03T07:00:00.000Z');
      const later = (ms: number) => new Date(t0.getTime() + ms);
      const identity = (overrides: { storeId?: StoreId; provider?: string; eventId?: string } = {}) => ({
        storeId: overrides.storeId ?? DEMO_STORE,
        provider: overrides.provider ?? 'pey',
        eventId: overrides.eventId ?? 'evt-1',
      });
      const TTL = 60_000;

      it('claims a delivery once and answers duplicate while the claim is live', async () => {
        expect(await repos.providerEvents.claim(identity(), t0, TTL)).toEqual({ outcome: 'new' });
        expect(await repos.providerEvents.claim(identity(), later(1_000), TTL)).toEqual({
          outcome: 'duplicate',
          reason: 'in-progress',
        });
      });

      it('never re-claims a completed delivery, even after its claim TTL passed', async () => {
        await repos.providerEvents.claim(identity(), t0, TTL);
        await repos.providerEvents.complete(identity());
        // Completion is final whatever the clock says; completing twice stays a no-op.
        expect(await repos.providerEvents.claim(identity(), later(3_600_000), TTL)).toEqual({
          outcome: 'duplicate',
          reason: 'completed',
        });
        await expect(repos.providerEvents.complete(identity())).resolves.toBeUndefined();
        expect(await repos.providerEvents.claim(identity(), later(3_600_000), TTL)).toEqual({
          outcome: 'duplicate',
          reason: 'completed',
        });
      });

      it('re-claims a processing delivery whose claimant died once the TTL passed', async () => {
        expect(await repos.providerEvents.claim(identity(), t0, TTL)).toEqual({ outcome: 'new' });
        // The lease is live until (and including) its expiry instant.
        expect(await repos.providerEvents.claim(identity(), later(TTL - 1), TTL)).toEqual({
          outcome: 'duplicate',
          reason: 'in-progress',
        });
        // Expired: a provider retry may process the delivery again.
        expect(await repos.providerEvents.claim(identity(), later(TTL), TTL)).toEqual({ outcome: 'new' });
      });

      it('releases a failed attempt so the delivery can be retried immediately', async () => {
        await repos.providerEvents.claim(identity(), t0, TTL);
        await repos.providerEvents.release(identity());
        expect(await repos.providerEvents.claim(identity(), later(1_000), TTL)).toEqual({ outcome: 'new' });
        // Releasing a completed delivery cannot re-open it.
        await repos.providerEvents.complete(identity());
        await repos.providerEvents.release(identity());
        expect(await repos.providerEvents.claim(identity(), later(2_000), TTL)).toEqual({
          outcome: 'duplicate',
          reason: 'completed',
        });
      });

      it('keeps the same event id of another store or provider a different delivery', async () => {
        expect(await repos.providerEvents.claim(identity(), t0, TTL)).toEqual({ outcome: 'new' });
        expect(await repos.providerEvents.claim(identity({ storeId: OTHER_STORE }), t0, TTL)).toEqual({
          outcome: 'new',
        });
        expect(await repos.providerEvents.claim(identity({ provider: 'simulated' }), t0, TTL)).toEqual({
          outcome: 'new',
        });
        // Completing one identity does not complete the others.
        await repos.providerEvents.complete(identity());
        expect(
          await repos.providerEvents.claim(identity({ storeId: OTHER_STORE }), later(1_000), TTL),
        ).toEqual({ outcome: 'duplicate', reason: 'in-progress' });
        expect(
          await repos.providerEvents.claim(identity({ provider: 'simulated' }), later(1_000), TTL),
        ).toEqual({ outcome: 'duplicate', reason: 'in-progress' });
      });

      it('gives exactly one winner to two simultaneous claims of one delivery', async () => {
        const [first, second] = await Promise.all([
          repos.providerEvents.claim(identity(), t0, TTL),
          repos.providerEvents.claim(identity(), t0, TTL),
        ]);
        expect([first.outcome, second.outcome].sort()).toEqual(['duplicate', 'new']);
      });

      it('deletes only completed deliveries older than the cutoff, store by store (#283)', async () => {
        const DAY = 24 * 60 * 60 * 1_000;
        const old = identity({ eventId: 'evt-old' });
        const recent = identity({ eventId: 'evt-recent' });
        const processing = identity({ eventId: 'evt-processing' });
        const otherStore = identity({ storeId: OTHER_STORE, eventId: 'evt-old' });

        await repos.providerEvents.claim(old, t0, TTL);
        await repos.providerEvents.complete(old);
        // Claimed two days later: outside the one-day cutoff.
        await repos.providerEvents.claim(recent, later(2 * DAY), TTL);
        await repos.providerEvents.complete(recent);
        // A processing claim whose lease expired is not retention's: the provider retry may use it.
        await repos.providerEvents.claim(processing, t0, TTL);
        // Completed and old, but another store must not lose its identity.
        await repos.providerEvents.claim(otherStore, t0, TTL);
        await repos.providerEvents.complete(otherStore);

        const cutoff = later(DAY);
        expect(await repos.providerEvents.deleteCompletedBefore(DEMO_STORE, cutoff, 10)).toBe(1);
        // Idempotent: there is nothing else to delete inside this store and window.
        expect(await repos.providerEvents.deleteCompletedBefore(DEMO_STORE, cutoff, 10)).toBe(0);

        // The deleted identity is claimable again; the others keep their state.
        expect(await repos.providerEvents.claim(old, later(3 * DAY), TTL)).toEqual({ outcome: 'new' });
        expect(await repos.providerEvents.claim(recent, later(3 * DAY), TTL)).toEqual({
          outcome: 'duplicate',
          reason: 'completed',
        });
        expect(await repos.providerEvents.claim(processing, later(3 * DAY), TTL)).toEqual({
          outcome: 'new',
        });
        expect(await repos.providerEvents.claim(otherStore, later(3 * DAY), TTL)).toEqual({
          outcome: 'duplicate',
          reason: 'completed',
        });
      });

      it('deletes at most the requested number of completed deliveries (#283)', async () => {
        const DAY = 24 * 60 * 60 * 1_000;
        for (const eventId of ['evt-a', 'evt-b', 'evt-c']) {
          const row = identity({ eventId });
          await repos.providerEvents.claim(row, t0, TTL);
          await repos.providerEvents.complete(row);
        }
        expect(await repos.providerEvents.deleteCompletedBefore(DEMO_STORE, later(DAY), 2)).toBe(2);
        expect(await repos.providerEvents.deleteCompletedBefore(DEMO_STORE, later(DAY), 2)).toBe(1);
        expect(await repos.providerEvents.deleteCompletedBefore(DEMO_STORE, later(DAY), 2)).toBe(0);
      });
    });

    describe('merchants', () => {
      const aMerchant = (
        id: string,
        email: string,
        overrides: { role?: AccountRole; employer?: MerchantId; now?: Date } = {},
      ) => {
        const merchant = Merchant.register({
          id: merchantId(id),
          name: `Comercio ${id}`,
          email,
          password: { hash: 'a'.repeat(128), salt: 'b'.repeat(32) },
          ...(overrides.role === undefined ? {} : { role: overrides.role }),
          ...(overrides.employer === undefined ? {} : { employerId: overrides.employer }),
          now: overrides.now ?? new Date('2026-12-01T10:00:00.000Z'),
        });
        if (!merchant.ok) throw new Error(`fixture: ${merchant.error}`);
        return merchant.value;
      };

      it('saves, finds by id and by email, and updates', async () => {
        const merchant = aMerchant('merchant-a', 'katia@example.com');
        await repos.merchants.save(merchant);

        expect((await repos.merchants.findById(merchantId('merchant-a')))?.toSnapshot()).toEqual(
          merchant.toSnapshot(),
        );
        expect((await repos.merchants.findByEmail('katia@example.com'))?.id).toBe('merchant-a');
        expect(await repos.merchants.findByEmail('otra@example.com')).toBeNull();
        expect(await repos.merchants.findById(merchantId('nadie'))).toBeNull();

        await repos.merchants.save(
          Merchant.restore({ ...merchant.toSnapshot(), name: 'Comercio Renombrado' }),
        );
        expect((await repos.merchants.findById(merchant.id))?.name).toBe('Comercio Renombrado');
      });

      it('refuses to give one email to two accounts', async () => {
        await repos.merchants.save(aMerchant('merchant-a', 'katia@example.com'));
        await expect(
          repos.merchants.save(aMerchant('merchant-b', 'katia@example.com')),
        ).rejects.toBeInstanceOf(EmailInUseError);
        expect(await repos.merchants.findById(merchantId('merchant-b'))).toBeNull();
        // The owner may save itself again.
        await expect(
          repos.merchants.save(aMerchant('merchant-a', 'katia@example.com')),
        ).resolves.toBeUndefined();
      });

      it('lists every account oldest first', async () => {
        await repos.merchants.save(
          aMerchant('merchant-new', 'nueva@example.com', {
            now: new Date('2026-12-01T11:00:00.000Z'),
          }),
        );
        await repos.merchants.save(
          aMerchant('merchant-old', 'vieja@example.com', {
            now: new Date('2026-12-01T09:00:00.000Z'),
          }),
        );

        expect((await repos.merchants.list()).map((merchant) => merchant.id)).toEqual([
          'merchant-old',
          'merchant-new',
        ]);
      });

      it('breaks a createdAt tie by code unit of the id, matching the SQLite BINARY order', async () => {
        const sameInstant = new Date('2026-12-01T10:00:00.000Z');
        // Inserted in an order that is neither the createdAt order nor the code-unit order.
        await repos.merchants.save(
          aMerchant('merchant-late', 'late@example.com', {
            now: new Date('2026-12-01T12:00:00.000Z'),
          }),
        );
        await repos.merchants.save(
          aMerchant('merchant-c', 'c@example.com', { now: new Date('2026-12-01T11:00:00.000Z') }),
        );
        await repos.merchants.save(
          aMerchant('Merchant-Z', 'z@example.com', { now: new Date('2026-12-01T11:00:00.000Z') }),
        );
        await repos.merchants.save(aMerchant('merchant-b', 'b@example.com', { now: sameInstant }));
        await repos.merchants.save(aMerchant('merchant-a', 'a@example.com', { now: sameInstant }));

        // `Merchant-Z` sorts before `merchant-c` by code unit (uppercase 77 < lowercase 109);
        // `localeCompare` would answer the opposite, so this pins both adapters together.
        expect((await repos.merchants.list()).map((merchant) => merchant.id)).toEqual([
          'merchant-a',
          'merchant-b',
          'Merchant-Z',
          'merchant-c',
          'merchant-late',
        ]);
      });

      it('round-trips the role and employer of a buyer and a reviewer', async () => {
        await repos.merchants.save(aMerchant('merchant-buyer', 'compra@example.com', { role: 'buyer' }));
        await repos.merchants.save(
          aMerchant('merchant-reviewer', 'revisa@example.com', {
            role: 'reviewer',
            employer: merchantId('merchant-seller'),
          }),
        );

        const buyer = await repos.merchants.findById(merchantId('merchant-buyer'));
        expect(buyer?.role).toBe('buyer');
        expect(buyer?.storeId).toBeNull();
        expect(buyer?.employerId).toBeNull();

        const reviewer = await repos.merchants.findById(merchantId('merchant-reviewer'));
        expect(reviewer?.role).toBe('reviewer');
        // A reviewer's stores are assignments, not a field on the account (#336).
        expect(reviewer?.storeId).toBeNull();
        expect(reviewer?.employerId).toBe('merchant-seller');
      });

      it('keeps the legacy store id of a restored reviewer so migration 22 can copy it', async () => {
        const legacy = Merchant.restore({
          id: merchantId('merchant-legacy-reviewer'),
          name: 'Revisor',
          email: 'revisor@example.com',
          password: { hash: 'a'.repeat(128), salt: 'b'.repeat(32) },
          role: 'reviewer',
          storeId: DEMO_STORE,
          createdAt: new Date('2026-12-01T10:00:00.000Z'),
        });
        await repos.merchants.save(legacy);
        expect((await repos.merchants.findById(legacy.id))?.storeId).toBe(DEMO_STORE);
      });
    });

    describe('merchant identities', () => {
      const anIdentity = (
        subject: string,
        merchant: string,
        overrides: { email?: string; now?: Date } = {},
      ) => {
        const identity = MerchantIdentity.link({
          provider: GOOGLE_IDENTITY_PROVIDER,
          subject,
          merchantId: merchantId(merchant),
          email: overrides.email ?? 'katia@example.com',
          now: overrides.now ?? new Date('2026-12-01T10:00:00.000Z'),
        });
        if (!identity.ok) throw new Error(`fixture: ${identity.error}`);
        return identity.value;
      };

      it('saves and finds an identity by provider and subject, with a normalized email', async () => {
        const identity = anIdentity('google-subject-1', 'merchant-a', { email: '  KATIA@Example.COM ' });
        await repos.merchantIdentities.save(identity);

        const found = await repos.merchantIdentities.find(GOOGLE_IDENTITY_PROVIDER, 'google-subject-1');
        expect(found?.toSnapshot()).toEqual(identity.toSnapshot());
        expect(found?.merchantId).toBe('merchant-a');
        expect(found?.email).toBe('katia@example.com');
        expect(await repos.merchantIdentities.find(GOOGLE_IDENTITY_PROVIDER, 'otro-sujeto')).toBeNull();
      });

      it('keeps one row per (provider, subject) and is idempotent for the same merchant', async () => {
        const first = anIdentity('google-subject-1', 'merchant-a');
        await repos.merchantIdentities.save(first);
        // The same identity saved again (e.g. a retried sign-in) is not an error and does not dup.
        await expect(repos.merchantIdentities.save(first)).resolves.toBeUndefined();
        expect(
          (await repos.merchantIdentities.find(GOOGLE_IDENTITY_PROVIDER, 'google-subject-1'))?.toSnapshot(),
        ).toEqual(first.toSnapshot());

        const movedEmail = anIdentity('google-subject-1', 'merchant-a', {
          email: 'nueva@example.com',
          now: new Date('2026-12-02T10:00:00.000Z'),
        });
        await repos.merchantIdentities.save(movedEmail);
        const stored = await repos.merchantIdentities.find(GOOGLE_IDENTITY_PROVIDER, 'google-subject-1');
        expect(stored?.merchantId).toBe('merchant-a');
        expect(stored?.email).toBe('nueva@example.com');
        expect(stored?.createdAt).toEqual(new Date('2026-12-02T10:00:00.000Z'));
      });

      it('refuses to give one provider subject to another merchant', async () => {
        await repos.merchantIdentities.save(anIdentity('google-subject-1', 'merchant-a'));
        await expect(
          repos.merchantIdentities.save(anIdentity('google-subject-1', 'merchant-b')),
        ).rejects.toBeInstanceOf(IdentityInUseError);
        // The owner is untouched.
        expect(
          (await repos.merchantIdentities.find(GOOGLE_IDENTITY_PROVIDER, 'google-subject-1'))?.merchantId,
        ).toBe('merchant-a');
        // The same merchant may hold a second identity (another provider/subject later).
        await expect(
          repos.merchantIdentities.save(anIdentity('google-subject-2', 'merchant-a')),
        ).resolves.toBeUndefined();
      });
    });

    describe('merchant sessions', () => {
      const aSession = (tokenHash: string, expiresAt: Date) => {
        const session = MerchantSession.restore({
          tokenHash,
          merchantId: merchantId('merchant-a'),
          createdAt: new Date('2026-12-01T10:00:00.000Z'),
          expiresAt,
        });
        return session;
      };
      const digest = (character: string) => character.repeat(64);

      it('saves and finds a session by token digest', async () => {
        const session = aSession(digest('a'), new Date('2026-12-01T22:00:00.000Z'));
        await repos.merchantSessions.save(session);

        expect((await repos.merchantSessions.findByTokenHash(digest('a')))?.toSnapshot()).toEqual(
          session.toSnapshot(),
        );
        expect(await repos.merchantSessions.findByTokenHash(digest('b'))).toBeNull();
      });

      it('deletes only the sessions that have expired at the given instant', async () => {
        const expired = aSession(digest('c'), new Date('2026-12-01T11:00:00.000Z'));
        const live = aSession(digest('d'), new Date('2026-12-02T00:00:00.000Z'));
        await repos.merchantSessions.save(expired);
        await repos.merchantSessions.save(live);

        expect(await repos.merchantSessions.deleteExpired(new Date('2026-12-01T12:00:00.000Z'))).toBe(1);
        expect(await repos.merchantSessions.findByTokenHash(digest('c'))).toBeNull();
        expect((await repos.merchantSessions.findByTokenHash(digest('d')))?.merchantId).toBe('merchant-a');
      });

      it('revokes exactly one session by digest and is idempotent (sign-out)', async () => {
        const revoked = aSession(digest('e'), new Date('2026-12-02T00:00:00.000Z'));
        const kept = aSession(digest('f'), new Date('2026-12-02T00:00:00.000Z'));
        await repos.merchantSessions.save(revoked);
        await repos.merchantSessions.save(kept);

        await repos.merchantSessions.deleteByTokenHash(digest('e'));
        expect(await repos.merchantSessions.findByTokenHash(digest('e'))).toBeNull();
        expect((await repos.merchantSessions.findByTokenHash(digest('f')))?.tokenHash).toBe(digest('f'));

        // Signing out twice, or with a credential that no longer exists, is not an error.
        await expect(repos.merchantSessions.deleteByTokenHash(digest('e'))).resolves.toBeUndefined();
        await expect(repos.merchantSessions.deleteByTokenHash(digest('9'))).resolves.toBeUndefined();
        expect((await repos.merchantSessions.findByTokenHash(digest('f')))?.tokenHash).toBe(digest('f'));
      });

      it('rejects a stale session save (#175)', async () => {
        const session = aSession(digest('7'), new Date('2026-12-02T00:00:00.000Z'));
        await repos.merchantSessions.save(session);
        expect(await repos.merchantSessions.save(session, session.version)).toBe('saved');
        expect(await repos.merchantSessions.save(session, session.version + 1)).toBe('stale');
        expect((await repos.merchantSessions.findByTokenHash(digest('7')))?.tokenHash).toBe(digest('7'));
      });
    });

    describe('metrics', () => {
      /** A paid checkout with its own id and payment time (the builders share one id). */
      const paidCheckoutWith = (id: string, paidAt: Date, store: typeof DEMO_STORE = DEMO_STORE) => {
        const base = aPaidCheckout(paidAt);
        return Checkout.restore({ ...base.toSnapshot(), id: checkoutId(id), storeId: store });
      };
      const receiptFor = (checkout: Checkout, id: string, issuedAt: Date) => {
        const issued = Receipt.issue({ id: receiptId(id), checkout, now: issuedAt });
        if (!issued.ok) throw new Error(issued.error);
        return issued.value.receipt;
      };

      /** The local (America/Mexico_City) day of 2026-12-02, as UTC instants. */
      const WINDOW = {
        from: new Date('2026-12-02T06:00:00.000Z'),
        to: new Date('2026-12-03T06:00:00.000Z'),
      };
      const emptyHours = Array.from({ length: 24 }, (_, hour) => ({
        hour,
        transactions: 0,
        salesCentavos: 0,
      }));

      it('answers zeros and 24 empty hour buckets for a store without sales', async () => {
        expect(await repos.metrics.read(DEMO_STORE, WINDOW, DEFAULT_TIME_ZONE)).toEqual({
          salesCentavos: 0,
          transactions: 0,
          simulatedSalesCentavos: 0,
          simulatedTransactions: 0,
          byHour: emptyHours,
          checks: { total: 0, matched: 0, mismatch: 0 },
        });
      });

      it('splits simulated receipts and their checks from the real numbers (#397)', async () => {
        const at = (iso: string) => new Date(iso);
        const realCheckout = paidCheckoutWith('co-real', at('2026-12-02T18:00:00.000Z'));
        const simulatedCheckout = Checkout.restore({
          ...aPaidCheckout(at('2026-12-02T18:20:00.000Z'), { simulated: true }).toSnapshot(),
          id: checkoutId('co-simulated'),
          storeId: DEMO_STORE,
        });
        await repos.receipts.save(receiptFor(realCheckout, 're-real', at('2026-12-02T18:00:00.000Z')));
        await repos.receipts.save(
          receiptFor(simulatedCheckout, 're-simulated', at('2026-12-02T18:20:00.000Z')),
        );
        for (const [id, receiptIdValue] of [
          ['check-real', 're-real'],
          ['check-simulated', 're-simulated'],
        ] as const) {
          await repos.auditChecks.upsert({
            id,
            storeId: DEMO_STORE,
            receiptId: receiptIdValue,
            outcome: 'matched',
            totalCentavos: 5_300,
            checkedAt: at('2026-12-02T19:00:00.000Z'),
          });
        }

        // A live store's dashboard: real numbers only, simulated reported apart, and the
        // simulated pass's check is not real-sale evidence.
        const live = await repos.metrics.read(DEMO_STORE, WINDOW, DEFAULT_TIME_ZONE);
        expect(live).toEqual({
          salesCentavos: 5_300,
          transactions: 1,
          simulatedSalesCentavos: 5_300,
          simulatedTransactions: 1,
          byHour: emptyHours.map((bucket) =>
            bucket.hour === 12 ? { hour: 12, transactions: 1, salesCentavos: 5_300 } : bucket,
          ),
          checks: { total: 1, matched: 1, mismatch: 0 },
        });

        // A demo store's own dashboard: it only has simulated sales, so they count as before.
        const demo = await repos.metrics.read(DEMO_STORE, WINDOW, DEFAULT_TIME_ZONE, {
          includeSimulated: true,
        });
        expect(demo).toMatchObject({
          salesCentavos: 10_600,
          transactions: 2,
          simulatedSalesCentavos: 5_300,
          simulatedTransactions: 1,
          checks: { total: 2, matched: 2, mismatch: 0 },
        });
        expect(demo.byHour[12]).toEqual({ hour: 12, transactions: 2, salesCentavos: 10_600 });
      });
      it('aggregates sales, local hour buckets and checks inside the half-open window, per store', async () => {
        // 2026-12-03T05:30Z is 23:30 on Dec 2 in Mexico City; 18:15Z is 12:15.
        const evening = receiptFor(
          paidCheckoutWith('co-evening', new Date('2026-12-03T05:30:00.000Z')),
          're-evening',
          new Date('2026-12-03T05:30:00.000Z'),
        );
        const noon = receiptFor(
          paidCheckoutWith('co-noon', new Date('2026-12-02T18:15:00.000Z')),
          're-noon',
          new Date('2026-12-02T18:15:00.000Z'),
        );
        // Exactly at the start (local midnight) counts; exactly at the end does not.
        const midnight = receiptFor(
          paidCheckoutWith('co-midnight', new Date('2026-12-02T06:00:00.000Z')),
          're-midnight',
          new Date('2026-12-02T06:00:00.000Z'),
        );
        const nextMidnight = receiptFor(
          paidCheckoutWith('co-next-midnight', new Date('2026-12-03T06:00:00.000Z')),
          're-next-midnight',
          new Date('2026-12-03T06:00:00.000Z'),
        );
        const otherStore = receiptFor(
          paidCheckoutWith('co-other', new Date('2026-12-02T18:00:00.000Z'), OTHER_STORE),
          're-other',
          new Date('2026-12-02T18:00:00.000Z'),
        );
        for (const receipt of [evening, noon, midnight, nextMidnight, otherStore]) {
          await repos.receipts.save(receipt);
        }
        await repos.auditChecks.upsert({
          id: 'check-1',
          storeId: DEMO_STORE,
          receiptId: midnight.id,
          outcome: 'matched',
          totalCentavos: 5_300,
          checkedAt: new Date('2026-12-02T20:00:00.000Z'),
        });
        await repos.auditChecks.upsert({
          id: 'check-2',
          storeId: DEMO_STORE,
          receiptId: noon.id,
          outcome: 'mismatch',
          totalCentavos: 5_300,
          checkedAt: new Date('2026-12-02T21:00:00.000Z'),
        });
        await repos.auditChecks.upsert({
          id: 'check-3',
          storeId: DEMO_STORE,
          receiptId: noon.id,
          outcome: 'matched',
          totalCentavos: 5_300,
          checkedAt: new Date('2026-12-03T06:00:00.000Z'),
        });

        const sample = await repos.metrics.read(DEMO_STORE, WINDOW, DEFAULT_TIME_ZONE);
        expect(sample.transactions).toBe(3);
        expect(sample.salesCentavos).toBe(5_300 * 3);
        expect(sample.byHour[23]).toEqual({ hour: 23, transactions: 1, salesCentavos: 5_300 });
        expect(sample.byHour[12]).toEqual({ hour: 12, transactions: 1, salesCentavos: 5_300 });
        expect(sample.byHour[0]).toEqual({ hour: 0, transactions: 1, salesCentavos: 5_300 });
        expect(sample.byHour.reduce((sum, bucket) => sum + bucket.transactions, 0)).toBe(3);
        expect(sample.checks).toEqual({ total: 2, matched: 1, mismatch: 1 });
      });

      it('reconciles the receipts with the paid checkouts of the same window', async () => {
        const checkout = paidCheckoutWith('co-reconcile', new Date('2026-12-02T18:10:00.000Z'));
        await repos.checkouts.save(checkout);
        await repos.receipts.save(receiptFor(checkout, 're-reconcile', new Date('2026-12-02T18:10:00.000Z')));

        const sample = await repos.metrics.read(DEMO_STORE, WINDOW, DEFAULT_TIME_ZONE);
        const stored = await repos.checkouts.findById(checkout.id);
        expect(stored?.status).toBe('paid');
        expect(sample.transactions).toBe(1);
        expect(sample.salesCentavos).toBe(stored?.amount.centavos);
      });
    });
    describe('merchant staff (#336)', () => {
      const NOW = new Date('2026-12-01T12:00:00.000Z');
      const SELLER = merchantId('merchant-seller');
      const OTHER_SELLER = merchantId('merchant-other');

      const reviewerOf = (id: string, employer: MerchantId): Merchant => {
        const created = Merchant.register({
          id: merchantId(id),
          name: `Revisor ${id}`,
          email: `${id}@example.com`,
          password: { hash: 'h', salt: 's' },
          role: 'reviewer',
          employerId: employer,
          now: NOW,
        });
        if (!created.ok) throw new Error(`fixture: ${created.error}`);
        return created.value;
      };

      const sessionOf = (token: string, merchant: MerchantId) => {
        const issued = MerchantSession.issue({ merchantId: merchant, tokenHash: token, now: NOW });
        if (!issued.ok) throw new Error(`fixture: ${issued.error}`);
        return issued.value;
      };

      it('lists the reviewers of one seller oldest first and never another seller’s', async () => {
        await repos.merchants.save(reviewerOf('rev-b', SELLER));
        await repos.merchants.save(reviewerOf('rev-a', SELLER));
        await repos.merchants.save(reviewerOf('rev-other', OTHER_SELLER));

        expect((await repos.merchants.listByEmployer(SELLER)).map((account) => account.id)).toEqual([
          'rev-a',
          'rev-b',
        ]);
        expect((await repos.merchants.listByEmployer(OTHER_SELLER)).map((account) => account.id)).toEqual([
          'rev-other',
        ]);
        expect(await repos.merchants.listByEmployer(merchantId('nobody'))).toEqual([]);
      });

      it('replaces the assignments of one reviewer atomically and reads them both ways', async () => {
        const stores = [storeId('store-b'), storeId('store-a')];
        await repos.reviewerAssignments.replace(merchantId('rev-1'), stores, SELLER, NOW);

        expect((await repos.reviewerAssignments.storesOf(merchantId('rev-1'))).map(String)).toEqual([
          'store-a',
          'store-b',
        ]);
        expect((await repos.reviewerAssignments.reviewersOf(storeId('store-a'))).map(String)).toEqual([
          'rev-1',
        ]);
        expect(await repos.reviewerAssignments.reviewersOf(storeId('store-missing'))).toEqual([]);

        // Replacing drops the stores left out of the new list, in one write.
        await repos.reviewerAssignments.replace(
          merchantId('rev-1'),
          [storeId('store-c')],
          SELLER,
          new Date('2026-12-02T12:00:00.000Z'),
        );
        expect((await repos.reviewerAssignments.storesOf(merchantId('rev-1'))).map(String)).toEqual([
          'store-c',
        ]);
        expect(await repos.reviewerAssignments.reviewersOf(storeId('store-a'))).toEqual([]);
        expect((await repos.reviewerAssignments.reviewersOf(storeId('store-c'))).map(String)).toEqual([
          'rev-1',
        ]);
      });

      it('removes every assignment of a reviewer', async () => {
        await repos.reviewerAssignments.replace(
          merchantId('rev-2'),
          [storeId('store-a'), storeId('store-b')],
          SELLER,
          NOW,
        );
        await repos.reviewerAssignments.removeAll(merchantId('rev-2'));
        expect(await repos.reviewerAssignments.storesOf(merchantId('rev-2'))).toEqual([]);
        expect(await repos.reviewerAssignments.reviewersOf(storeId('store-a'))).toEqual([]);
        // Idempotent: removing again is not an error.
        await repos.reviewerAssignments.removeAll(merchantId('rev-2'));
      });

      it('deletes every session of one account and keeps the others', async () => {
        await repos.merchantSessions.save(sessionOf('a'.repeat(64), merchantId('rev-3')));
        await repos.merchantSessions.save(sessionOf('b'.repeat(64), merchantId('rev-3')));
        await repos.merchantSessions.save(sessionOf('c'.repeat(64), merchantId('rev-4')));

        await repos.merchantSessions.deleteByMerchantId(merchantId('rev-3'));
        expect(await repos.merchantSessions.findByTokenHash('a'.repeat(64))).toBeNull();
        expect(await repos.merchantSessions.findByTokenHash('b'.repeat(64))).toBeNull();
        expect(await repos.merchantSessions.findByTokenHash('c'.repeat(64))).not.toBeNull();
        // Idempotent for an account with no sessions.
        await repos.merchantSessions.deleteByMerchantId(merchantId('rev-4'));
      });

      it('counts one reviewer’s checks inside the window', async () => {
        const at = (iso: string) => new Date(iso);
        const reviewerA = merchantId('rev-a');
        const reviewerB = merchantId('rev-b');
        await repos.auditChecks.upsert({
          id: 'c-a-1',
          storeId: storeId('store-a'),
          receiptId: 'r-a-1',
          outcome: 'matched',
          totalCentavos: 100,
          checkedAt: at('2026-12-01T10:00:00.000Z'),
          reviewerAccountId: reviewerA,
        });
        await repos.auditChecks.upsert({
          id: 'c-a-2',
          storeId: storeId('store-b'),
          receiptId: 'r-a-2',
          outcome: 'mismatch',
          totalCentavos: 200,
          checkedAt: at('2026-12-01T11:00:00.000Z'),
          reviewerAccountId: reviewerA,
        });
        await repos.auditChecks.upsert({
          id: 'c-b-1',
          storeId: storeId('store-a'),
          receiptId: 'r-b-1',
          outcome: 'matched',
          totalCentavos: 300,
          checkedAt: at('2026-12-01T11:30:00.000Z'),
          reviewerAccountId: reviewerB,
        });
        await repos.auditChecks.upsert({
          id: 'c-a-old',
          storeId: storeId('store-a'),
          receiptId: 'r-a-old',
          outcome: 'matched',
          totalCentavos: 400,
          checkedAt: at('2026-11-01T10:00:00.000Z'),
          reviewerAccountId: reviewerA,
        });

        const since = at('2026-11-15T00:00:00.000Z');
        const counts = await repos.auditChecks.countByReviewer([reviewerA, reviewerB], since);
        expect(counts.get(reviewerA)).toBe(2);
        expect(counts.get(reviewerB)).toBe(1);
        expect((await repos.auditChecks.countByReviewer([reviewerA], since)).get(reviewerA)).toBe(2);
        expect(await repos.auditChecks.countByReviewer([], since)).toEqual(new Map());
      });
    });
  });
}
