import type { CartDto, CheckoutDto } from '@al-tiro/contracts';
import { BARCODES } from '@al-tiro/testing';
import { describe, expect, it, vi } from 'vitest';
import type { ViewContext } from '../../app/feature';
import { PATHS } from '../../app/paths';
import { compileRoute } from '../../app/route-pattern';
import { testServices } from '../../app/test-support';
import { esMX } from '../../i18n/es-MX';
import { failure, success, type ShopperApi } from '../../services/api/shopper-api';
import { defineElements } from '../../ui';
import { checkoutFeature } from './index';
import { formatCountdown, isEndedVisit, isValidPhone, normalizePhone, stateFor } from './checkout-state';
import { CheckoutScreen } from './checkout-view';
import { CheckoutService } from './checkout.service';

defineElements();
if (!customElements.get('at-checkout')) customElements.define('at-checkout', CheckoutScreen);

const copy = esMX.checkout;
const PHONE = '5512345678';

/** An open visit with one milk ($26.50) in the cart. */
const withVisit = async ({
  online = true,
  items = 1,
  paymentMode,
}: { online?: boolean; items?: number; paymentMode?: 'live' | 'demo' } = {}) => {
  const setup = testServices(true, 'granted', null, paymentMode === undefined ? {} : { paymentMode });
  const session = await setup.api.startSession('demo');
  if (!session.ok) throw new Error(session.error);
  setup.services.session.save(session.value, 'demo');
  for (let i = 0; i < items; i++) {
    const cart = await setup.api.scanItem(session.value.sessionId, BARCODES.ean13);
    if (cart.ok) setup.services.session.saveCart(cart.value);
  }
  setup.connectivity.set(online);
  return { ...setup, sessionId: session.value.sessionId };
};

const base: CheckoutDto = {
  id: 'c1',
  status: 'requested',
  totalCentavos: 100,
  subtotalCentavos: 100,
  discounts: [],
  paymentRequest: null,
  receiptId: null,
  failureReason: null,
  simulated: false,
};

/** The demo-priced view of a cart: real lines, MXN 0.01 to pay (#330). */
const discountedCart = (cart: CartDto): CartDto => ({
  ...cart,
  discounts: [{ code: 'demo', amountCentavos: cart.totalCentavos - 1 }],
  payableCentavos: 1,
});

const discountedCheckout = (cart: CartDto): CheckoutDto => ({
  id: 'c-demo',
  status: 'requested',
  totalCentavos: 1,
  subtotalCentavos: cart.totalCentavos,
  discounts: [{ code: 'demo', amountCentavos: cart.totalCentavos - 1 }],
  paymentRequest: {
    channel: 'push',
    expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
    link: null,
    qrPayload: null,
  },
  receiptId: null,
  failureReason: null,
  simulated: false,
});

describe('checkout state', () => {
  it('opens the receipt only when the payment is confirmed and the receipt exists', () => {
    expect(stateFor(base).kind).toBe('waiting');
    expect(stateFor({ ...base, status: 'created' }).kind).toBe('waiting');
    expect(stateFor({ ...base, status: 'paid' }).kind).toBe('waiting');
    expect(stateFor({ ...base, status: 'paid', receiptId: 'r1' }).kind).toBe('paid');
    expect(stateFor({ ...base, status: 'expired' }).kind).toBe('expired');
    expect(stateFor({ ...base, status: 'failed' }).kind).toBe('failed');
  });

  it('classifies an ended visit with the shared error system, validates phones and formats the countdown', () => {
    expect(isEndedVisit('session-expired')).toBe(true);
    expect(isEndedVisit('session-not-found')).toBe(true);
    expect(isEndedVisit('cart-locked')).toBe(false);
    expect(isEndedVisit('payment-provider-unavailable')).toBe(false);
    expect(isValidPhone(PHONE)).toBe(true);
    expect(isValidPhone('55 1234 5678')).toBe(false);
    // Mexican mobiles never start with 0 or 1 (#302): the API rejects those too.
    expect(isValidPhone('0000000000')).toBe(false);
    expect(isValidPhone('1234567890')).toBe(false);
    expect(formatCountdown(299_100)).toBe('5:00');
    expect(formatCountdown(65_000)).toBe('1:05');
    expect(formatCountdown(-1)).toBe('0:00');
  });
});

