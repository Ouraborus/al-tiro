import type { CartDto } from '@al-tiro/contracts';
import { BARCODES } from '@al-tiro/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ViewContext } from '../../app/feature';
import { PATHS } from '../../app/paths';
import { compileRoute } from '../../app/route-pattern';
import { testServices } from '../../app/test-support';
import { esMX } from '../../i18n/es-MX';
import { success, type ApiResult, type ShopperApi } from '../../services/api/shopper-api';
import { defineElements, type AtQuantityStepper } from '../../ui';
import { cartFeature } from './index';
import { formatWeight, payBlock, withoutLine, withQuantity } from './cart-state';
import { CartView } from './cart-view';
import { CartService } from './cart.service';

defineElements();
if (!customElements.get('at-cart')) customElements.define('at-cart', CartView);

const copy = esMX.cart;

const cartOf = (lines: CartDto['lines'], status: CartDto['status'] = 'open'): CartDto => ({
  id: 'c',
  status,
  lines,
  itemCount: lines.reduce((n, l) => n + (l.kind === 'unit' ? l.quantity : 1), 0),
  totalCentavos: lines.reduce((n, l) => n + l.totalCentavos, 0),
  // The in-memory deployment never discounts; the discount has its own screen tests (#330/#331).
  discounts: [],
  payableCentavos: lines.reduce((n, l) => n + l.totalCentavos, 0),
});
/** The same cart priced with the demo discount (#330): real lines, MXN 0.01 to pay. */
const discounted = (cart: CartDto): CartDto => ({
  ...cart,
  discounts: [{ code: 'demo', amountCentavos: cart.totalCentavos - 1 }],
  payableCentavos: 1,
});

const milkLine = {
  kind: 'unit',
  key: 'p-leche',
  productId: 'p-leche',
  name: 'Leche entera 1 L',
  unitPriceCentavos: 2_650,
  quantity: 2,
  totalCentavos: 5_300,
} as const;
const tomatoLine = {
  kind: 'weighed',
  key: 'p-jitomate#1',
  productId: 'p-jitomate',
  name: 'Jitomate saladet',
  pricePerKgCentavos: 3_290,
  grams: 745,
  totalCentavos: 2_451,
} as const;

/** Services with an open visit holding `quantity` milks. */
const withVisit = async (quantity = 2, online = true) => {
  const setup = testServices(true, 'granted');
  const session = await setup.api.startSession('demo');
  if (!session.ok) throw new Error(session.error);
  setup.services.session.save(session.value, 'demo');
  const id = session.value.sessionId;
  for (let i = 0; i < quantity; i++) {
    const cart = await setup.api.scanItem(id, BARCODES.ean13);
    if (cart.ok) setup.services.session.saveCart(cart.value);
  }
  setup.connectivity.set(online);
  return { ...setup, sessionId: id };
};

describe('cart state', () => {
  it('recomputes lines, count and total in integer centavos', () => {
    const cart = cartOf([milkLine, tomatoLine]);
    expect(withQuantity(cart, 'p-leche', 3)).toMatchObject({
      itemCount: 4,
      totalCentavos: 3 * 2_650 + 2_451,
    });
    expect(withQuantity(cart, 'p-jitomate#1', 9)).toEqual(cart); // weighed lines have no quantity
    expect(withoutLine(cart, 'p-jitomate#1')).toMatchObject({ itemCount: 2, totalCentavos: 5_300 });
  });

  it('only lets the shopper pay with the whole cart on the server and a connection', () => {
    const cart = cartOf([milkLine]);
    expect(payBlock(cart, true, 0)).toBeNull();
    expect(payBlock(cartOf([]), true, 0)).toBe('empty');
    expect(payBlock(cartOf([]), true, 1)).toBe('pending');
    expect(payBlock(cart, false, 0)).toBe('offline');
    expect(payBlock(cart, true, 2)).toBe('pending');
    expect(payBlock(cartOf([milkLine], 'locked'), true, 0)).toBe('locked');
  });

  it('formats weights for people', () => {
    expect(formatWeight(745)).toBe('745 g');
    expect(formatWeight(1_250)).toBe('1.25 kg');
  });
});

