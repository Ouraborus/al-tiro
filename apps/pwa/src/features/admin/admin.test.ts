import type { AdminAccountsDto, AdminOverviewDto } from '@al-tiro/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AdminApi } from '../../services/api/admin-api';
import type { AppServices } from '../../app/composition-root';
import type { ViewContext } from '../../app/feature';
import { PATHS } from '../../app/paths';
import { testServices } from '../../app/test-support';
import { esMX } from '../../i18n/es-MX';
import { failure, success, type ApiResult } from '../../services/api/shopper-api';
import { defineElements, formatMoney } from '../../ui';
import { AdminView } from './admin-view';

defineElements();
if (!customElements.get('at-admin')) {
  customElements.define('at-admin', AdminView);
}

const copy = esMX.admin;

// Same formatting the screen uses: the expectations must not depend on the test machine's zone.
const DAY = new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'short' });
const DATE_TIME = new Intl.DateTimeFormat('es-MX', {
  day: 'numeric',
  month: 'short',
  hour: 'numeric',
  minute: '2-digit',
});
const dayOf = (iso: string): string => DAY.format(new Date(iso));
const dateTimeOf = (iso: string): string => DATE_TIME.format(new Date(iso));

/** Two tenants: a real store with a seller, plus the fictional store the demo seed loads (#108). */
const OVERVIEW: AdminOverviewDto = {
  generatedAt: '2026-12-08T18:30:00.000Z',
  from: '2026-11-08T18:30:00.000Z',
  to: '2026-12-08T18:30:00.000Z',
  totals: {
    stores: 2,
    accounts: { sellers: 1, buyers: 3, reviewers: 1, admins: 1 },
    real: { salesCentavos: 160_140, transactions: 3, checks: { total: 2, matched: 2, mismatch: 0 } },
    demonstration: {
      salesCentavos: 26_500,
      transactions: 1,
      checks: { total: 1, matched: 0, mismatch: 1 },
    },
    simulated: { salesCentavos: 0, transactions: 0, checks: { total: 0, matched: 0, mismatch: 0 } },
  },
  stores: [
    {
      id: 'store-esquina',
      name: 'Abarrotes La Esquina',
      branch: 'Centro',
      entryCode: 'esquina',
      paymentMode: 'live',
      demoData: false,
      owner: { id: 'merchant-katia', name: 'Katia López', email: 'katia@ejemplo.mx' },
      salesCentavos: 160_140,
      transactions: 3,
      simulatedSalesCentavos: 0,
      simulatedTransactions: 0,
      checks: { total: 2, matched: 2, mismatch: 0 },
      createdAt: '2026-01-05T12:00:00.000Z',
      archivedAt: null,
    },
    {
      id: 'store-demo',
      name: 'Súper Al Tiro Demo',
      branch: null,
      entryCode: 'demo',
      paymentMode: 'demo',
      demoData: true,
      owner: null,
      salesCentavos: 26_500,
      transactions: 1,
      simulatedSalesCentavos: 0,
      simulatedTransactions: 0,
      checks: { total: 1, matched: 0, mismatch: 1 },
      createdAt: '2026-01-04T12:00:00.000Z',
      archivedAt: null,
    },
  ],
};

const EMPTY: AdminOverviewDto = {
  ...OVERVIEW,
  totals: {
    ...OVERVIEW.totals,
    stores: 0,
    real: { salesCentavos: 0, transactions: 0, checks: { total: 0, matched: 0, mismatch: 0 } },
    demonstration: {
      salesCentavos: 0,
      transactions: 0,
      checks: { total: 0, matched: 0, mismatch: 0 },
    },
    accounts: { sellers: 0, buyers: 0, reviewers: 0, admins: 1 },
  },
  stores: [],
};