describe('normalizePhone (#302)', () => {
  it('strips the common Mexican formats without ever turning input into a different number', () => {
    expect(normalizePhone('55 1234 5678')).toBe(PHONE);
    expect(normalizePhone('+52 1 55 1234 5678')).toBe(PHONE);
    expect(normalizePhone('+52 55 1234 5678')).toBe(PHONE);
    expect(normalizePhone('525512345678')).toBe(PHONE);
    expect(normalizePhone('044 55 1234 5678')).toBe(PHONE);
    expect(normalizePhone('045 55 1234 5678')).toBe(PHONE);
    // 13 digits that are neither +52 1 nor a legacy prefix stay untouched (never "last 10").
    expect(normalizePhone('123')).toBe('123');
    expect(normalizePhone('99 5512345678')).toBe('995512345678');
  });
});

describe('checkout service', () => {
  it('reviews the cart, sends the request and remembers the phone only when asked', async () => {
    const setup = await withVisit();
    const service = new CheckoutService(setup.services);
    expect(await service.load()).toMatchObject({ kind: 'review', cart: { totalCentavos: 2_650 } });
    expect(await service.pay('123', true)).toEqual({ ok: false, failure: { kind: 'invalid-phone' } });
    expect(await service.pay(PHONE, false)).toMatchObject({ ok: true, state: { kind: 'waiting' } });
    expect(service.rememberedPhone()).toBeNull();
    // A reload while the bank app is open resumes the wait.
    expect(await service.load()).toMatchObject({ kind: 'waiting' });
    // Sending again while one is pending resumes it too.
    expect(await service.pay(PHONE, true)).toMatchObject({ ok: true, state: { kind: 'waiting' } });
    expect(service.rememberedPhone()).toBe(PHONE);

    setup.api.settle(setup.sessionId, 'paid');
    expect(await service.load()).toMatchObject({ kind: 'paid' });
  });

  it('offers the demo bank from the checkout flag, never from the session snapshot', async () => {
    const setup = await withVisit({ paymentMode: 'live' });
    const service = new CheckoutService(setup.services);
    // The immutable server flag decides: a real checkout has no demo bank, and a simulated one
    // always does, regardless of what the session says about the store's payment mode.
    expect(service.demoAvailable({ simulated: false })).toBe(false);
    expect(service.demoAvailable({ simulated: true })).toBe(true);
  });

  it('waits for queued scans instead of showing a stale amount (#305)', async () => {
    const setup = await withVisit();
    const session = setup.services.session.load();
    if (!session) throw new Error('the test needs an open visit');
    // A scan kept while the phone had no signal: the cart the server knows is stale.
    setup.connectivity.set(false);
    await setup.services.scans.scan(session.sessionId, BARCODES.ean13);
    setup.connectivity.set(true);

    const service = new CheckoutService(setup.services);
    expect(await service.load()).toMatchObject({ kind: 'pending-review', pending: 1 });
  });

  it('sends queued scans before charging, so the request includes them (#305)', async () => {
    const setup = await withVisit();
    const session = setup.services.session.load();
    if (!session) throw new Error('the test needs an open visit');
    setup.connectivity.set(false);
    await setup.services.scans.scan(session.sessionId, BARCODES.ean13);
    setup.connectivity.set(true);

    const result = await new CheckoutService(setup.services).pay(PHONE, false);
    if (!result.ok || result.state.kind !== 'waiting') throw new Error('expected a payment request');
    // The cart had one milk; the queued scan adds a second before the charge is created.
    expect(result.state.checkout.totalCentavos).toBe(5_300);
    expect(setup.services.scans.pending(session.sessionId)).toBe(0);
  });

  it('refuses to charge while a queued scan could not be sent (#305)', async () => {
    const setup = await withVisit();
    const session = setup.services.session.load();
    if (!session) throw new Error('the test needs an open visit');
    setup.connectivity.set(false);
    await setup.services.scans.scan(session.sessionId, BARCODES.ean13);
    setup.connectivity.set(true);
    // The connection looks up, but the flush cannot get through.
    vi.spyOn(setup.services.scans, 'flush').mockResolvedValue({
      synced: 0,
      rejected: [],
      cart: null,
      remaining: 1,
      ended: [],
    });

    expect(await new CheckoutService(setup.services).pay(PHONE, false)).toEqual({
      ok: false,
      failure: { kind: 'pending-scans', pending: 1 },
    });
    // No checkout was created, so there is nothing to pay twice.
    expect((await setup.api.getCheckout(session.sessionId)).ok).toBe(false);
  });

  it('does not probe the checkout of an open cart and resumes it once requested', async () => {
    const setup = await withVisit();
    const getCheckout = vi.spyOn(setup.api, 'getCheckout');
    const service = new CheckoutService(setup.services);
    expect(await service.load()).toMatchObject({ kind: 'review' });
    expect(getCheckout).not.toHaveBeenCalled();
    await service.pay(PHONE, false);
    // The pay call itself does not probe; a reload after the request does, once the cart is locked.
    expect(getCheckout).not.toHaveBeenCalled();
    expect(await service.load()).toMatchObject({ kind: 'waiting' });
    expect(getCheckout).toHaveBeenCalledTimes(1);
  });

  it('starts a new payment after an expired one, and handles empty carts, offline and ended visits', async () => {
    const setup = await withVisit();
    const service = new CheckoutService(setup.services);
    await service.pay(PHONE, true);
    setup.api.settle(setup.sessionId, 'expired');
    expect(await service.load()).toMatchObject({ kind: 'review' });

    expect(await new CheckoutService((await withVisit({ items: 0 })).services).load()).toEqual({
      kind: 'empty',
    });
    const offline = await withVisit({ online: false });
    expect(await new CheckoutService(offline.services).load()).toMatchObject({ kind: 'review' });
    expect(await new CheckoutService(offline.services).pay(PHONE, true)).toEqual({
      ok: false,
      failure: {
        kind: 'api',
        code: 'network-unavailable',
        status: 0,
        requestId: null,
        retryAfterSeconds: null,
      },
    });
    expect(await new CheckoutService(testServices().services).load()).toEqual({ kind: 'expired-visit' });
  });

  it('reports why the request could not be sent', async () => {
    const setup = await withVisit();
    const api: ShopperApi = Object.assign(Object.create(setup.api) as ShopperApi, {
      createCheckout: async () => failure<CheckoutDto>('payment-provider-unavailable', 503),
    });
    const service = new CheckoutService({ ...setup.services, api });
    expect(await service.pay(PHONE, true)).toEqual({
      ok: false,
      failure: {
        kind: 'api',
        code: 'payment-provider-unavailable',
        status: 503,
        requestId: null,
        retryAfterSeconds: null,
      },
    });
  });
});

