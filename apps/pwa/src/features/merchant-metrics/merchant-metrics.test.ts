import type { HourlySalesDto } from '@al-tiro/contracts';
import { describe, expect, it, vi } from 'vitest';
import type { AppServices } from '../../app/composition-root';
import type { ViewContext } from '../../app/feature';
import { PATHS } from '../../app/paths';
import { signInTestMerchant, testServices } from '../../app/test-support';
import { esMX } from '../../i18n/es-MX';
import { failure } from '../../services/api/shopper-api';
import { InMemoryMerchantApi, type InMemoryMetricsScript } from '../../services/api/in-memory-merchant-api';
import { defineElements } from '../../ui';
import { chooseStore, formatHour, localMidnight, metricsWindow, peakHour } from './merchant-metrics-state';
import { MetricsService } from './merchant-metrics.service';
import { MerchantMetricsView } from './merchant-metrics-view';

defineElements();
if (!customElements.get('at-merchant-metrics')) {
  customElements.define('at-merchant-metrics', MerchantMetricsView);
}

const copy = esMX.merchantMetrics;

const METRICS: InMemoryMetricsScript = {
  salesCentavos: 10_600,
  transactions: 2,
  averageTicketCentavos: 5_300,
  byHour: [
    { hour: 6, transactions: 1, salesCentavos: 2_650 },
    { hour: 23, transactions: 1, salesCentavos: 7_950 },
  ],
  checks: { total: 1, matched: 1, mismatch: 0 },
  checkRate: 50,
};

const createStore = async (
  merchantApi: InMemoryMerchantApi,
  services: AppServices,
  name = 'Abarrotes La Esquina',
  saveRecord = true,
) => {
  const created = await merchantApi.createStore({ name });
  if (!created.ok) throw new Error(`Could not create the test store: ${created.error}`);
  if (saveRecord) services.merchantStoreRecord.save(created.value);
  return created.value;
};

const mountView = (services: AppServices, query?: string) => {
  const view = document.createElement('at-merchant-metrics') as MerchantMetricsView;
  const navigate = vi.fn(() => Promise.resolve());
  const context: ViewContext = {
    params: {},
    query: new URLSearchParams(query ?? ''),
    strings: esMX,
    services,
    navigate,
  };
  view.context = context;
  document.body.replaceChildren(view);
  return { view, navigate };
};

const mount = async (
  options: {
    readonly metrics?: InMemoryMetricsScript;
    readonly signedIn?: boolean;
    /** Store names to create server-side, oldest first. `[]` means an account with no stores. */
    readonly storeNames?: readonly string[];
    /** Whether the device remembers the last created store (default true). */
    readonly saveRecord?: boolean;
    readonly query?: string;
    readonly services?: AppServices;
    readonly beforeMount?: (merchantApi: InMemoryMerchantApi) => void;
  } = {},
) => {
  const merchantApi = new InMemoryMerchantApi({ metrics: options.metrics ?? METRICS });
  const services = options.services ?? testServices(true, 'granted', null, { merchantApi }).services;
  const storeNames = options.storeNames ?? ['Abarrotes La Esquina'];
  if (options.signedIn !== false) {
    if (!options.services) await signInTestMerchant(merchantApi, services);
    for (const name of storeNames) {
      await createStore(merchantApi, services, name, options.saveRecord !== false);
    }
  }
  options.beforeMount?.(merchantApi);

  const { view, navigate } = mountView(services, options.query);
  return { view, merchantApi, navigate, services };
};

/** Waits for the asynchronous load to leave the loading state. */
const settle = async (view: HTMLElement) => {
  await vi.waitFor(() => {
    expect(
      view.querySelector('.merchant-metrics__amount, .merchant-metrics__empty, .merchant-metrics__error'),
    ).not.toBeNull();
  });
};

