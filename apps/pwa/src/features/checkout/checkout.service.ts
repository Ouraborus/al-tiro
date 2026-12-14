import type { CartDto, CheckoutDto, SessionDto } from '@al-tiro/contracts';
import type { AppServices } from '../../app/composition-root';
import type { ApiErrorCode, PaymentOutcome } from '../../services/api/shopper-api';
import { isEndedVisit, isValidPhone, stateFor, type CheckoutState } from './checkout-state';

/**
 * Why the charge could not be sent. `api` carries the stable code and status of the refusal;
 * the view classifies it with the shared error system (ADR-0015) instead of mapping it here.
 */
export type PayFailure =
  | { readonly kind: 'invalid-phone' }
  | { readonly kind: 'expired-visit' }
  | { readonly kind: 'empty' }
  /** Scans kept offline still have not reached the server, so the amount is not final (#305). */
  | { readonly kind: 'pending-scans'; readonly pending: number }
  | {
      readonly kind: 'api';
      readonly code: ApiErrorCode;
      readonly status: number;
      readonly requestId: string | null;
      readonly retryAfterSeconds: number | null;
    };

export type PayResult =
  { readonly ok: true; readonly state: CheckoutState } | { readonly ok: false; readonly failure: PayFailure };

/** The payment screen's use of the app services. No DOM. */
export class CheckoutService {
  constructor(private readonly services: AppServices) {}

  session(): SessionDto | null {
    return this.services.session.load();
  }

  entryCode(): string | null {
    return this.services.session.entryCode();
  }

  get online(): boolean {
    return this.services.connectivity.online;
  }

  rememberedPhone(): string | null {
    return this.services.preferences.paymentPhone();
  }

  /**
   * Where the visit stands: a payment in progress (or just paid) is resumed after a reload or a
   * trip to the bank app; otherwise the cart is reviewed for a new payment.
   */
  async load(): Promise<CheckoutState> {
    const session = this.session();
    if (!session) return { kind: 'expired-visit' };
    const { api } = this.services;

    if (this.online) {
      // Read the cart first: an open cart has no checkout, and asking for one would log an
      // expected 404 on every first visit (#259). A locked cart means a CoDi request exists.
      const cart = await api.getCart(session.sessionId);
      if (cart.ok) {
        this.services.session.saveCart(cart.value);
        if (cart.value.status === 'locked') {
          const checkout = await api.getCheckout(session.sessionId);
          if (
            checkout.ok &&
            (checkout.value.status === 'requested' ||
              checkout.value.status === 'created' ||
              checkout.value.status === 'paid')
          ) {
            this.services.session.markPaymentRequested();
            this.markPaid(checkout.value);
            return stateFor(checkout.value);
          }
        }
        return this.reviewState(cart.value, session.sessionId);
      }
      if (isEndedVisit(cart.error)) {
        // The visit ended: drop the scans that were waiting for it (#195).
        this.services.scans.discard(session.sessionId);
        return { kind: 'expired-visit' };
      }
    }
    return this.reviewState(session.cart, session.sessionId);
  }

  /**
   * The review state for a cart, unless scans are still queued on the phone: then the total is
   * stale and the charge must wait for the queue (#305), exactly like the cart screen's `payBlock`.
   */
  private reviewState(cart: CartDto, sessionId: string): CheckoutState {
    const pending = this.services.scans.pending(sessionId);
    if (pending > 0) return { kind: 'pending-review', cart, pending };
    return cart.lines.length === 0 ? { kind: 'empty' } : { kind: 'review', cart };
  }

  /**
   * Sends the CoDi request to `phone`. The payment mode is the server's decision (#397): a store
   * whose payments are simulated answers with a simulated checkout, while a live store charges
   * real CoDi through its own pey account. The client cannot ask for one or the other.
   */
  async pay(phone: string, remember: boolean): Promise<PayResult> {
    if (!isValidPhone(phone)) return { ok: false, failure: { kind: 'invalid-phone' } };
    const session = this.session();
    if (!session) return { ok: false, failure: { kind: 'expired-visit' } };
    if (!this.online) {
      return {
        ok: false,
        failure: {
          kind: 'api',
          code: 'network-unavailable',
          status: 0,
          requestId: null,
          retryAfterSeconds: null,
        },
      };
    }
    // Scans kept offline must reach the server before the charge is created (#305): otherwise
    // the shopper pays less than they carry and the late scans hit a locked cart.
    const flush = await this.services.scans.flush();
    if (flush.cart) {
      this.services.session.saveCart(flush.cart);
      this.services.bus.emit('cart-changed', { cart: flush.cart });
    }
    if (flush.ended.length > 0) return { ok: false, failure: { kind: 'expired-visit' } };
    const pending = this.services.scans.pending(session.sessionId);
    if (pending > 0) return { ok: false, failure: { kind: 'pending-scans', pending } };

    this.services.preferences.rememberPaymentPhone(remember ? phone : null);

    // Every store charges through the same push request: the server resolves the store's gateway
    // and derives the immutable mode, so there is no simulated flag for the client to send (#397).
    const result = await this.services.api.createCheckout(session.sessionId, { kind: 'push', phone });
    if (result.ok) {
      this.services.session.markPaymentRequested();
      return { ok: true, state: stateFor(result.value) };
    }
    // A request already in flight (or a cart frozen by one) resumes that state, not a new charge.
    if (result.error === 'checkout-in-progress' || result.error === 'cart-locked') {
      this.services.session.markPaymentRequested();
      return { ok: true, state: await this.load() };
    }
    if (result.error === 'empty-cart') return { ok: false, failure: { kind: 'empty' } };
    if (isEndedVisit(result.error)) {
      this.services.scans.discard(session.sessionId);
      return { ok: false, failure: { kind: 'expired-visit' } };
    }
    return {
      ok: false,
      failure: {
        kind: 'api',
        code: result.error,
        status: result.status,
        requestId: result.requestId ?? null,
        retryAfterSeconds: result.retryAfterSeconds ?? null,
      },
    };
  }

  /** Live updates of the visit's checkout. Returns the stop function. */
  watch(onUpdate: (checkout: CheckoutDto) => void): () => void {
    const session = this.session();
    if (!session) return () => undefined;
    return this.services.api.watchCheckout(session.sessionId, (checkout) => {
      this.markPaid(checkout);
      onUpdate(checkout);
    });
  }

  /** One read of the checkout, e.g. when the shopper comes back from the bank app. */
  async current(): Promise<CheckoutDto | null> {
    const session = this.session();
    if (!session) return null;
    const result = await this.services.api.getCheckout(session.sessionId);
    if (result.ok) this.markPaid(result.value);
    return result.ok ? result.value : null;
  }

  /** Records the paid visit, so nothing after payment forgets the session that opens the receipt. */
  private markPaid(checkout: CheckoutDto): void {
    if (checkout.status === 'paid' && checkout.receiptId !== null) {
      this.services.session.markCheckoutPaid();
    }
  }

  /**
   * Whether the demo bank may answer this checkout. The server's immutable `simulated` flag is the
   * only truth: a simulated checkout must always be answerable by the demo bank, and a live
   * store's real checkout must never be, whatever the session snapshot says about the store.
   */
  demoAvailable(checkout: { readonly simulated: boolean }): boolean {
    return checkout.simulated === true;
  }

  async demoSettle(outcome: PaymentOutcome): Promise<boolean> {
    const session = this.session();
    return session ? this.services.demoBank.settle(session.sessionId, outcome) : false;
  }
}
