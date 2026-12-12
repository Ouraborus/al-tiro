import type {
  BuyerPurchaseDetailDto,
  BuyerPurchaseDto,
  BuyerPurchasesDto,
  CartLineDto,
  CheckoutDto,
} from '@al-tiro/contracts';
import { describe, expect, it, vi } from 'vitest';
import { createAppMenu, createMenuTrigger } from '../../app/app-menu';
import type { ViewContext } from '../../app/feature';
import { compileRoute } from '../../app/route-pattern';
import { testServices } from '../../app/test-support';
import { esMX } from '../../i18n/es-MX';
import { failure, success } from '../../services/api/shopper-api';
import { defineElements, type AtBottomSheet } from '../../ui';
import { purchasesFeature, purchaseDetailFeature } from './index';
import { PurchaseDetailView } from './purchase-detail-view';
import { formatPaidAt } from './purchases-state';
import { PurchasesView } from './purchases-view';

defineElements();
if (!customElements.get('at-purchases')) customElements.define('at-purchases', PurchasesView);
if (!customElements.get('at-purchase-detail')) {
  customElements.define('at-purchase-detail', PurchaseDetailView);
}

const copy = esMX.purchases;

const purchase = (checkoutId: string, overrides: Partial<BuyerPurchaseDto> = {}): BuyerPurchaseDto => ({
  checkoutId,
  storeName: 'Súper Al Tiro Demo',
  paidAt: '2026-12-08T19:42:00.000Z',
  totalCentavos: 5_300,
  itemCount: 2,
  receiptStatus: 'valid',
  simulated: false,
  ...overrides,
});

const milk: CartLineDto = {
  kind: 'unit',
  key: 'p-leche',
  productId: 'p-leche',
  name: 'Leche deslactosada alpura 1 L',
  unitPriceCentavos: 2_850,
  quantity: 1,
  totalCentavos: 2_850,
};
const tomato: CartLineDto = {
  kind: 'weighed',
  key: 'p-jitomate#1',
  productId: 'p-jitomate',
  name: 'Jitomate saladet',
  pricePerKgCentavos: 3_290,
  grams: 745,
  totalCentavos: 2_451,
};

const detail = (
  checkoutId: string,
  overrides: Partial<BuyerPurchaseDetailDto> = {},
): BuyerPurchaseDetailDto => ({
  ...purchase(checkoutId),
  lines: [milk, tomato],
  ...overrides,
});

const checkoutOf = (id: string): CheckoutDto => ({
  id,
  status: 'paid',
  totalCentavos: 5_300,
  subtotalCentavos: 5_300,
  discounts: [],
  paymentRequest: null,
  receiptId: 'receipt-1',
  failureReason: null,
  simulated: false,
});

const buyerSession = {
  token: 'session-token',
  merchant: {
    id: 'account-buyer',
    name: 'Compradora de demostración',
    email: 'comprador@al-tiro.mx',
    role: 'buyer' as const,
    storeId: null,
  },
  expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
};

type Setup = ReturnType<typeof testServices>;

const mount = (tag: 'at-purchases' | 'at-purchase-detail', setup: Setup) => {
  const navigate = vi.fn(() => Promise.resolve());
  const view = document.createElement(tag) as PurchasesView | PurchaseDetailView;
  const context: ViewContext = {
    params: tag === 'at-purchase-detail' ? { checkoutId: 'checkout-1' } : {},
    query: new URLSearchParams(),
    strings: esMX,
    services: setup.services,
    navigate,
    openMenu: vi.fn(),
  };
  view.context = context;
  document.body.replaceChildren(view);
  return { view, navigate, services: setup.services };
};

const listUrls = (view: HTMLElement): readonly (string | null)[] =>
  [...view.querySelectorAll<HTMLAnchorElement>('.purchases__purchase')].map((a) => a.getAttribute('href'));

