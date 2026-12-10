import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AtBottomSheet } from '../ui';
import { defineElements } from '../ui';
import { esMX } from '../i18n/es-MX';
import { InMemoryMerchantApi } from '../services/api/in-memory-merchant-api';
import { createAppMenu, createMenuTrigger, type AppMenu } from './app-menu';
import { signInTestMerchant, testServices } from './test-support';

defineElements();

const copy = esMX.shell.menu;

const go = (path: string) => history.replaceState(null, '', path);

const open = (menu: AppMenu) => {
  menu.open();
  const sheet = menu.element as AtBottomSheet;
  const dialog = sheet.querySelector('dialog');
  if (!dialog) throw new Error('missing dialog');
  return dialog;
};

const rows = (menu: AppMenu): readonly HTMLElement[] => [
  ...menu.element.querySelectorAll<HTMLElement>('.app-menu__link'),
];

const labels = (menu: AppMenu): readonly string[] =>
  rows(menu).map((row) => row.querySelector('.at-row__title')?.textContent ?? '');

const setup = (services = testServices().services) => {
  const navigate = vi.fn(() => Promise.resolve());
  const menu = createAppMenu({ services, strings: esMX, navigate, win: window });
  document.body.replaceChildren(menu.element);
  return { menu, services, navigate };
};