describe('cart service', () => {
  it('refreshes from the server, or shows the saved copy without signal', async () => {
    const online = await withVisit(2);
    expect(await new CartService(online.services).refresh()).toMatchObject({
      kind: 'ok',
      stale: false,
      cart: { itemCount: 2 },
    });
    const offline = await withVisit(1, false);
    expect(await new CartService(offline.services).refresh()).toMatchObject({
      kind: 'ok',
      stale: true,
      cart: { itemCount: 1 },
    });
    expect(await new CartService(testServices().services).refresh()).toEqual({ kind: 'expired' });
  });

  it('sends scans made without signal before reading the cart', async () => {
    const setup = await withVisit(0, false);
    await setup.services.scans.scan(setup.sessionId, BARCODES.ean13);
    setup.connectivity.set(true);
    expect(await new CartService(setup.services).refresh()).toMatchObject({ cart: { itemCount: 1 } });
  });

  it('reports a paid checkout instead of a payment still in progress (#292)', async () => {
    const setup = await withVisit(1);
    await setup.api.createCheckout(setup.sessionId, { kind: 'push', phone: '5512345678' });
    setup.api.settle(setup.sessionId, 'paid');

    expect(await new CartService(setup.services).refresh()).toMatchObject({
      kind: 'paid',
      cart: { status: 'locked', itemCount: 1 },
    });
    // The cart on the device was paid: it is history now, read from "Mis compras" (#343).
    expect(setup.services.session.cartSnapshot()).toBeNull();
  });

  it('changes quantities and removes lines, with clear problems', async () => {
    const setup = await withVisit(2);
    const service = new CartService(setup.services);
    expect(await service.setQuantity('p-leche', 5)).toMatchObject({ ok: true, cart: { itemCount: 5 } });
    expect(setup.services.session.load()?.cart.itemCount).toBe(5);
    expect(await service.remove('nope')).toEqual({
      ok: false,
      error: expect.objectContaining({ kind: 'conflict', code: 'line-not-found' }),
    });
    expect(await service.remove('p-leche')).toMatchObject({ ok: true, cart: { itemCount: 0 } });
    setup.connectivity.set(false);
    expect(await service.setQuantity('p-leche', 1)).toEqual({
      ok: false,
      error: expect.objectContaining({ kind: 'offline', code: 'network-unavailable' }),
    });
  });
});