describe('purchases list screen (/compras)', () => {
  it('lists the paid purchases with store, date, item count, total and receipt status', async () => {
    const setup = testServices();
    const page: BuyerPurchasesDto = {
      purchases: [
        purchase('checkout-1'),
        purchase('checkout-2', {
          storeName: 'Abarrotes de Katia',
          paidAt: '2026-12-07T15:05:00.000Z',
          totalCentavos: 2_850,
          itemCount: 1,
          receiptStatus: 'used',
        }),
        purchase('checkout-3', { receiptStatus: 'expired' }),
      ],
      nextCursor: null,
    };
    vi.spyOn(setup.services.api, 'listPurchases').mockResolvedValue(success(page));
    const { view } = mount('at-purchases', setup);

    await vi.waitFor(() => expect(view.querySelectorAll('.purchases__purchase')).toHaveLength(3));
    expect(view.querySelector('h1')?.textContent).toBe(copy.heading);
    expect(listUrls(view)).toEqual(['/compras/checkout-1', '/compras/checkout-2', '/compras/checkout-3']);
    const first = view.querySelector('.purchases__purchase');
    expect(first?.querySelector('.at-row__title')?.textContent).toBe('Súper Al Tiro Demo');
    expect(first?.querySelector('.purchases__date')?.textContent).toBe(
      copy.whenItems(formatPaidAt('2026-12-08T19:42:00.000Z'), 2),
    );
    expect(first?.querySelector('at-price')?.getAttribute('centavos')).toBe('5300');
    // The receipt status is named, not only coloured (WCAG 1.4.1).
    expect([...view.querySelectorAll('.purchases__purchase .at-badge')].map((b) => b.textContent)).toEqual([
      'Vigente',
      'Usado',
      'Vencido',
    ]);
    expect(copy.status).toEqual({ valid: 'Vigente', used: 'Usado', expired: 'Vencido' });
    // The finished load is announced politely.
    await vi.waitFor(() =>
      expect(view.querySelector('[role="status"]')?.textContent).toBe(copy.announcer.loaded(3)),
    );
  });

  it('loads the next page with the cursor when the shopper asks for more', async () => {
    const setup = testServices();
    const first: BuyerPurchasesDto = {
      purchases: Array.from({ length: 20 }, (_, index) => purchase(`checkout-${index + 1}`)),
      nextCursor: '2026-12-01T10:00:00.000Z',
    };
    const second: BuyerPurchasesDto = {
      purchases: [purchase('checkout-21', { paidAt: '2026-11-30T10:00:00.000Z' })],
      nextCursor: null,
    };
    const list = vi
      .spyOn(setup.services.api, 'listPurchases')
      .mockResolvedValueOnce(success(first))
      .mockResolvedValueOnce(success(second));
    const { view } = mount('at-purchases', setup);

    await vi.waitFor(() => expect(view.querySelectorAll('.purchases__purchase')).toHaveLength(20));
    const more = view.querySelector<HTMLButtonElement>('.purchases__more');
    expect(more?.textContent).toBe(copy.more);
    more?.click();
    await vi.waitFor(() => expect(view.querySelectorAll('.purchases__purchase')).toHaveLength(21));
    // The cursor travels back to the API: no page number is invented on the device.
    expect(list.mock.calls[1]).toEqual(['2026-12-01T10:00:00.000Z']);
    // The end of the history hides the action instead of leaving a dead button.
    await vi.waitFor(() =>
      expect(view.querySelector<HTMLButtonElement>('.purchases__more')?.hidden).toBe(true),
    );
    await vi.waitFor(() =>
      expect(view.querySelector('[role="status"]')?.textContent).toBe(copy.announcer.more(1)),
    );
  });

  it('says there are no purchases yet and offers the stores', async () => {
    const setup = testServices();
    vi.spyOn(setup.services.api, 'listPurchases').mockResolvedValue(
      success({ purchases: [], nextCursor: null }),
    );
    const { view } = mount('at-purchases', setup);

    await vi.waitFor(() => expect(view.querySelector<HTMLElement>('.purchases__empty')?.hidden).toBe(false));
    expect(view.querySelector('.purchases__empty h2')?.textContent).toBe('Aún no tienes compras.');
    expect(view.querySelector('.purchases__empty a')?.getAttribute('href')).toBe('/tiendas');
    expect(view.querySelector('.purchases__empty a')?.textContent).toBe(copy.empty.action);
  });

  it('reports a failure with the shared error state and retries', async () => {
    const setup = testServices();
    const list = vi
      .spyOn(setup.services.api, 'listPurchases')
      .mockResolvedValueOnce(failure('network-unavailable', 0))
      .mockResolvedValueOnce(success({ purchases: [purchase('checkout-1')], nextCursor: null }));
    const { view } = mount('at-purchases', setup);

    await vi.waitFor(() => expect(view.querySelector('at-error-state')).not.toBeNull());
    expect(view.querySelector('at-error-state .at-error__heading')?.textContent).toBe(
      copy.errors.offline.title,
    );
    view.querySelector<HTMLButtonElement>('at-error-state button')?.click();
    await vi.waitFor(() => expect(view.querySelectorAll('.purchases__purchase')).toHaveLength(1));
    expect(list).toHaveBeenCalledTimes(2);
  });
});