describe('merchant metrics state', () => {
  it('turns local days into the UTC window the API expects', () => {
    // 2026-12-03T05:30Z is 23:30 on 2026-12-02 in Mexico City (UTC−6 all year).
    const late = new Date('2026-12-03T05:30:00.000Z');
    expect(localMidnight(late, 'America/Mexico_City').toISOString()).toBe('2026-12-02T06:00:00.000Z');

    const today = metricsWindow(late, 'today', 'America/Mexico_City');
    expect(today.from.toISOString()).toBe('2026-12-02T06:00:00.000Z');
    expect(today.to.toISOString()).toBe('2026-12-03T06:00:00.000Z');

    const week = metricsWindow(late, 'week', 'America/Mexico_City');
    expect(week.from.toISOString()).toBe('2026-11-26T06:00:00.000Z');
    expect(week.to.toISOString()).toBe('2026-12-03T06:00:00.000Z');

    // Right at local midnight the day rolls over, never at 00:00 UTC.
    const midnight = new Date('2026-12-03T06:00:00.000Z');
    expect(metricsWindow(midnight, 'today', 'America/Mexico_City').from.toISOString()).toBe(
      '2026-12-03T06:00:00.000Z',
    );
  });

  it('computes the window in the store zone, never a fixed Mexico City offset (#153)', () => {
    // The same instant is 00:30 on Dec 3 in Cancún (UTC−5): its local day starts at 05:00Z.
    const late = new Date('2026-12-03T05:30:00.000Z');
    expect(localMidnight(late, 'America/Cancun').toISOString()).toBe('2026-12-03T05:00:00.000Z');
    expect(metricsWindow(late, 'today', 'America/Cancun')).toEqual({
      from: new Date('2026-12-03T05:00:00.000Z'),
      to: new Date('2026-12-04T05:00:00.000Z'),
    });

    // US daylight saving starts on 2026-03-08 in Tijuana: that local day is 23 hours long, so the
    // boundaries are the local midnights (08:00Z and 07:00Z), not a fixed 24 h step.
    const springForward = new Date('2026-03-08T12:00:00.000Z');
    expect(metricsWindow(springForward, 'today', 'America/Tijuana')).toEqual({
      from: new Date('2026-03-08T08:00:00.000Z'),
      to: new Date('2026-03-09T07:00:00.000Z'),
    });
  });

  it('finds the busiest hour and formats hours the local way', () => {
    const buckets: HourlySalesDto[] = [
      { hour: 6, transactions: 1, salesCentavos: 2_650 },
      { hour: 18, transactions: 1, salesCentavos: 2_650 },
      { hour: 23, transactions: 2, salesCentavos: 7_950 },
    ];
    expect(peakHour(buckets)?.hour).toBe(23);
    // Ties keep the earliest hour.
    expect(peakHour(buckets.slice(0, 2))?.hour).toBe(6);
    expect(peakHour([])).toBeNull();
    expect(formatHour(6)).toBe('06:00');
    expect(formatHour(23)).toBe('23:00');
  });

  it('picks the preferred store only when the API list contains it', () => {
    const stores = [
      {
        id: 'store-1',
        name: 'A',
        branch: null,
        entryCode: 'a',
        paymentMode: 'demo' as const,
        connected: false,
        codiStatus: null,
        suspendedAt: null,
        suspensionReason: null,
        livePaymentsAllowed: true,
        timeZone: 'America/Mexico_City' as const,
      },
      {
        id: 'store-2',
        name: 'B',
        branch: null,
        entryCode: 'b',
        paymentMode: 'demo' as const,
        connected: false,
        codiStatus: null,
        suspendedAt: null,
        suspensionReason: null,
        livePaymentsAllowed: true,
        timeZone: 'America/Mexico_City' as const,
      },
    ];
    expect(chooseStore(stores, 'store-2')?.id).toBe('store-2');
    // A remembered or shared id from another account is ignored, never fetched.
    expect(chooseStore(stores, 'store-9')?.id).toBe('store-1');
    expect(chooseStore(stores, null)?.id).toBe('store-1');
    expect(chooseStore([], 'store-1')).toBeNull();
  });
});

