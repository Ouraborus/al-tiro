import type { CheckoutDto, SessionDto } from '@al-tiro/contracts';
import type { AppServices } from '../../app/composition-root';
import type { PaymentOutcome } from '../../services/api/shopper-api';
import { isValidPhone, payProblemFor, stateFor, type CheckoutState, type PayProblem } from './checkout-state';

export type PayResult =
  { readonly ok: true; readonly state: CheckoutState } | { readonly ok: false; readonly problem: PayProblem };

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
      const checkout = await api.getCheckout(session.sessionId);
      if (
        checkout.ok &&
        (checkout.value.status === 'requested' ||
          checkout.value.status === 'created' ||
          checkout.value.status === 'paid')
      ) {
        return stateFor(checkout.value);
      }
      const cart = await api.getCart(session.sessionId);
      if (cart.ok) {
        this.services.session.saveCart(cart.value);
        return cart.value.lines.length === 0 ? { kind: 'empty' } : { kind: 'review', cart: cart.value };
      }
      if (payProblemFor(cart.error) === 'expired-visit') return { kind: 'expired-visit' };
    }
    const saved = session.cart;
    return saved.lines.length === 0 ? { kind: 'empty' } : { kind: 'review', cart: saved };
  }

  /** Sends the CoDi request to `phone`. The number is kept on this phone only if asked to. */
  async pay(
    phone: string,
    remember: boolean,
  ): Promise<PayResult | { readonly ok: false; readonly problem: 'expired-visit' | 'empty' }> {
    if (!isValidPhone(phone)) return { ok: false, problem: 'invalid-phone' };
    const session = this.session();
    if (!session) return { ok: false, problem: 'expired-visit' };
    if (!this.online) return { ok: false, problem: 'offline' };
    this.services.preferences.rememberPaymentPhone(remember ? phone : null);

    const result = await this.services.api.createCheckout(session.sessionId, { kind: 'push', phone });
    if (result.ok) return { ok: true, state: stateFor(result.value) };
    const problem = payProblemFor(result.error);
    if (problem === 'in-progress') return { ok: true, state: await this.load() };
    return { ok: false, problem };
  }

  /** Live updates of the visit's checkout. Returns the stop function. */
  watch(onUpdate: (checkout: CheckoutDto) => void): () => void {
    const session = this.session();
    return session ? this.services.api.watchCheckout(session.sessionId, onUpdate) : () => undefined;
  }

  /** One read of the checkout, e.g. when the shopper comes back from the bank app. */
  async current(): Promise<CheckoutDto | null> {
    const session = this.session();
    if (!session) return null;
    const result = await this.services.api.getCheckout(session.sessionId);
    return result.ok ? result.value : null;
  }

  /**
   * Whether to offer the simulated bank. It follows the store, not the deployment: a store in
   * `demo` mode simulates payments even on the public instance, and a live store never does.
   */
  demoAvailable(): boolean {
    return this.session()?.store.paymentMode === 'demo';
  }

  async demoSettle(outcome: PaymentOutcome): Promise<boolean> {
    const session = this.session();
    return session ? this.services.demoBank.settle(session.sessionId, outcome) : false;
  }
}