describe('purchase detail screen (/compras/:checkoutId)', () => {
  const openDetail = async (
    setup: Setup,
    purchaseId = 'checkout-1',
    overrides: Partial<BuyerPurchaseDetailDto> = {},
  ) => {
    vi.spyOn(setup.services.api, 'getPurchase').mockResolvedValue(success(detail(purchaseId, overrides)));
    const mounted = mount('at-purchase-detail', setup);
    await vi.waitFor(() => expect(mounted.view.querySelector('.purchase-detail__store')).not.toBeNull());
    return mounted;
  };

  it('shows the lines and the total of the purchase', async () => {
    const setup = testServices();
    const { view } = await openDetail(setup);

    expect(view.querySelector('h1')?.textContent).toBe(copy.detail.heading);
    expect(view.querySelector('.purchase-detail__store')?.textContent).toBe('Súper Al Tiro Demo');
    expect(view.querySelector('.purchase-detail__when')?.textContent).toBe(
      copy.detail.paidAt(formatPaidAt('2026-12-08T19:42:00.000Z')),
    );
    expect(view.querySelector('.purchase-detail__status')?.textContent).toBe('Vigente');
    const lines = [...view.querySelectorAll('.purchase-detail__lines .at-row')];
    expect(lines.map((line) => line.querySelector('.at-row__title')?.textContent)).toEqual([
      'Leche deslactosada alpura 1 L',
      'Jitomate saladet',
    ]);
    expect(lines[0]?.querySelector('.at-row__meta')?.textContent).toBe(copy.detail.unitLine(1, '$28.50'));
    expect(lines[1]?.querySelector('.at-row__meta')?.textContent).toBe(copy.detail.weighed('745 g'));
    expect(view.querySelector('.purchase-detail__total at-price')?.getAttribute('centavos')).toBe('5300');
    // The back link returns to the history.
    expect(view.querySelector<HTMLAnchorElement>('.purchase-detail__back')?.getAttribute('href')).toBe(
      '/compras',
    );
  });

  it('offers "Ver comprobante" only when the receipt is valid and it is the device current visit', async () => {
    const setup = testServices();
    setup.services.session.save({
      sessionId: 'session-current',
      expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
      store: { id: 'store-demo', name: 'Súper Al Tiro Demo', paymentMode: 'demo' },
      cart: {
        id: 'cart-1',
        status: 'open',
        lines: [],
        itemCount: 0,
        totalCentavos: 0,
        discounts: [],
        payableCentavos: 0,
      },
    });
    const checkout = vi
      .spyOn(setup.services.api, 'getCheckout')
      .mockResolvedValue(success(checkoutOf('checkout-1')));
    const { view } = await openDetail(setup);

    await vi.waitFor(() =>
      expect(view.querySelector<HTMLAnchorElement>('.purchase-detail__receipt')).not.toBeNull(),
    );
    expect(view.querySelector<HTMLAnchorElement>('.purchase-detail__receipt')?.getAttribute('href')).toBe(
      '/comprobante',
    );
    expect(view.querySelector('.purchase-detail__receipt')?.textContent).toBe('Ver comprobante');
    expect(checkout).toHaveBeenCalledWith('session-current');
  });

  it('hides the receipt button when the purchase belongs to another visit or device', async () => {
    const setup = testServices();
    setup.services.session.save({
      sessionId: 'session-current',
      expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
      store: { id: 'store-demo', name: 'Súper Al Tiro Demo', paymentMode: 'demo' },
      cart: {
        id: 'cart-1',
        status: 'open',
        lines: [],
        itemCount: 0,
        totalCentavos: 0,
        discounts: [],
        payableCentavos: 0,
      },
    });
    // The device has another visit open, and no receipt to show for this purchase.
    vi.spyOn(setup.services.api, 'getCheckout').mockResolvedValue(success(checkoutOf('checkout-other')));
    const { view } = await openDetail(setup);

    await vi.waitFor(() =>
      expect(view.querySelector('.purchase-detail__receipt-slot')?.getAttribute('data-state')).toBe('hidden'),
    );
    expect(view.querySelector('.purchase-detail__receipt')).toBeNull();
  });

  it('does not ask for the checkout when the receipt is no longer valid', async () => {
    const setup = testServices();
    setup.services.merchantSession.save(buyerSession);
    const checkout = vi.spyOn(setup.services.api, 'getCheckout');
    const { view } = await openDetail(setup, 'checkout-1', { receiptStatus: 'used' });

    expect(view.querySelector('.purchase-detail__receipt')).toBeNull();
    expect(checkout).not.toHaveBeenCalled();
  });

  it('says the purchase is not there and offers the history', async () => {
    const setup = testServices();
    vi.spyOn(setup.services.api, 'getPurchase').mockResolvedValue(failure('not-found', 404));
    const { view } = mount('at-purchase-detail', setup);

    await vi.waitFor(() => expect(view.querySelector('.purchase-not-found')).not.toBeNull());
    expect(view.querySelector('.purchase-not-found h1')?.textContent).toBe(copy.detail.errors.notFound.title);
    expect(view.querySelector('.purchase-not-found a')?.getAttribute('href')).toBe('/compras');
  });
});