describe('MetricsService', () => {
  it('asks for the store window in local days and returns the DTO', async () => {
    const merchantApi = new InMemoryMerchantApi({ metrics: METRICS });
    const { services } = testServices(true, 'granted', null, { merchantApi });
    await signInTestMerchant(merchantApi, services);
    const store = await createStore(merchantApi, services);
    const service = new MetricsService(services, () => new Date('2026-12-03T05:30:00.000Z'));
    const stores = await service.listStores();
    if (!stores.ok) throw new Error('store list failed');
    const merchantStore = stores.stores[0];
    if (!merchantStore) throw new Error('no store');

    const result = await service.load('week', merchantStore);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.metrics.storeName).toBe(store.name);
    expect(result.metrics.salesCentavos).toBe(10_600);
    expect(merchantApi.metricsRequests).toEqual([
      {
        storeId: store.id,
        from: '2026-11-26T06:00:00.000Z',
        to: '2026-12-03T06:00:00.000Z',
      },
    ]);
  });

  it('asks for the window of the store zone and rejects an answer bucketed elsewhere (#153)', async () => {
    const merchantApi = new InMemoryMerchantApi({
      metrics: METRICS,
      timeZone: 'America/Cancun',
    });
    const { services } = testServices(true, 'granted', null, { merchantApi });
    await signInTestMerchant(merchantApi, services);
    await createStore(merchantApi, services);
    const service = new MetricsService(services, () => new Date('2026-12-03T05:30:00.000Z'));
    const stores = await service.listStores();
    if (!stores.ok) throw new Error('store list failed');
    const merchantStore = stores.stores[0];
    if (!merchantStore) throw new Error('no store');
    expect(merchantStore.timeZone).toBe('America/Cancun');

    const result = await service.load('today', merchantStore);
    expect(result.ok).toBe(true);
    // 2026-12-03T05:30Z is 00:30 on Dec 3 in Cancún, whose local day starts at 05:00Z.
    expect(merchantApi.metricsRequests.at(-1)).toEqual({
      storeId: merchantStore.id,
      from: '2026-12-03T05:00:00.000Z',
      to: '2026-12-04T05:00:00.000Z',
    });

    // An API answer bucketed in another zone would shift every bar: treat it as a contract bug.
    const real = merchantApi.getMetrics.bind(merchantApi);
    merchantApi.getMetrics = async (window) => {
      const answer = await real(window);
      return answer.ok ? { ...answer, value: { ...answer.value, timezone: 'America/Mexico_City' } } : answer;
    };
    expect(await service.load('today', merchantStore)).toEqual({
      ok: false,
      error: 'failed',
      failure: expect.objectContaining({ kind: 'bug', code: 'invalid-response' }),
    });
  });

  it('lists the stores from the API even when this device never created one', async () => {
    const merchantApi = new InMemoryMerchantApi({ metrics: METRICS });
    const { services } = testServices(true, 'granted', null, { merchantApi });
    await signInTestMerchant(merchantApi, services);
    await createStore(merchantApi, services, 'Abarrotes La Esquina', false);
    expect(services.merchantStoreRecord.load()).toBeNull();

    const service = new MetricsService(services);
    const stores = await service.listStores();
    expect(stores.ok && stores.stores.map((store) => store.name)).toEqual(['Abarrotes La Esquina']);
    if (!stores.ok) return;
    const merchantStore = stores.stores[0];
    if (!merchantStore) throw new Error('no store');
    expect((await service.load('week', merchantStore)).ok).toBe(true);
  });

  it('maps failures, and clears the session when the API rejects it', async () => {
    const merchantApi = new InMemoryMerchantApi({ metrics: METRICS });
    const { services } = testServices(true, 'granted', null, { merchantApi });
    await signInTestMerchant(merchantApi, services);
    await createStore(merchantApi, services);
    const service = new MetricsService(services);
    const stores = await service.listStores();
    if (!stores.ok) throw new Error('store list failed');
    const merchantStore = stores.stores[0];
    if (!merchantStore) throw new Error('no store');

    merchantApi.fail = 'network-unavailable';
    expect(await service.load('today', merchantStore)).toEqual({
      ok: false,
      error: 'failed',
      failure: expect.objectContaining({ kind: 'offline', code: 'network-unavailable' }),
    });
    expect(await service.listStores()).toEqual({
      ok: false,
      error: 'failed',
      failure: expect.objectContaining({ kind: 'offline' }),
    });
    merchantApi.fail = 'store-not-found';
    expect(await service.load('today', merchantStore)).toEqual({
      ok: false,
      error: 'failed',
      failure: expect.objectContaining({ kind: 'not-found', code: 'store-not-found' }),
    });

    merchantApi.fail = null;
    merchantApi.unauthorized = true;
    expect(await service.load('today', merchantStore)).toEqual({ ok: false, error: 'session' });
    expect(services.merchantSession.load()).toBeNull();
    // A forced sign-out (401) also drops the merchant-specific store state (#195).
    expect(services.merchantStoreRecord.load()).toBeNull();
    expect(services.merchantStoreRecord.loadSelectedId()).toBeNull();
  });
});