/** The account directory the admin reads under the overview: sellers, reviewers and a buyer count. */
const ACCOUNTS: AdminAccountsDto = {
  sellers: [
    {
      id: 'merchant-katia',
      name: 'Katia López',
      email: 'katia@ejemplo.mx',
      createdAt: '2026-01-05T12:00:00.000Z',
      stores: [
        {
          id: 'store-esquina',
          name: 'Abarrotes La Esquina',
          entryCode: 'esquina',
          suspended: false,
          paymentMode: 'live',
        },
        {
          id: 'store-centro',
          name: 'Sucursal Centro',
          entryCode: 'centro',
          suspended: true,
          paymentMode: 'demo',
        },
      ],
    },
    {
      id: 'merchant-demo',
      name: 'Comercio de demostración',
      email: 'demo@al-tiro.mx',
      createdAt: '2026-01-04T12:00:00.000Z',
      stores: [
        {
          id: 'store-demo',
          name: 'Súper Al Tiro Demo',
          entryCode: 'demo',
          suspended: false,
          paymentMode: 'demo',
        },
      ],
    },
  ],
  reviewers: [
    {
      id: 'merchant-demo-reviewer',
      name: 'Revisor de demostración',
      email: 'revisor@al-tiro.mx',
      employerId: 'merchant-demo',
      disabled: false,
      stores: [{ id: 'store-demo', name: 'Súper Al Tiro Demo' }],
    },
    {
      id: 'merchant-reviewer-baja',
      name: 'Revisor dado de baja',
      email: 'baja@ejemplo.mx',
      employerId: 'merchant-katia',
      disabled: true,
      stores: [],
    },
  ],
  buyers: { count: 3 },
};

const EMPTY_ACCOUNTS: AdminAccountsDto = {
  sellers: [],
  reviewers: [],
  buyers: { count: 0 },
};

/** The account directory is read from the same API port; a fake answers it without fetch. */
const accountsOk = async (): Promise<ApiResult<AdminAccountsDto>> => success(ACCOUNTS);

/** A fake AdminApi: the view reads through the port, never through fetch. */
const fakeApi = (
  overviewHandler: () => Promise<ApiResult<AdminOverviewDto>>,
  accountsHandler: () => Promise<ApiResult<AdminAccountsDto>> = accountsOk,
): AdminApi => ({
  overview: vi.fn(overviewHandler),
  accounts: vi.fn(accountsHandler),
  archiveStore: vi.fn(async (storeId: string) =>
    success({ id: storeId, archivedAt: '2026-12-11T18:00:00.000Z' }),
  ),
});

const successApi = (overview: AdminOverviewDto): AdminApi => fakeApi(async () => success(overview));

/** Mounts the view with the shell's context, as the router does. */
const mount = (adminApi: AdminApi) => {
  const { services: base } = testServices(true, 'granted', null);
  const services: AppServices = { ...base, adminApi };
  const view = document.createElement('at-admin') as AdminView;
  const navigate = vi.fn(() => Promise.resolve());
  const context: ViewContext = {
    params: {},
    query: new URLSearchParams(),
    strings: esMX,
    services,
    navigate,
  };
  view.context = context;
  document.body.replaceChildren(view);
  return { view, navigate, services, adminApi };
};

/** Waits for the asynchronous read to leave the loading state. */
const settle = async (view: HTMLElement) => {
  await vi.waitFor(() => {
    expect(view.querySelector('.admin__amount, .admin__empty, .admin__error')).not.toBeNull();
  });
};

/** The description (`dd`) of the label-value pair whose visible label is `label`. */
const valueOf = (root: HTMLElement, className: string, label: string): string | undefined =>
  [...root.querySelectorAll(`.${className}`)]
    .find((item) => item.querySelector('dt')?.textContent === label)
    ?.querySelector('dd')?.textContent ?? undefined;

afterEach(() => {
  document.body.replaceChildren();
});