describe('purchases routes and menu (#343)', () => {
  it('is registered at /compras and /compras/:checkoutId for a buyer', async () => {
    expect(compileRoute(purchasesFeature.path).match('/compras')).toEqual({});
    expect(purchasesFeature.access).toBe('buyer');
    expect(purchasesFeature.title(esMX)).toBe(copy.title);
    expect(await purchasesFeature.load()).toBe('at-purchases');

    expect(compileRoute(purchaseDetailFeature.path).match('/compras/checkout-1')).toEqual({
      checkoutId: 'checkout-1',
    });
    expect(purchaseDetailFeature.access).toBe('buyer');
    expect(purchaseDetailFeature.title(esMX)).toBe(copy.detail.title);
    expect(await purchaseDetailFeature.load()).toBe('at-purchase-detail');
  });

  it('adds "Mis compras" to the buyer menu', () => {
    const services = testServices().services;
    services.merchantSession.save(buyerSession);
    history.replaceState(null, '', '/');
    const menu = createAppMenu({
      services,
      strings: esMX,
      navigate: vi.fn(() => Promise.resolve()),
      win: window,
    });
    document.body.replaceChildren(menu.element);
    menu.open();
    const sheet = menu.element as AtBottomSheet;
    const rows = [...sheet.querySelectorAll<HTMLAnchorElement>('a.app-menu__link')];
    const labels = rows.map((row) => row.querySelector('.at-row__title')?.textContent);
    expect(labels).toContain('Mis compras');
    expect(
      rows
        .find((row) => row.querySelector('.at-row__title')?.textContent === 'Mis compras')
        ?.getAttribute('href'),
    ).toBe('/compras');
    menu.destroy();
  });

  it('keeps the screen reachable from its own top row', () => {
    const setup = testServices();
    const view = document.createElement('at-purchases') as PurchasesView;
    view.context = {
      params: {},
      query: new URLSearchParams(),
      strings: esMX,
      services: setup.services,
      navigate: vi.fn(),
      openMenu: vi.fn(),
    };
    document.body.replaceChildren(view);
    expect(view.querySelector('.app-menu-trigger')).not.toBeNull();
    // The list screen has no dead end: its own menu is the way to the rest of the app.
    expect(createMenuTrigger(esMX, undefined).getAttribute('aria-label')).toBe(esMX.shell.menu.open);
  });
});