describe('MerchantMetricsView', () => {
  it('moves focus to the screen heading once the first load lands (#255)', async () => {
    const { view } = await mount();
    await settle(view);

    expect(document.activeElement).toBe(view.querySelector('h1'));
    expect(view.querySelector('h1')?.textContent).toBe(copy.heading);
  });

  it('never pulls focus off the period or store control on a re-render (#255)', async () => {
    const { view } = await mount({ storeNames: ['Abarrotes La Esquina', 'Papelería Centro'] });
    await settle(view);

    // A period change re-renders the whole screen; the pressed control keeps the keyboard.
    view.querySelector<HTMLButtonElement>('[data-period="month"]')?.focus();
    view.querySelector<HTMLButtonElement>('[data-period="month"]')?.click();
    await settle(view);
    expect(document.activeElement).toBe(view.querySelector('[data-period="month"]'));

    // A store change re-renders too: the checked radio keeps the keyboard.
    view.querySelectorAll<HTMLInputElement>('.merchant-metrics__store-input')[1]?.focus();
    view.querySelectorAll<HTMLInputElement>('.merchant-metrics__store-input')[1]?.click();
    await settle(view);
    expect(document.activeElement).toBe(view.querySelector('.merchant-metrics__store-input:checked'));
    expect(view.querySelector('.merchant-metrics__store')?.textContent).toBe('Papelería Centro');
  });

  it('renders the numbers, the peak hour and the check results', async () => {
    const { view } = await mount();
    await settle(view);

    expect(view.querySelector('.merchant-metrics__store')?.textContent).toBe('Abarrotes La Esquina');
    expect(view.querySelector('.merchant-metrics__amount')?.textContent).toBe('$106.00');
    expect(view.querySelector('.merchant-metrics__chart-caption')?.textContent).toContain(
      'Tu hora más fuerte es a las 23:00',
    );
    expect(view.querySelectorAll('.merchant-metrics__bar-slot')).toHaveLength(24);
    expect(view.querySelectorAll('.merchant-metrics__table tbody tr')).toHaveLength(2);
    expect(view.querySelector('.merchant-metrics__table-caption')?.textContent).toBe(
      copy.byHour.tableCaption,
    );
    const checkFacts = [...view.querySelectorAll('.merchant-metrics__checks .merchant-metrics__fact')].map(
      (fact) => fact.textContent,
    );
    expect(checkFacts).toEqual(['Revisiones1', 'Coincidieron1', 'No coincidieron0']);
    expect(view.querySelector('.merchant-metrics__rate-value')?.textContent).toBe('50%');
    // The finished load is announced politely, without a visible focus ring on the numbers.
    expect(view.querySelector('.at-visually-hidden[role="status"]')?.textContent).toBe(copy.updated);
  });

  it('links to the catalog of the store on screen (#334)', async () => {
    const { view, services } = await mount();
    await vi.waitFor(() => expect(view.querySelector('.merchant-metrics__products')).not.toBeNull());
    const link = view.querySelector<HTMLAnchorElement>('.merchant-metrics__products');
    const storeId = services.merchantStoreRecord.loadSelectedId();
    expect(link?.getAttribute('href')).toBe(`/panel/productos?tienda=${storeId}`);
    expect(link?.getAttribute('aria-label')).toBe(copy.products);
  });

  it('says whether simulated payments count as sales, from the store mode (#397)', async () => {
    // The in-memory merchant's store is a demo store: its simulated payments are its sales, and
    // the note must say so instead of silently dropping them.
    const { view } = await mount({
      metrics: { ...METRICS, simulatedSalesCentavos: 100, simulatedTransactions: 1 },
    });

    await vi.waitFor(() =>
      expect(view.querySelector('.merchant-metrics__simulated')?.textContent).toBe(
        copy.simulated.included(1),
      ),
    );
  });
  it('labels the seeded store with a visible demonstration-data banner (#108)', async () => {
    const { view } = await mount({ metrics: { ...METRICS, demoData: true } });
    await settle(view);

    const banner = view.querySelector('.merchant-metrics__demo-data');
    expect(banner).not.toBeNull();
    expect(banner?.querySelector('.merchant-metrics__demo-data-title')?.textContent).toBe(
      copy.demoData.label,
    );
    expect(banner?.querySelector('.merchant-metrics__demo-data-body')?.textContent).toBe(copy.demoData.body);
    // Heading and body are the visible source of truth, so the banner is not icon-only.
    const labelledBy = banner?.getAttribute('aria-labelledby') ?? '';
    expect(document.getElementById(labelledBy)?.textContent).toBe(copy.demoData.label);
    // The banner appears with the numbers, announced politely exactly once.
    expect(view.querySelector('.at-visually-hidden[role="status"]')?.textContent).toBe(
      `${copy.demoData.label}. ${copy.demoData.body}`,
    );
  });

  it('never shows the demonstration-data banner for a real store', async () => {
    const { view } = await mount();
    await settle(view);

    expect(view.querySelector('.merchant-metrics__demo-data')).toBeNull();
    expect(view.querySelector('.at-visually-hidden[role="status"]')?.textContent).toBe(copy.updated);
  });

  it('reaches the store data on a device that never created it', async () => {
    const { view, services } = await mount({ saveRecord: false });
    await settle(view);

    expect(services.merchantStoreRecord.load()).toBeNull();
    expect(view.querySelector('.merchant-metrics__store')?.textContent).toBe('Abarrotes La Esquina');
    expect(view.querySelector('.merchant-metrics__amount')?.textContent).toBe('$106.00');
    // A single store needs no picker.
    expect(view.querySelector('.merchant-metrics__stores')).toBeNull();
  });

  it('still reaches the store after the local record is cleared', async () => {
    const { view, services } = await mount();
    await settle(view);
    services.merchantStoreRecord.clear();

    const reloaded = mountView(services).view;
    await settle(reloaded);
    expect(reloaded.querySelector('.merchant-metrics__store')?.textContent).toBe('Abarrotes La Esquina');
    expect(reloaded.querySelector('.merchant-metrics__amount')?.textContent).toBe('$106.00');
  });

  it('shows a keyboard-friendly picker for two stores and switches between them', async () => {
    const { view, merchantApi, services } = await mount({
      storeNames: ['Abarrotes La Esquina', 'Papelería Centro'],
    });
    await settle(view);

    const fieldset = view.querySelector('.merchant-metrics__stores');
    expect(fieldset).not.toBeNull();
    expect(fieldset?.querySelector('legend')?.textContent).toBe(copy.storePicker.label);
    const inputs = [...view.querySelectorAll<HTMLInputElement>('.merchant-metrics__store-input')];
    expect(inputs).toHaveLength(2);
    // The oldest store opens first: the list comes oldest first from the API.
    expect(inputs[0]?.checked).toBe(true);
    expect(merchantApi.metricsRequests.at(-1)?.storeId).toBe('store-1');
    expect(inputs[0]?.closest('label')?.textContent).toContain('Abarrotes La Esquina');

    inputs[1]?.click();

    await vi.waitFor(() => {
      expect(view.querySelector('.merchant-metrics__store')?.textContent).toBe('Papelería Centro');
      expect(merchantApi.metricsRequests.at(-1)?.storeId).toBe('store-2');
    });
    expect(services.merchantStoreRecord.loadSelectedId()).toBe('store-2');
    expect(view.querySelectorAll<HTMLInputElement>('.merchant-metrics__store-input')[1]?.checked).toBe(true);
  });

  it('keeps the picker choice after a reload', async () => {
    const { view, services } = await mount({ storeNames: ['Abarrotes La Esquina', 'Papelería Centro'] });
    await settle(view);
    view.querySelectorAll<HTMLInputElement>('.merchant-metrics__store-input')[1]?.click();
    await vi.waitFor(() => expect(services.merchantStoreRecord.loadSelectedId()).toBe('store-2'));

    const reloaded = mountView(services).view;
    await settle(reloaded);

    const inputs = [...reloaded.querySelectorAll<HTMLInputElement>('.merchant-metrics__store-input')];
    expect(inputs[1]?.checked).toBe(true);
    expect(reloaded.querySelector('.merchant-metrics__store')?.textContent).toBe('Papelería Centro');
  });

  it('opens the store named in ?tienda= and ignores an id the API list does not have', async () => {
    const { view } = await mount({
      storeNames: ['Abarrotes La Esquina', 'Papelería Centro'],
      query: 'tienda=store-2',
    });
    await settle(view);
    expect(view.querySelector('.merchant-metrics__store')?.textContent).toBe('Papelería Centro');

    const ignored = await mount({
      storeNames: ['Abarrotes La Esquina'],
      query: 'tienda=store-de-otra-cuenta',
    });
    await settle(ignored.view);
    expect(ignored.merchantApi.metricsRequests.at(-1)?.storeId).toBe('store-1');
    expect(ignored.view.querySelector('.merchant-metrics__store')?.textContent).toBe('Abarrotes La Esquina');
  });

  it('shows the empty state, not an error, when the period had no sales', async () => {
    const { view } = await mount({
      metrics: { salesCentavos: 0, transactions: 0, averageTicketCentavos: 0 },
    });
    await settle(view);
    expect(view.querySelector('.merchant-metrics__empty')?.textContent).toContain(copy.empty.heading);
    expect(view.textContent).not.toContain(copy.errors.unavailable.title);
  });

  it('shows the offline error and retries with the same period', async () => {
    let failures = 1;
    const merchantApi = new InMemoryMerchantApi({ metrics: METRICS });
    const { services } = testServices(true, 'granted', null, { merchantApi });
    await signInTestMerchant(merchantApi, services);
    await createStore(merchantApi, services);
    // Fail only the first metrics read; the retry must succeed.
    const original = merchantApi.getMetrics.bind(merchantApi);
    merchantApi.getMetrics = (window) => {
      if (failures-- > 0) return Promise.resolve(failure('network-unavailable', 0));
      return original(window);
    };
    const { view } = mountView(services);
    await settle(view);
    expect(view.querySelector('.merchant-metrics__error')?.textContent).toContain(copy.errors.offline.title);

    view.querySelector<HTMLButtonElement>('at-error-state button')?.click();
    await vi.waitFor(() => {
      expect(view.querySelector('.merchant-metrics__amount')?.textContent).toBe('$106.00');
    });
  });

  it('switches periods, asks the API for the new window and keeps the pressed control', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-03T05:30:00.000Z'));
    try {
      const { view, merchantApi } = await mount();
      await settle(view);

      view.querySelector<HTMLButtonElement>('[data-period="month"]')?.click();
      await settle(view);

      expect(view.querySelector('[data-period="month"]')?.getAttribute('aria-pressed')).toBe('true');
      expect(view.querySelector('.merchant-metrics__amount')?.textContent).toBe('$106.00');
      const last = merchantApi.metricsRequests.at(-1);
      expect(last?.from).toBe('2026-11-03T06:00:00.000Z');
      expect(last?.to).toBe('2026-12-03T06:00:00.000Z');
    } finally {
      vi.useRealTimers();
    }
  });

  it('sends the merchant to create a store when the account has none', async () => {
    const { view } = await mount({ storeNames: [] });
    await vi.waitFor(() =>
      expect(view.querySelector('.merchant-metrics__empty')?.textContent).toContain(copy.noStore.heading),
    );
    const link = view.querySelector<HTMLAnchorElement>('.merchant-metrics__actions a');
    expect(link?.getAttribute('href')).toBe(PATHS.merchantOnboarding);
  });

  it('sends an expired session back to sign-in', async () => {
    const { view, navigate } = await mount({ signedIn: false });
    expect(view.querySelector('.merchant-metrics__amount')).toBeNull();
    expect(navigate).toHaveBeenCalledWith(`${PATHS.merchantAuth}?motivo=sesion`, { replace: true });
  });
});