describe('AdminView', () => {
  it('renders the window, the platform totals and the account count per role', async () => {
    const { view } = mount(successApi(OVERVIEW));
    await settle(view);

    // The router focused the loading heading; its replacement keeps the keyboard (#255).
    expect(document.activeElement).toBe(view.querySelector('h1'));
    expect(view.querySelector('h1')?.textContent).toBe(copy.heading);
    expect(view.querySelector('.admin__band .app-menu-trigger')?.getAttribute('aria-label')).toBe(
      esMX.shell.menu.open,
    );
    expect(view.querySelector('.admin__window')?.textContent).toBe(
      copy.window(dayOf(OVERVIEW.from), dayOf(OVERVIEW.to)),
    );
    // Only real money is the headline; demonstration money is a separate line (#300).
    expect(view.querySelector('.admin__amount')?.textContent).toBe(formatMoney(160_140));
    expect(view.querySelector('.admin__demonstration-label')?.textContent).toBe(copy.totals.demonstration);
    expect(view.querySelector('.admin__demonstration-value')?.textContent).toBe(
      copy.totals.demonstrationLine(formatMoney(26_500), 1, 1),
    );
    expect(valueOf(view, 'admin__stat', copy.totals.stores)).toBe('2');
    expect(valueOf(view, 'admin__stat', copy.totals.transactions)).toBe('3');
    expect(valueOf(view, 'admin__stat', copy.totals.checks)).toBe('2');
    expect(valueOf(view, 'admin__account', copy.roles.sellers)).toBe('1');
    expect(valueOf(view, 'admin__account', copy.roles.buyers)).toBe('3');
    expect(valueOf(view, 'admin__account', copy.roles.reviewers)).toBe('1');
    expect(valueOf(view, 'admin__account', copy.roles.admins)).toBe('1');
    // A finished load is announced politely, not through a focus change on the numbers.
    expect(view.querySelector('.at-visually-hidden[role="status"]')?.textContent).toBe(
      copy.updatedAt(dateTimeOf(OVERVIEW.generatedAt)),
    );
  });

  it('reports live stores simulated payments apart, never as real sales (#397)', async () => {
    const simulated = {
      salesCentavos: 2_650,
      transactions: 1,
      checks: { total: 0, matched: 0, mismatch: 0 },
    };
    const { view } = mount(successApi({ ...OVERVIEW, totals: { ...OVERVIEW.totals, simulated } }));
    await settle(view);

    const line = view.querySelector('.admin__simulated');
    expect(line?.textContent).toContain(copy.totals.simulated);
    expect(line?.textContent).toContain(copy.totals.simulatedLine('$26.50', 1));
    // The real figure is untouched by the simulated bucket.
    expect(view.querySelector('.admin__amount')?.textContent).toBe(formatMoney(160_140));
  });
  it('renders one card per store with its owner, entry code, payment mode and numbers', async () => {
    const { view } = mount(successApi(OVERVIEW));
    await settle(view);

    const cards = [...view.querySelectorAll('.admin__store')];
    expect(cards).toHaveLength(2);

    const real = cards[0];
    expect(real?.querySelector('.admin__store-name')?.textContent).toBe('Abarrotes La Esquina');
    expect(real?.querySelector('.admin__store-branch')?.textContent).toBe('Centro');
    expect(real?.querySelector('.admin__owner-name')?.textContent).toBe('Katia López');
    expect(real?.querySelector('.admin__owner-email')?.textContent).toBe('katia@ejemplo.mx');
    expect(valueOf(real as HTMLElement, 'admin__fact', copy.stores.entryCode)).toBe('esquina');
    expect(valueOf(real as HTMLElement, 'admin__fact', copy.stores.paymentMode)).toBe(copy.stores.live);
    expect(valueOf(real as HTMLElement, 'admin__fact', copy.stores.sales)).toBe(formatMoney(160_140));
    expect(valueOf(real as HTMLElement, 'admin__fact', copy.stores.transactions)).toBe('3');
    expect(valueOf(real as HTMLElement, 'admin__fact', copy.stores.checks)).toBe('2');
    expect(valueOf(real as HTMLElement, 'admin__fact', copy.stores.differencesLabel)).toBe(
      copy.stores.differences(0),
    );
    // A real store is never labelled as demonstration data.
    expect(real?.querySelector('.admin__store-demo')).toBeNull();

    const demo = cards[1];
    expect(demo?.querySelector('.admin__store-demo')?.textContent).toContain(copy.stores.demoData);
    // The seeded store has no seller: the card says so instead of leaving the owner blank.
    expect(demo?.querySelector('.admin__owner-name')?.textContent).toBe(copy.stores.noOwner);
    expect(demo?.querySelector('.admin__owner-email')).toBeNull();
    expect(valueOf(demo as HTMLElement, 'admin__fact', copy.stores.paymentMode)).toBe(copy.stores.simulated);
    expect(valueOf(demo as HTMLElement, 'admin__fact', copy.stores.differencesLabel)).toBe(
      copy.stores.differences(1),
    );
  });

  it('formats every amount from integer centavos, never from a float', async () => {
    const { view } = mount(successApi(OVERVIEW));
    await settle(view);

    expect(view.querySelector('.admin__amount')?.textContent).toBe('$1,601.40');
    const cards = [...view.querySelectorAll('.admin__store')];
    expect(valueOf(cards[0] as HTMLElement, 'admin__fact', copy.stores.sales)).toBe('$1,601.40');
    expect(valueOf(cards[1] as HTMLElement, 'admin__fact', copy.stores.sales)).toBe('$265.00');
  });

  it('shows a loading skeleton marked busy until the answer lands', async () => {
    let resolve!: (result: ApiResult<AdminOverviewDto>) => void;
    const pending = new Promise<ApiResult<AdminOverviewDto>>((done) => {
      resolve = done;
    });
    const { view } = mount({
      overview: () => pending,
      accounts: async () => success(ACCOUNTS),
      archiveStore: vi.fn(),
    });

    const content = view.querySelector('.admin__content');
    expect(content?.getAttribute('aria-busy')).toBe('true');
    expect(view.querySelector('.admin__loading')?.textContent).toBe(copy.loading);
    expect(view.querySelectorAll('.at-skeleton').length).toBeGreaterThan(0);

    resolve(success(OVERVIEW));
    await settle(view);
    expect(view.querySelector('.admin__content')?.getAttribute('aria-busy')).toBeNull();
    expect(view.querySelector('.at-skeleton')).toBeNull();
  });

  it('shows the empty platform with its next step, never a fake error', async () => {
    const { view } = mount(successApi(EMPTY));
    await settle(view);

    expect(view.querySelector('.admin__empty')?.textContent).toContain(copy.stores.emptyTitle);
    expect(view.querySelector('.admin__empty')?.textContent).toContain(copy.stores.emptyBody);
    expect(view.querySelectorAll('.admin__store')).toHaveLength(0);
    expect(view.textContent).not.toContain(copy.errors.unavailable.title);
    // An empty platform is announced too, so a screen reader user knows why there are no rows.
    expect(view.querySelector('.at-visually-hidden[role="status"]')?.textContent).toBe(
      `${copy.stores.emptyTitle}. ${copy.stores.emptyBody}`,
    );
  });

  it('shows the offline error and retries the same read', async () => {
    let calls = 0;
    const adminApi = fakeApi(async () => {
      calls += 1;
      return calls === 1 ? failure<AdminOverviewDto>('network-unavailable', 0) : success(OVERVIEW);
    });
    const { view } = mount(adminApi);
    await settle(view);

    expect(view.querySelector('.admin__error')?.textContent).toContain(copy.errors.offline.title);
    expect(view.querySelector('at-error-state')?.getAttribute('tone')).toBe('info');
    const retry = view.querySelector<HTMLButtonElement>('at-error-state .at-error__actions button');
    expect(retry?.textContent).toBe(copy.retry);

    retry?.click();
    await vi.waitFor(() => {
      expect(view.querySelector('.admin__amount')?.textContent).toBe(formatMoney(160_140));
    });
    expect(calls).toBe(2);
  });

  it('explains a forbidden account instead of offering a retry that cannot work', async () => {
    const { view } = mount(fakeApi(async () => failure<AdminOverviewDto>('forbidden', 403)));
    await settle(view);

    expect(view.querySelector('.admin__error')?.textContent).toContain(copy.errors.forbidden.title);
    expect(view.querySelector('at-error-state')?.getAttribute('tone')).toBe('warning');
    expect(view.querySelector('at-error-state .at-error__actions button')).toBeNull();
  });

  it('sends an expired session back to the unified sign-in', async () => {
    const { view, navigate, services } = mount(
      fakeApi(async () => failure<AdminOverviewDto>('unauthorized', 401)),
    );
    // A live-looking hint on this device: the 401 must clear it, not just redirect.
    services.merchantSession.save({
      token: 'test-session-token',
      merchant: {
        id: 'merchant-admin',
        name: 'Admin Al Tiro',
        email: 'admin@al-tiro.mx',
        role: 'admin',
        storeId: null,
      },
      expiresAt: '2099-01-01T00:00:00.000Z',
    });
    const back = encodeURIComponent(PATHS.admin);

    await vi.waitFor(() => {
      expect(navigate).toHaveBeenCalledWith(`${PATHS.access}?motivo=sesion&volver=${back}`, {
        replace: true,
      });
    });
    // The dead hint is dropped so the next visit starts at sign-in, not on a broken screen.
    expect(services.merchantSession.load()).toBeNull();
    expect(view.querySelector('.admin__error')).toBeNull();
  });
  /* ---------- Account directory (#344) ---------- */

  /** The card whose visible name is `name`; order comes from the API, not from the test. */
  const cardNamed = (root: HTMLElement, itemClass: string, nameClass: string, name: string) => {
    const card = [...root.querySelectorAll<HTMLElement>(`.${itemClass}`)].find(
      (item) => item.querySelector(`.${nameClass}`)?.textContent === name,
    );
    if (!card) throw new Error(`no ${itemClass} named ${name}`);
    return card;
  };

  /** The names of the rows currently visible under the filter. */
  const visibleNames = (root: HTMLElement, itemClass: string, nameClass: string): string[] =>
    [...root.querySelectorAll<HTMLElement>(`.${itemClass}:not([hidden])`)].map(
      (item) => item.querySelector(`.${nameClass}`)?.textContent ?? '',
    );

  it('shows every seller with its stores and every reviewer with employer and assigned stores', async () => {
    const { view } = mount(successApi(OVERVIEW));
    await settle(view);

    expect(view.querySelector('.admin__accounts-sellers .admin__section-title')?.textContent).toBe(
      copy.accounts.sellers.heading,
    );
    expect(view.querySelectorAll('.admin__seller')).toHaveLength(2);

    // A seller's card: its own contact, when the account was created and each store it owns.
    const katia = cardNamed(view, 'admin__seller', 'admin__seller-name', 'Katia López');
    expect(katia.querySelector('.admin__seller-email')?.textContent).toBe('katia@ejemplo.mx');
    const stores = [...katia.querySelectorAll<HTMLElement>('.admin__seller-store')];
    expect(stores).toHaveLength(2);
    expect(stores[0]?.querySelector('.admin__seller-store-name')?.textContent).toBe('Abarrotes La Esquina');
    expect(stores[0]?.querySelector('.admin__store-entry')?.textContent).toContain('esquina');
    expect(stores[0]?.querySelector('.admin__store-mode')?.textContent).toBe(copy.stores.live);
    expect(stores[0]?.querySelector('.admin__store-suspended')).toBeNull();
    expect(stores[1]?.querySelector('.admin__store-mode')?.textContent).toBe(copy.stores.simulated);
    expect(stores[1]?.querySelector('.admin__store-suspended')?.textContent).toBe(
      copy.accounts.sellers.suspended,
    );
    // Buyers are only a count: no shopper data appears in the directory.
    expect(view.querySelector('.admin__buyers')?.textContent).toBe(copy.accounts.sellers.buyers(3));

    // A reviewer's card: who employs it and where it may verify.
    expect(view.querySelector('.admin__accounts-reviewers .admin__section-title')?.textContent).toBe(
      copy.accounts.reviewers.heading,
    );
    expect(view.querySelectorAll('.admin__reviewer')).toHaveLength(2);
    const demoReviewer = cardNamed(
      view,
      'admin__reviewer',
      'admin__reviewer-name',
      'Revisor de demostración',
    );
    expect(demoReviewer.querySelector('.admin__reviewer-email')?.textContent).toBe('revisor@al-tiro.mx');
    expect(demoReviewer.querySelector('.admin__reviewer-employer')?.textContent).toContain(
      'Comercio de demostración',
    );
    expect(
      [...demoReviewer.querySelectorAll('.admin__reviewer-store')].map((store) => store.textContent),
    ).toEqual(['Súper Al Tiro Demo']);
    expect(demoReviewer.querySelector('.admin__reviewer-disabled')).toBeNull();

    // A reviewer the seller removed says so, and an unassigned reviewer says it has no stores.
    const disabled = cardNamed(view, 'admin__reviewer', 'admin__reviewer-name', 'Revisor dado de baja');
    expect(disabled.querySelector('.admin__reviewer-disabled')?.textContent).toBe(
      copy.accounts.reviewers.disabled,
    );
    expect(disabled.querySelector('.admin__reviewer-employer')?.textContent).toContain('Katia López');
    expect(disabled.querySelector('.admin__reviewer-store')).toBeNull();
    expect(disabled.textContent).toContain(copy.accounts.reviewers.noStores);

    // Read-only (ADR-0020): the directory never offers an editable control.
    expect(
      view.querySelectorAll(
        '.admin__seller input, .admin__seller button, .admin__reviewer input, .admin__reviewer button',
      ),
    ).toHaveLength(0);
  });

  it('filters both directories by name or email without another request', async () => {
    let accountsCalls = 0;
    const adminApi = fakeApi(
      async () => success(OVERVIEW),
      async () => {
        accountsCalls += 1;
        return success(ACCOUNTS);
      },
    );
    const { view } = mount(adminApi);
    await settle(view);

    const filter = view.querySelector<HTMLInputElement>('.admin__accounts-search input');
    if (!filter) throw new Error('the account directory has no filter input');
    expect(filter.type).toBe('search');
    expect(view.querySelector('.admin__accounts-search label')?.textContent).toBe(copy.accounts.filterLabel);

    filter.value = 'katia';
    filter.dispatchEvent(new Event('input', { bubbles: true }));
    expect(visibleNames(view, 'admin__seller', 'admin__seller-name')).toEqual(['Katia López']);
    expect(visibleNames(view, 'admin__reviewer', 'admin__reviewer-name')).toEqual([]);
    expect(view.querySelector('.admin__filter-status')?.textContent).toBe(copy.accounts.filterStatus(1, 0));
    expect(view.querySelector('.admin__accounts-empty--reviewers')?.hasAttribute('hidden')).toBe(false);

    // An email is a valid query too, and it narrows to the one reviewer it belongs to.
    filter.value = 'revisor@al-tiro.mx';
    filter.dispatchEvent(new Event('input', { bubbles: true }));
    expect(visibleNames(view, 'admin__seller', 'admin__seller-name')).toEqual([]);
    expect(visibleNames(view, 'admin__reviewer', 'admin__reviewer-name')).toEqual([
      'Revisor de demostración',
    ]);

    filter.value = 'nadie';
    filter.dispatchEvent(new Event('input', { bubbles: true }));
    expect(visibleNames(view, 'admin__seller', 'admin__seller-name')).toEqual([]);
    expect(visibleNames(view, 'admin__reviewer', 'admin__reviewer-name')).toEqual([]);
    expect(view.querySelector('.admin__accounts-empty--sellers')?.textContent).toContain(
      copy.accounts.sellers.noMatch,
    );
    expect(view.querySelector('.admin__accounts-empty--reviewers')?.textContent).toContain(
      copy.accounts.reviewers.noMatch,
    );
    expect(view.querySelector('.admin__filter-status')?.textContent).toBe(copy.accounts.filterStatus(0, 0));

    // Clearing the query brings the whole directory back.
    filter.value = '';
    filter.dispatchEvent(new Event('input', { bubbles: true }));
    expect(visibleNames(view, 'admin__seller', 'admin__seller-name')).toHaveLength(2);
    expect(visibleNames(view, 'admin__reviewer', 'admin__reviewer-name')).toHaveLength(2);
    expect(view.querySelector('.admin__filter-status')?.textContent).toBe('');

    // The filter is client side: one read of each endpoint, no request per keystroke.
    expect(accountsCalls).toBe(1);
  });

  it('explains an empty directory and handles its own failure like the rest of the view', async () => {
    const empty = mount(
      fakeApi(
        async () => success(OVERVIEW),
        async () => success(EMPTY_ACCOUNTS),
      ),
    );
    await settle(empty.view);
    expect(empty.view.querySelector('.admin__accounts-sellers')?.textContent).toContain(
      copy.accounts.sellers.emptyTitle,
    );
    expect(empty.view.querySelector('.admin__accounts-reviewers')?.textContent).toContain(
      copy.accounts.reviewers.emptyTitle,
    );
    expect(empty.view.querySelectorAll('.admin__seller, .admin__reviewer')).toHaveLength(0);
    document.body.replaceChildren();

    // A failed directory read uses the shared error state, and the retry reloads both reads.
    let accountsCalls = 0;
    const adminApi = fakeApi(
      async () => success(OVERVIEW),
      async () => {
        accountsCalls += 1;
        return accountsCalls === 1 ? failure<AdminAccountsDto>('network-unavailable', 0) : success(ACCOUNTS);
      },
    );
    const { view } = mount(adminApi);
    await settle(view);
    expect(view.querySelector('.admin__error')?.textContent).toContain(copy.errors.offline.title);
    view.querySelector<HTMLButtonElement>('at-error-state .at-error__actions button')?.click();
    await vi.waitFor(() => {
      expect(view.querySelectorAll('.admin__seller')).toHaveLength(2);
    });
    expect(accountsCalls).toBe(2);
  });
});