describe('checkout screen', () => {
  const mount = (services: ReturnType<typeof testServices>['services']) => {
    const navigate = vi.fn(() => Promise.resolve());
    const view = document.createElement('at-checkout') as CheckoutScreen;
    const context: ViewContext = {
      params: {},
      query: new URLSearchParams(),
      strings: esMX,
      services,
      navigate,
    };
    view.context = context;
    document.body.replaceChildren(view);
    return { view, navigate };
  };
  const h1 = (view: HTMLElement) => view.querySelector('h1')?.textContent;
  /** The review step is ready once the phone field is there (loading shares its heading). */
  const reviewReady = (view: HTMLElement) =>
    vi.waitFor(() => expect(view.querySelector('#checkout-phone')).not.toBeNull());
  const submit = (view: HTMLElement, phone: string) => {
    const input = view.querySelector<HTMLInputElement>('#checkout-phone');
    if (!input) throw new Error('no phone field');
    input.value = phone;
    input.dispatchEvent(new Event('input'));
    view.querySelector<HTMLFormElement>('#checkout-form')?.requestSubmit();
  };
  /** The heading of the section-level failure the shared error state renders. */
  const panelHeading = (view: HTMLElement) => view.querySelector('at-error-state h2')?.textContent;
  const panelButton = (view: HTMLElement, label: string) =>
    [...view.querySelectorAll<HTMLButtonElement>('at-error-state button')].find(
      (button) => button.textContent === label,
    );
  /** A checkout API that always fails with `code`, for the failure paths. */
  const failingCheckout = (
    setup: Awaited<ReturnType<typeof withVisit>>,
    code: 'payment-provider-unavailable' | 'store-not-connected',
    status: number,
  ) => {
    const createCheckout = vi.fn(async () => failure<CheckoutDto>(code, status));
    const api = Object.assign(Object.create(setup.api) as ShopperApi, { createCheckout });
    return { api, createCheckout };
  };

  /** A cart screen API that prices the visit with the demo discount (#330). */
  const discountedServices = (
    setup: Awaited<ReturnType<typeof withVisit>>,
    cart: CartDto,
    checkout: CheckoutDto | null = null,
  ) => {
    const api = Object.assign(Object.create(setup.api) as ShopperApi, {
      getCart: async () => success({ ...cart, status: checkout ? ('locked' as const) : cart.status }),
      ...(checkout ? { getCheckout: async () => success(checkout) } : {}),
    });
    return { ...setup.services, api };
  };

  it('reviews the cart with the real subtotal, the demo discount and the amount to pay', async () => {
    const setup = await withVisit({ items: 2 });
    const session = setup.services.session.load();
    if (!session) throw new Error('the test needs an open visit');
    const { view } = mount(discountedServices(setup, discountedCart(session.cart)));

    await reviewReady(view);
    const terms = [...view.querySelectorAll('.at-price-summary dt')].map((node) => node.textContent);
    expect(terms).toEqual(['Subtotal', 'Descuento de demostración', 'Total a pagar']);
    expect(view.querySelector('.at-price-summary__discount')?.textContent).toBe('−$52.99');
    // The charge offered is the payable amount, not the shelf total.
    expect(view.querySelector('.checkout__pay')?.textContent).toContain(copy.pay('$0.01'));
  });

  it('keeps showing the summary while the bank confirms the discounted charge', async () => {
    const setup = await withVisit({ items: 2 });
    const session = setup.services.session.load();
    if (!session) throw new Error('the test needs an open visit');
    const cart = discountedCart(session.cart);
    const { view } = mount(discountedServices(setup, cart, discountedCheckout(cart)));

    await vi.waitFor(() => expect(h1(view)).toBe(copy.waiting.heading));
    expect(view.querySelectorAll('.at-ticket .at-price-summary__row')).toHaveLength(3);
    expect(view.querySelector('.at-ticket .at-price-summary__discount')?.textContent).toBe('−$52.99');
    const amounts = [...view.querySelectorAll<HTMLElement>('.at-ticket .at-price-summary at-price')].map(
      (node) => node.getAttribute('centavos'),
    );
    expect(amounts).toEqual(['5300', '1']);
    // The guided wait tells the shopper what the bank is charging, in the discounted amount.
    expect(view.textContent).toContain(esMX.checkout.waiting.steps('Súper Al Tiro Demo', '$0.01')[0]?.body);
  });

  it('renders the plain ticket when the deployment does not discount', async () => {
    const setup = await withVisit();
    const { view } = mount(setup.services);
    await reviewReady(view);
    expect(view.querySelector('.at-price-summary')).toBeNull();
  });

  it('moves focus to the review heading once when the loading state resolves (#255)', async () => {
    const setup = await withVisit();
    const { view } = mount(setup.services);
    // The loading paint shares the heading; the router focuses it before the data arrives.
    expect(view.querySelector('h1')?.textContent).toBe(copy.heading);
    const focused: Element[] = [];
    view.addEventListener('focusin', (event) => focused.push(event.target as Element));

    await reviewReady(view);

    // The review render replaced the focused node: focus follows the new heading, not the body.
    expect(document.activeElement).toBe(view.querySelector('h1'));
    expect(view.querySelector('h1')?.getAttribute('tabindex')).toBe('-1');
    expect(focused.filter((node) => node === view.querySelector('h1'))).toHaveLength(1);
  });

  it('shows the waiting-for-signal state instead of the pay button while scans are queued (#305)', async () => {
    const setup = await withVisit();
    const session = setup.services.session.load();
    if (!session) throw new Error('the test needs an open visit');
    setup.connectivity.set(false);
    await setup.services.scans.scan(session.sessionId, BARCODES.ean13);
    setup.connectivity.set(true);

    const { view } = mount(setup.services);
    await vi.waitFor(() =>
      expect(view.querySelector('.checkout__note')?.textContent).toBe(esMX.cart.payPending(1)),
    );
    expect(view.querySelector('.checkout__pay')).toBeNull();
    expect(view.querySelector('.at-ticket at-price')?.getAttribute('centavos')).toBe('2650');
  });

  it('updates the amount when the cart changes while reviewing (#305)', async () => {
    const setup = await withVisit();
    const { view } = mount(setup.services);
    await reviewReady(view);
    expect(view.querySelector('.checkout__pay')?.textContent).toContain(copy.pay('$26.50'));

    const session = setup.services.session.load();
    if (!session) throw new Error('the test needs an open visit');
    const cart = await setup.api.scanItem(session.sessionId, BARCODES.ean13);
    if (!cart.ok) throw new Error(cart.error);
    setup.services.session.saveCart(cart.value);
    // The shell flushes a queued scan (or another screen changes the cart): the charge on offer
    // must be the current one, not the amount from mount time.
    setup.services.bus.emit('cart-changed', { cart: cart.value });
    await vi.waitFor(() =>
      expect(view.querySelector('.checkout__pay')?.textContent).toContain(copy.pay('$53.00')),
    );
  });

  it('pays: phone → guided wait → live confirmation → receipt, never earlier', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const setup = await withVisit();
    const { view, navigate } = mount(setup.services);
    await reviewReady(view);
    expect(h1(view)).toBe(copy.heading);
    expect(view.querySelector('.at-ticket at-price')?.getAttribute('centavos')).toBe('2650');
    expect(view.querySelector('.checkout__pay')?.textContent).toContain(copy.pay('$26.50'));

    submit(view, '55');
    await vi.waitFor(() =>
      expect(view.querySelector('.at-field__error')?.textContent).toBe(copy.phone.invalid),
    );
    submit(view, PHONE);
    await vi.waitFor(() => expect(h1(view)).toBe(copy.waiting.heading));
    expect(document.activeElement).toBe(view.querySelector('h1'));
    expect([...view.querySelectorAll('.checkout__step strong')].map((n) => n.textContent)).toEqual(
      copy.waiting.steps('Súper Al Tiro Demo', '$26.50').map((s) => s.title),
    );
    expect(view.querySelector('.checkout__timer')?.textContent).toBe(copy.waiting.expiresIn('5:00'));
    expect(navigate).not.toHaveBeenCalled();

    // Demo mode: the panel answers for the bank.
    await vi.waitFor(() => expect(view.querySelector<HTMLElement>('.checkout__demo')?.hidden).toBe(false));
    [...view.querySelectorAll<HTMLButtonElement>('.checkout__demo button')]
      .find((b) => b.textContent === copy.demo.approve)
      ?.click();
    await vi.waitFor(() => expect(h1(view)).toBe(copy.paid.heading));
    await vi.advanceTimersByTimeAsync(2_000);
    expect(navigate).toHaveBeenCalledWith(PATHS.receipt, { replace: true });
    vi.useRealTimers();
  });

  it('a live store offers no choice: the phone form and the normal pay button only', async () => {
    const setup = await withVisit({ paymentMode: 'live' });
    const createCheckout = vi.spyOn(setup.api, 'createCheckout');
    const { view } = mount(setup.services);
    await reviewReady(view);

    // The retired two-option choice (#397) is gone: a live store always charges real CoDi.
    expect(view.querySelector('.checkout__modes')).toBeNull();
    expect(view.querySelector('input[name="checkout-mode"]')).toBeNull();
    expect(view.textContent).not.toContain('Simular el pago');
    expect(view.querySelector('#checkout-phone')).not.toBeNull();
    expect(view.querySelector('.checkout__pay')?.textContent).toContain(copy.pay('$26.50'));

    submit(view, PHONE);
    await vi.waitFor(() => expect(h1(view)).toBe(copy.waiting.heading));
    // The only checkout request is the normal push one: there is no simulated flag to send.
    expect(createCheckout).toHaveBeenCalledWith(expect.anything(), { kind: 'push', phone: PHONE });
    // And a live store never gets the demo-bank answers nor the simulated mark.
    expect(view.querySelector<HTMLElement>('.checkout__demo')?.hidden).toBe(true);
    expect(view.querySelector('.checkout__simulated-mark')).toBeNull();
  });

  it('a store whose payments are simulated shows no choice and answers through the demo bank', async () => {
    const setup = await withVisit();
    const createCheckout = vi.spyOn(setup.api, 'createCheckout');
    const { view } = mount(setup.services);
    await reviewReady(view);
    expect(view.querySelector('.checkout__modes')).toBeNull();
    expect(view.textContent).not.toContain('Simular el pago');
    expect(view.querySelector('.checkout__pay')?.textContent).toContain(copy.pay('$26.50'));

    submit(view, PHONE);
    await vi.waitFor(() => expect(h1(view)).toBe(copy.waiting.heading));
    // The client sends the normal push checkout; the server derives the simulated mode.
    expect(createCheckout).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: 'push' }));
    expect(await setup.api.getCheckout(setup.sessionId)).toMatchObject({
      ok: true,
      value: { simulated: true },
    });
    expect(view.querySelector('.checkout__simulated-mark')?.textContent).toBe(copy.simulated.waitingMark);
    expect(view.querySelector<HTMLElement>('.checkout__demo')?.hidden).toBe(false);
  });
  it('pastes a formatted Mexican number and sends only the national digits', async () => {
    const setup = await withVisit();
    const createCheckout = vi.spyOn(setup.api, 'createCheckout');
    const { view } = mount(setup.services);
    await reviewReady(view);

    const input = view.querySelector<HTMLInputElement>('#checkout-phone');
    if (!input) throw new Error('no phone field');
    // The browser used to cut the raw text at 10 characters before cleaning, so this paste became
    // a valid but wrong number (55123456).
    input.value = '+52 55 1234 5678';
    input.dispatchEvent(new Event('input'));
    expect(input.value).toBe(PHONE);

    submit(view, input.value);
    await vi.waitFor(() => expect(h1(view)).toBe(copy.waiting.heading));
    expect(createCheckout).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ kind: 'push', phone: PHONE }),
    );
  });

  it('explains an expired or refused payment and starts again', async () => {
    const setup = await withVisit();
    const { view } = mount(setup.services);
    await reviewReady(view);
    submit(view, PHONE);
    await vi.waitFor(() => expect(h1(view)).toBe(copy.waiting.heading));
    setup.api.settle(setup.sessionId, 'failed');
    await vi.waitFor(() => expect(h1(view)).toBe(copy.failed.heading));
    panelButton(view, copy.failed.retry)?.click();
    await reviewReady(view);

    submit(view, PHONE);
    await vi.waitFor(() => expect(h1(view)).toBe(copy.waiting.heading));
    setup.api.settle(setup.sessionId, 'expired');
    await vi.waitFor(() => expect(h1(view)).toBe(copy.expired.heading));
    expect(view.querySelector(`at-error-state a[href="${PATHS.cart}"]`)).not.toBeNull();
  });

  it('remembers the phone, and explains why paying waits without a connection', async () => {
    const setup = await withVisit({ online: false });
    setup.services.preferences.rememberPaymentPhone(PHONE);
    const { view } = mount(setup.services);
    await reviewReady(view);
    expect(view.querySelector<HTMLInputElement>('#checkout-phone')?.value).toBe(PHONE);
    const pay = view.querySelector('.checkout__pay');
    expect(pay?.getAttribute('aria-disabled')).toBe('true');
    expect(view.querySelector('.checkout__note')?.textContent).toBe(copy.needsConnection);

    setup.connectivity.set(true);
    setup.services.bus.emit('connectivity-changed', { online: true });
    expect(pay?.hasAttribute('aria-disabled')).toBe(false);
  });

  it('resumes the wait after a reload and catches up when the shopper returns from the bank app', async () => {
    const setup = await withVisit();
    await new CheckoutService(setup.services).pay(PHONE, true);
    const { view } = mount(setup.services);
    await vi.waitFor(() => expect(h1(view)).toBe(copy.waiting.heading));
    setup.api.settle(setup.sessionId, 'paid');
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.waitFor(() => expect(h1(view)).toBe(copy.paid.heading));
  });

  it('shows the way out when there is nothing to pay or the visit ended', async () => {
    const empty = mount((await withVisit({ items: 0 })).services);
    await vi.waitFor(() => expect(h1(empty.view)).toBe(copy.empty.title));
    const ended = mount(testServices().services);
    await vi.waitFor(() => expect(h1(ended.view)).toBe(copy.expiredVisit.title));
    expect(ended.view.querySelector('a')?.getAttribute('href')).toBe(PATHS.home);
  });

  it('attributes a charge that could not be sent to the charge, never to the phone number', async () => {
    const setup = await withVisit();
    const { api, createCheckout } = failingCheckout(setup, 'payment-provider-unavailable', 503);
    const { view } = mount({ ...setup.services, api });
    await reviewReady(view);
    submit(view, PHONE);

    await vi.waitFor(() => expect(panelHeading(view)).toBe(copy.errors.provider.title));
    // The failure is brought into view and announced, not left below the ticket.
    expect(document.activeElement).toBe(view.querySelector('at-error-state h2'));
    // The field error belongs to the number only, and the number is fine.
    expect(view.querySelector('.at-field__error')?.textContent).toBe('');
    expect(view.querySelector('#checkout-phone')?.hasAttribute('aria-invalid')).toBe(false);
    // The failure is a section of its own, announced, with the support reference and no pay button.
    expect(view.querySelector('at-error-state')?.getAttribute('role')).toBe('alert');
    expect(view.textContent).toContain('Código de referencia: ALT-');
    expect(view.querySelector('.checkout__pay')).toBeNull();

    panelButton(view, copy.errors.provider.action)?.click();
    await vi.waitFor(() => expect(createCheckout).toHaveBeenCalledTimes(2));
  });

  it('offers the way back, not a retry, when the store cannot charge with CoDi yet', async () => {
    const setup = await withVisit();
    const { api } = failingCheckout(setup, 'store-not-connected', 409);
    const { view } = mount({ ...setup.services, api });
    await reviewReady(view);
    submit(view, PHONE);

    await vi.waitFor(() => expect(panelHeading(view)).toBe(copy.errors.storeNotConnected.title));
    const back = [...view.querySelectorAll<HTMLAnchorElement>('at-error-state a')].find(
      (link) => link.textContent === copy.errors.storeNotConnected.action,
    );
    expect(back?.getAttribute('href')).toBe(PATHS.cart);
    // Retrying a merchant configuration problem would fail the same way.
    expect(panelButton(view, copy.errors.storeNotConnected.action)).toBeUndefined();
  });

  it('retries the charge by itself when the connection returns', async () => {
    const setup = await withVisit({ online: false });
    const { view } = mount(setup.services);
    await reviewReady(view);
    submit(view, PHONE);

    await vi.waitFor(() => expect(panelHeading(view)).toBe(copy.errors.offline.title));
    expect(view.querySelector('at-error-state')?.hasAttribute('retry-on-online')).toBe(true);
    expect(view.querySelector('.at-field__error')?.textContent).toBe('');

    setup.connectivity.set(true);
    window.dispatchEvent(new Event('online'));
    await vi.waitFor(() => expect(h1(view)).toBe(copy.waiting.heading));
  });

  it('is registered at the address the cart links to', async () => {
    expect(compileRoute(checkoutFeature.path).match(PATHS.checkout)).toEqual({});
    expect(checkoutFeature.title(esMX)).toBe(copy.title);
    expect(await checkoutFeature.load()).toBe('at-checkout');
  });
});
