import type { AdminOverviewDto } from '@al-tiro/contracts';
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
      checks: { total: 2, matched: 2, mismatch: 0 },
      createdAt: '2026-01-05T12:00:00.000Z',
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
      checks: { total: 1, matched: 0, mismatch: 1 },
      createdAt: '2026-01-04T12:00:00.000Z',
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

/** A fake AdminApi: the view reads through the port, never through fetch. */
const fakeApi = (handler: () => Promise<ApiResult<AdminOverviewDto>>): AdminApi => ({
  overview: vi.fn(handler),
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
  return { view, navigate, services };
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
    expect(view.querySelector('.admin__demonstration-label')?.textContent).toBe(
      copy.totals.demonstration,
    );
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
    const { view } = mount({ overview: () => pending });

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
});