describe('archiving a store for support (#385)', () => {
  const archivedOverview: AdminOverviewDto = {
    ...OVERVIEW,
    stores: OVERVIEW.stores.map((store) =>
      store.id === 'store-esquina' ? { ...store, archivedAt: '2026-12-11T18:00:00.000Z' } : store,
    ),
  };

  it('offers "Archivar tienda" on real stores only, never on the demonstration store', async () => {
    const { view } = mount(successApi(OVERVIEW));
    await settle(view);
    const real = view.querySelector<HTMLElement>('[data-store-id="store-esquina"]');
    const demo = view.querySelector<HTMLElement>('[data-store-id="store-demo"]');
    expect(real?.querySelector('.admin__store-archive')?.getAttribute('aria-label')).toBe(
      'Archivar Abarrotes La Esquina',
    );
    expect(demo?.querySelector('.admin__store-archive')).toBeNull();
  });

  it('asks for a reason, archives through the port and reloads the overview', async () => {
    let calls = 0;
    const api = fakeApi(async () => success(calls++ === 0 ? OVERVIEW : archivedOverview));
    const { view } = mount(api);
    await settle(view);

    view.querySelector<HTMLButtonElement>('[data-store-id="store-esquina"] .admin__store-archive')?.click();
    const dialog = view.querySelector<HTMLDialogElement>('dialog.admin__sheet');
    expect(dialog?.querySelector('h2')?.textContent).toBe('¿Archivar Abarrotes La Esquina?');

    const form = dialog?.querySelector('form');
    form?.dispatchEvent(new Event('submit', { cancelable: true }));
    expect(dialog?.querySelector('.at-field__error')?.textContent).toBe(esMX.admin.archive.reasonError);
    expect(api.archiveStore).not.toHaveBeenCalled();

    const input = dialog?.querySelector<HTMLInputElement>('input[name="reason"]');
    if (!input) throw new Error('reason input missing');
    input.value = 'Tienda de prueba del equipo';
    form?.dispatchEvent(new Event('submit', { cancelable: true }));

    await vi.waitFor(() =>
      expect(api.archiveStore).toHaveBeenCalledWith('store-esquina', 'Tienda de prueba del equipo'),
    );
    await vi.waitFor(() =>
      expect(view.querySelector('[data-store-id="store-esquina"] .admin__store-archived')?.textContent).toBe(
        'Archivada',
      ),
    );
    // The archived store keeps its history but offers no second archive, and goes last.
    expect(view.querySelector('[data-store-id="store-esquina"] .admin__store-archive')).toBeNull();
    const ids = [...view.querySelectorAll<HTMLElement>('.admin__store')].map(
      (card) => card.dataset['storeId'],
    );
    expect(ids).toEqual(['store-demo', 'store-esquina']);
  });

  it('keeps the sheet open and says so when the archive fails', async () => {
    const api = fakeApi(async () => success(OVERVIEW));
    vi.mocked(api.archiveStore).mockResolvedValueOnce(failure('network-unavailable', 0));
    const { view } = mount(api);
    await settle(view);
    view.querySelector<HTMLButtonElement>('[data-store-id="store-esquina"] .admin__store-archive')?.click();
    const dialog = view.querySelector<HTMLDialogElement>('dialog.admin__sheet');
    const input = dialog?.querySelector<HTMLInputElement>('input[name="reason"]');
    if (!input) throw new Error('reason input missing');
    input.value = 'Duplicada';
    dialog?.querySelector('form')?.dispatchEvent(new Event('submit', { cancelable: true }));
    await vi.waitFor(() =>
      expect(dialog?.querySelector('.admin__sheet-error')?.textContent).toBe(esMX.admin.archive.failed),
    );
    expect(view.querySelector('dialog.admin__sheet')).not.toBeNull();
  });
});