describe('the app menu', () => {
  beforeEach(() => {
    go('/');
  });

  it('lists the visitor destinations and marks the current one', () => {
    go('/tiendas');
    const { menu } = setup();
    const dialog = open(menu);

    expect(dialog.querySelector('.app-menu__title')?.textContent).toBe(copy.title);
    expect(labels(menu)).toEqual([copy.home, copy.enter]);
    expect(rows(menu)[0]?.getAttribute('href')).toBe('/tiendas');
    expect(rows(menu)[0]?.getAttribute('aria-current')).toBe('page');
    expect(rows(menu)[1]?.getAttribute('href')).toBe('/entrar');
    // No session: neither the panel nor "Cerrar sesión" are offered.
    expect(labels(menu)).not.toContain(copy.panel);
    expect(labels(menu)).not.toContain(copy.signOut);
  });

  it.each([
    ['visitor', null, [copy.home, copy.enter]],
    ['buyer', 'buyer', [copy.home, copy.purchases, copy.signOut]],
    [
      'seller',
      'seller',
      [copy.panel, copy.products, copy.merchant, copy.team, copy.verifyExit, copy.signOut],
    ],
    ['reviewer', 'reviewer', [copy.staff, copy.signOut]],
    ['admin', 'admin', [copy.admin, copy.signOut]],
  ] as const)(
    'gives a %s exactly the destinations of their role, with no impact entry (#361)',
    (role, accountRole, expectedLabels) => {
      const { menu, services } = setup();
      if (accountRole !== null) {
        services.merchantSession.save({
          token: 'session-token',
          expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
          merchant: {
            id: 'account-1',
            name: 'Cuenta',
            email: 'cuenta@ejemplo.mx',
            role: accountRole,
            storeId: null,
          },
        });
      }
      open(menu);

      // The menu lists exactly what the role can reach: the removed calculator is not one of
      // the destinations, under any label (#361).
      expect(labels(menu)).toEqual(expectedLabels);
    },
  );

  it('gives a signed-in merchant their stores, the panel and a way to sign out', async () => {
    const merchantApi = new InMemoryMerchantApi();
    const setupServices = testServices(true, 'granted', null, { merchantApi });
    await signInTestMerchant(merchantApi, setupServices.services);
    go('/panel');
    const { menu, services } = setup(setupServices.services);
    open(menu);

    expect(labels(menu)).toEqual([
      copy.panel,
      copy.products,
      copy.merchant,
      copy.team,
      copy.verifyExit,
      copy.signOut,
    ]);
    expect(rows(menu)[0]?.getAttribute('href')).toBe('/panel');
    expect(rows(menu)[0]?.getAttribute('aria-current')).toBe('page');
    expect(rows(menu)[1]?.getAttribute('href')).toBe('/panel/productos');
    expect(rows(menu)[2]?.getAttribute('href')).toBe('/alta');
    // "Equipo" follows the stores entry (#338): the people who review for those stores.
    expect(rows(menu)[3]?.getAttribute('href')).toBe('/alta/equipo');
    // A seller verifies the exit at their own stores, so the staff screen is in their menu (#339).
    expect(rows(menu)[4]?.getAttribute('href')).toBe('/staff');

    // A reviewer session left on the same phone is the next person's leak: sign-out clears it.
    services.staffSession.save({ stores: [{ id: 'store-demo', name: 'Demo' }] });
    const signOut = rows(menu)[5] as HTMLButtonElement;
    signOut.click();
    expect(services.merchantSession.load()).toBeNull();
    expect(services.staffSession.load()).toBeNull();
    expect((menu.element as AtBottomSheet).open).toBe(false);
  });

  it('offers the last paid receipt until it expires (#292)', () => {
    const { menu, services } = setup();
    services.session.save({
      sessionId: 'abcdefghijklmnopqrstuv',
      expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
      store: { id: 'store-demo', name: 'Demo', paymentMode: 'demo' },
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
    services.session.rememberReceipt('paid-session-id', new Date(Date.now() + 7_200_000).toISOString());

    open(menu);

    expect(labels(menu)).toEqual([copy.home, copy.enter, copy.receipt]);
    expect(rows(menu)[2]?.getAttribute('href')).toBe('/comprobante');

    // Once the receipt expired there is nothing left to open: the entry disappears.
    services.session.rememberReceipt('paid-session-id', new Date(Date.now() - 1_000).toISOString());
    menu.close();
    open(menu);
    expect(labels(menu)).not.toContain(copy.receipt);
  });

  it('signing out navigates to the account screen replacing the current entry', async () => {
    const merchantApi = new InMemoryMerchantApi();
    const services = testServices(true, 'granted', null, { merchantApi }).services;
    await signInTestMerchant(merchantApi, services);
    const { menu, navigate } = setup(services);
    open(menu);

    (rows(menu)[rows(menu).length - 1] as HTMLButtonElement).click();
    expect(navigate).toHaveBeenCalledWith('/entrar', { replace: true });
  });

  it('signing out leaves no account state behind, including the open shopper visit', async () => {
    const merchantApi = new InMemoryMerchantApi();
    const setupServices = testServices(true, 'granted', null, { merchantApi });
    await signInTestMerchant(merchantApi, setupServices.services);
    setupServices.services.merchantStoreRecord.save({
      id: 'store-x',
      name: 'Abarrotes X',
      branch: null,
      entryCode: 'x',
      paymentMode: 'demo',
      entryPath: '/s/x',
      copiedProducts: 0,
      livePaymentsAllowed: true,
    });
    setupServices.services.merchantStoreRecord.saveSelectedId('store-x');
    const shopper = await setupServices.api.startSession('demo');
    if (!shopper.ok) throw new Error(shopper.error);
    setupServices.services.session.save(shopper.value, 'demo');

    const { menu, services } = setup(setupServices.services);
    open(menu);
    (rows(menu)[rows(menu).length - 1] as HTMLButtonElement).click();

    expect(services.merchantSession.load()).toBeNull();
    // The store record and the panel's selected store are merchant-specific: both must go (#195).
    expect(services.merchantStoreRecord.load()).toBeNull();
    expect(services.merchantStoreRecord.loadSelectedId()).toBeNull();
    // One login for every role (ADR-0020): the visit started by the buyer belongs to the account
    // that is leaving, so the next person on this phone does not inherit a cart.
    expect(services.session.load()).toBeNull();
  });

  it('closes on the close button, on a link tap and on browser back', () => {
    const { menu, navigate } = setup();
    const sheet = menu.element as AtBottomSheet;

    open(menu);
    (menu.element.querySelector('.app-menu__close') as HTMLButtonElement).click();
    expect(sheet.open).toBe(false);

    open(menu);
    const link = rows(menu)[0] as HTMLAnchorElement;
    link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(sheet.open).toBe(false);
    expect(navigate).not.toHaveBeenCalled(); // the router's document listener navigates, not the menu

    open(menu);
    window.dispatchEvent(new PopStateEvent('popstate', { state: { index: 1 } }));
    expect(sheet.open).toBe(false);
  });

  it('goes home from an unknown address, where the shell shows its 404 message', () => {
    go('/no-existe');
    const { menu } = setup();
    open(menu);
    expect(labels(menu)[0]).toBe(copy.home);
    expect(rows(menu).some((row) => row.getAttribute('aria-current') === 'page')).toBe(false);
    expect(menu.element.querySelector('.app-menu__list')?.textContent).toContain(copy.enter);
  });

  it('removes the sheet and stops listening when the shell stops', () => {
    const { menu } = setup();
    open(menu);
    menu.destroy();
    expect(document.querySelector('at-bottom-sheet')).toBeNull();
    // A later popstate must not throw or resurrect the sheet.
    expect(() => window.dispatchEvent(new PopStateEvent('popstate'))).not.toThrow();
  });
});

describe('the menu trigger', () => {
  it('is an icon button with an accessible name that opens the menu', () => {
    const onOpen = vi.fn();
    const trigger = createMenuTrigger(esMX, onOpen);

    expect(trigger.className).toContain('at-icon-button');
    expect(trigger.getAttribute('aria-label')).toBe(copy.open);
    expect(trigger.getAttribute('aria-haspopup')).toBe('dialog');
    expect(trigger.textContent).toBe('');
    expect(trigger.querySelector('.at-icon')).not.toBeNull();

    trigger.click();
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('is inert when a screen has no shell menu (view tests mounted in isolation)', () => {
    const trigger = createMenuTrigger(esMX, undefined);
    expect(() => trigger.click()).not.toThrow();
  });
});