describe('cart screen', () => {
  afterEach(() => vi.useRealTimers());

  const mount = (services: ReturnType<typeof testServices>['services']) => {
    const navigate = vi.fn(() => Promise.resolve());
    const view = document.createElement('at-cart') as CartView;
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
  const text = (view: HTMLElement, selector: string) => view.querySelector(selector)?.textContent;
  const pay = (view: HTMLElement) => view.querySelector<HTMLButtonElement>('.cart__pay');

  it('shows the paid state with the receipt instead of "Tienes un pago en curso" (#292)', async () => {
    const setup = await withVisit(2);
    await setup.api.createCheckout(setup.sessionId, { kind: 'push', phone: '5512345678' });
    setup.api.settle(setup.sessionId, 'paid');
    const { view } = mount(setup.services);

    await vi.waitFor(() => expect(view.querySelector('.cart__paid')?.textContent).toContain(copy.paid.title));
    expect(view.querySelector('.cart__paid')?.textContent).toContain(copy.paid.body);
    expect(view.textContent).not.toContain(copy.locked.title);
    // The receipt is one tap away, and scanning again still works from the dock.
    expect(view.querySelector<HTMLAnchorElement>(`a[href="${PATHS.receipt}"]`)?.textContent).toBe(
      copy.paid.action,
    );
    expect(view.querySelector<HTMLAnchorElement>(`a[href="${PATHS.storeEntry('demo')}"]`)?.textContent).toBe(
      copy.paid.startOver,
    );
    expect(view.querySelector<HTMLButtonElement>('.cart__pay')?.hidden).toBe(true);
    expect(view.querySelector<HTMLAnchorElement>('.cart__scan')?.getAttribute('href')).toBe(PATHS.scanner);
  });

  it('lists lines with their prices, the count and the total, and pays', async () => {
    const setup = await withVisit(2);
    const { view, navigate } = mount(setup.services);
    expect(text(view, 'h1')).toBe(copy.heading);
    expect(text(view, '.at-dock__count')).toBe(copy.items(2));
    expect(text(view, '.cart-line .at-row__title')).toBe('Leche entera 1 L');
    expect(text(view, '.cart-line .at-row__meta')).toBe(copy.unitPrice('$26.50'));
    expect(view.querySelector('.cart__total at-price')?.getAttribute('centavos')).toBe('5300');
    expect(text(view, '.cart__pay-label')).toBe(copy.payAction);
    expect(pay(view)?.getAttribute('aria-label')).toBe(copy.pay('$53.00'));
    expect(view.querySelector('.cart__produce')?.hasAttribute('hidden')).toBe(false);

    pay(view)?.click();
    await vi.waitFor(() => expect(navigate).toHaveBeenCalledWith(PATHS.checkout));
  });

  it('shows the real subtotal, the demo discount and what will be charged', async () => {
    const setup = await withVisit(2);
    const session = setup.services.session.load();
    if (!session) throw new Error('the test needs an open visit');
    const api: ShopperApi = Object.assign(Object.create(setup.api) as ShopperApi, {
      getCart: async () => success(discounted(session.cart)),
    });
    const { view } = mount({ ...setup.services, api });

    await vi.waitFor(() => expect(view.querySelector('.cart__summary .at-price-summary')).not.toBeNull());
    const terms = [...view.querySelectorAll('.cart__summary .at-price-summary dt')].map(
      (node) => node.textContent,
    );
    expect(terms).toEqual(['Subtotal', 'Descuento de demostración', 'Total a pagar']);
    expect(view.querySelector('.cart__summary .at-price-summary__discount')?.textContent).toBe('−$52.99');
    expect(view.querySelector('.cart__summary')?.textContent).toContain('$53.00');
    expect(view.querySelector('.cart__summary')?.textContent).toContain('$0.01');
    // The dock shows and announces the amount that will be charged, not the subtotal.
    expect(view.querySelector('.cart__total at-price')?.getAttribute('centavos')).toBe('1');
    expect(pay(view)?.getAttribute('aria-label')).toBe(copy.pay('$0.01'));
  });

  it('keeps the payable amount and the discount consistent with a local quantity change', async () => {
    const setup = await withVisit(2);
    const session = setup.services.session.load();
    if (!session) throw new Error('the test needs an open visit');
    const api: ShopperApi = Object.assign(Object.create(setup.api) as ShopperApi, {
      getCart: async () => success(discounted(session.cart)),
    });
    const { view } = mount({ ...setup.services, api });
    await vi.waitFor(() => expect(view.querySelector('.cart__summary .at-price-summary')).not.toBeNull());

    view.querySelector<AtQuantityStepper>('at-quantity-stepper')?.querySelectorAll('button')[1]?.click();

    expect(view.querySelector('.cart__total at-price')?.getAttribute('centavos')).toBe('1');
    const amounts = [...view.querySelectorAll<HTMLElement>('.cart__summary at-price')].map((node) =>
      node.getAttribute('centavos'),
    );
    expect(amounts).toEqual(['7950', '1']);
    expect(view.querySelector('.cart__summary .at-price-summary__discount')?.textContent).toBe('−$79.49');
    await vi.waitFor(() =>
      expect(text(view, '[role="status"]')).toBe(copy.quantityChanged('Leche entera 1 L', 3, '$0.01')),
    );
  });

  it('renders no summary when the deployment does not discount', async () => {
    const setup = await withVisit(1);
    const { view } = mount(setup.services);
    await vi.waitFor(() => expect(view.querySelector('.cart-line')).not.toBeNull());
    expect(view.querySelector('.cart__summary .at-price-summary')).toBeNull();
  });

  it('updates the total at once and saves quantity taps together', async () => {
    const setup = await withVisit(2);
    const update = vi.spyOn(setup.api, 'updateQuantity');
    const { view } = mount(setup.services);
    const stepper = view.querySelector<AtQuantityStepper>('at-quantity-stepper');
    const plus = stepper?.querySelectorAll('button')[1];
    plus?.click();
    plus?.click();
    expect(text(view, '.at-dock__count')).toBe(copy.items(4));
    expect(view.querySelector('.cart__total at-price')?.getAttribute('centavos')).toBe('10600');
    await vi.waitFor(() =>
      expect(text(view, '[role="status"]')).toBe(copy.quantityChanged('Leche entera 1 L', 4, '$106.00')),
    );
    await vi.waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(update).toHaveBeenCalledWith(setup.sessionId, 'p-leche', 4);
    await vi.waitFor(() => expect(setup.services.session.load()?.cart.itemCount).toBe(4));
  });

  it('removes a line with undo, and saves the removal when the time is up', async () => {
    const setup = await withVisit(2);
    const remove = vi.spyOn(setup.api, 'removeItem');
    const { view } = mount(setup.services);
    view.querySelector<HTMLButtonElement>('.cart-line__remove')?.click();
    expect(view.querySelectorAll('.cart-line')).toHaveLength(0);
    expect(text(view, '.cart__undo-text')).toBe(copy.removed('Leche entera 1 L'));

    view.querySelector<HTMLButtonElement>('.cart__undo-button')?.click();
    expect(view.querySelectorAll('.cart-line')).toHaveLength(1);
    expect(remove).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(text(view, '[role="status"]')).toBe(copy.restored('Leche entera 1 L')));

    vi.useFakeTimers();
    view.querySelector<HTMLButtonElement>('.cart-line__remove')?.click();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(remove).toHaveBeenCalledWith(setup.sessionId, 'p-leche');
    vi.useRealTimers();
    await vi.waitFor(() => expect(view.querySelector<HTMLElement>('.cart__empty')?.hidden).toBe(false));
    expect(view.querySelector<HTMLElement>('.cart__dock')?.hidden).toBe(true);
  });

  it('marks weighed produce and hides the produce reminder', async () => {
    const setup = await withVisit(1);
    const api: ShopperApi = Object.assign(Object.create(setup.api) as ShopperApi, {
      getCart: async () => success(cartOf([milkLine, tomatoLine])),
    });
    const services = { ...setup.services, api };
    const { view } = mount(services);
    await vi.waitFor(() => expect(view.querySelectorAll('.cart-line')).toHaveLength(2));
    expect(text(view, '.cart-line:nth-child(2) .at-row__meta')).toBe(copy.weighed('745 g', '$32.90'));
    expect(text(view, '.cart-line:nth-child(2) .at-badge')).toBe(copy.weighedBadge);
    expect(view.querySelector('.cart-line:nth-child(2) at-quantity-stepper')).toBeNull();
    expect(view.querySelector<HTMLElement>('.cart__produce')?.hidden).toBe(true);
  });

  it('without signal: shows the saved cart, keeps it read-only and explains why paying waits', async () => {
    const setup = await withVisit(1, false);
    const { view, navigate } = mount(setup.services);
    expect(text(view, '.cart__notice')).toBe(copy.savedCopy);
    expect(pay(view)?.getAttribute('aria-disabled')).toBe('true');
    expect(text(view, '.cart__pay-note')).toBe(copy.payNeedsConnection);
    expect(pay(view)?.getAttribute('aria-describedby')).toBe('cart-pay-note');
    pay(view)?.click();
    expect(navigate).not.toHaveBeenCalled();

    view.querySelector<HTMLButtonElement>('.cart-line__remove')?.click();
    expect(view.querySelectorAll('.cart-line')).toHaveLength(1);
    expect(text(view, 'at-error-state .at-error__heading')).toBe(copy.errors.offline.title);

    setup.connectivity.set(true);
    setup.services.bus.emit('connectivity-changed', { online: true });
    await vi.waitFor(() => expect(pay(view)?.hasAttribute('aria-disabled')).toBe(false));
    expect(view.querySelector('.cart__notice')).toBeNull();
  });

  it('paints the saved cart at once, says it is updating, then lets the server answer win', async () => {
    const setup = await withVisit(1);
    let resolveCart: ((result: ApiResult<CartDto>) => void) | undefined;
    vi.spyOn(setup.api, 'getCart').mockReturnValue(
      new Promise<ApiResult<CartDto>>((resolve) => {
        resolveCart = resolve;
      }),
    );
    const { view } = mount(setup.services);

    // The snapshot on the device is readable before the server answers.
    expect(view.querySelectorAll('.cart-line')).toHaveLength(1);
    expect(view.querySelector('.cart__total at-price')?.getAttribute('centavos')).toBe('2650');
    expect(text(view, '.cart__updating')).toBe(copy.updating);

    resolveCart?.(success(cartOf([milkLine, tomatoLine])));
    await vi.waitFor(() => expect(view.querySelectorAll('.cart-line')).toHaveLength(2));
    // The server's copy wins over the snapshot, and the screen stops saying it is updating.
    expect(view.querySelector('.cart__total at-price')?.getAttribute('centavos')).toBe('7751');
    expect(view.querySelector('.cart__updating')).toBeNull();
  });

  it('does not let the cart change while a scan is still queued (#317)', async () => {
    const setup = await withVisit(2, false);
    await setup.services.scans.scan(setup.sessionId, BARCODES.ean13);
    const { view } = mount(setup.services);

    // The price could still change when the queued scan arrives: editing waits for it.
    expect(view.querySelector('at-quantity-stepper')?.hasAttribute('inert')).toBe(true);
    expect(view.querySelector<HTMLButtonElement>('.cart-line__remove')?.disabled).toBe(true);
    // The reason is on screen, not only in the disabled state.
    expect(view.textContent).toContain(copy.payPending(1));
  });

  it('keeps a failed change on screen with retry, instead of a card that disappears', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const setup = await withVisit(1);
    const { view } = mount(setup.services);
    // Let the screen's first read settle before going offline, so it cannot overwrite the state.
    await vi.waitFor(() => expect(view.querySelector('.cart-line')).not.toBeNull());
    await vi.advanceTimersByTimeAsync(50);
    setup.connectivity.set(false);
    setup.services.bus.emit('connectivity-changed', { online: false });
    view.querySelector<HTMLButtonElement>('.cart-line__remove')?.click();

    await vi.waitFor(() =>
      expect(text(view, 'at-error-state .at-error__heading')).toBe(copy.errors.offline.title),
    );
    // It used to vanish after 5 s; now it is a persistent state.
    await vi.advanceTimersByTimeAsync(6_000);
    expect(view.querySelector('at-error-state .at-error__heading')).not.toBeNull();
    expect(view.querySelector('at-error-state')?.getAttribute('retry-on-online')).not.toBeNull();
    expect(view.textContent).toContain('Código de referencia: ALT-');
  });

  it('retries the change and clears the error when the server answers', async () => {
    const setup = await withVisit(1);
    const { view } = mount(setup.services);
    setup.connectivity.set(false);
    setup.services.bus.emit('connectivity-changed', { online: false });
    view.querySelector<HTMLButtonElement>('.cart-line__remove')?.click();
    await vi.waitFor(() => expect(view.querySelector('at-error-state')).not.toBeNull());

    setup.connectivity.set(true);
    // The retry re-reads the cart; the state disappears with the server copy.
    view.querySelector<HTMLButtonElement>('at-error-state button')?.click();
    await vi.waitFor(() => expect(view.querySelector('at-error-state')).toBeNull());
  });

  it('shows the visit-ended state at full screen when the server says so', async () => {
    const setup = await withVisit(1);
    vi.spyOn(setup.api, 'getCart').mockResolvedValue({
      ok: false,
      error: 'session-expired',
      status: 410,
    });
    const { view } = mount(setup.services);
    await vi.waitFor(() =>
      expect(text(view, 'at-error-state .at-error__heading')).toBe(copy.errors.expired.title),
    );
    expect(view.querySelector('at-error-state a')?.getAttribute('href')).toBe(PATHS.storeEntry('demo'));
  });

  it('shows an empty cart with the way back to scanning', async () => {
    const setup = await withVisit(0);
    const { view } = mount(setup.services);
    expect(view.querySelector<HTMLElement>('.cart__empty')?.hidden).toBe(false);
    expect(view.querySelector('.cart__empty a')?.getAttribute('href')).toBe(PATHS.scanner);
    expect(view.querySelector<HTMLElement>('.cart__dock')?.hidden).toBe(true);
  });

  it('asks to enter the store first when there is no visit', () => {
    const { view } = mount(testServices().services);
    expect(text(view, 'h1')).toBe(copy.noSession.title);
  });

  it('is registered at the address other screens link to', async () => {
    expect(compileRoute(cartFeature.path).match(PATHS.cart)).toEqual({});
    expect(cartFeature.title(esMX)).toBe(copy.title);
    expect(await cartFeature.load()).toBe('at-cart');
  });
});

describe('cart screen on the way out', () => {
  it('saves a quantity tap that is still waiting when the page is hidden', async () => {
    const setup = testServices(true, 'granted');
    const session = await setup.api.startSession('demo');
    if (!session.ok) throw new Error(session.error);
    setup.services.session.save(session.value, 'demo');
    const scanned = await setup.api.scanItem(session.value.sessionId, BARCODES.ean13);
    if (scanned.ok) setup.services.session.saveCart(scanned.value);
    const update = vi.spyOn(setup.api, 'updateQuantity');

    const view = document.createElement('at-cart') as CartView;
    view.context = {
      params: {},
      query: new URLSearchParams(),
      strings: esMX,
      services: setup.services,
      navigate: vi.fn(),
    };
    document.body.replaceChildren(view);
    view.querySelector('at-quantity-stepper')?.querySelectorAll('button')[1]?.click();
    window.dispatchEvent(new Event('pagehide'));
    expect(update).toHaveBeenCalledWith(session.value.sessionId, 'p-leche', 2);
  });
});
