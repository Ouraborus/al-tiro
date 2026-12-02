import type { HourlySalesDto } from '@al-tiro/contracts';
import { describe, expect, it, vi } from 'vitest';
import type { AppServices } from '../../app/composition-root';
import type { ViewContext } from '../../app/feature';
import { PATHS } from '../../app/paths';
import { signInTestMerchant, testServices } from '../../app/test-support';
import { esMX } from '../../i18n/es-MX';
import { failure } from '../../services/api/shopper-api';
import { InMemoryMerchantApi, type InMemoryMetricsScript } from '../../services/api/in-memory-merchant-api';
import { formatHour, localMidnight, metricsError, metricsWindow, peakHour } from './merchant-metrics-state';
import { MetricsService } from './merchant-metrics.service';
import { MerchantMetricsView } from './merchant-metrics-view';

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

const createStore = async (merchantApi: InMemoryMerchantApi, services: AppServices) => {
  const token = services.merchantSession.token();
  if (!token) throw new Error('The test merchant is not signed in');
  const created = await merchantApi.createStore(token, { name: 'Abarrotes La Esquina' });
  if (!created.ok) throw new Error(`Could not create the test store: ${created.error}`);
  services.merchantStoreRecord.save(created.value);
  return created.value;
};

const mount = async (
  options: {
    readonly metrics?: InMemoryMetricsScript;
    readonly signedIn?: boolean;
    readonly withStore?: boolean;
    readonly beforeMount?: (merchantApi: InMemoryMerchantApi) => void;
  } = {},
) => {
  const merchantApi = new InMemoryMerchantApi({ metrics: options.metrics ?? METRICS });
  const { services } = testServices(true, 'granted', null, { merchantApi });
  if (options.signedIn !== false) {
    await signInTestMerchant(merchantApi, services);
    if (options.withStore !== false) await createStore(merchantApi, services);
  }
  options.beforeMount?.(merchantApi);

  const view = document.createElement('at-merchant-metrics') as MerchantMetricsView;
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
    expect(localMidnight(late).toISOString()).toBe('2026-12-02T06:00:00.000Z');

    const today = metricsWindow(late, 'today');
    expect(today.from.toISOString()).toBe('2026-12-02T06:00:00.000Z');
    expect(today.to.toISOString()).toBe('2026-12-03T06:00:00.000Z');

    const week = metricsWindow(late, 'week');
    expect(week.from.toISOString()).toBe('2026-11-26T06:00:00.000Z');
    expect(week.to.toISOString()).toBe('2026-12-03T06:00:00.000Z');

    // Right at local midnight the day rolls over, never at 00:00 UTC.
    const midnight = new Date('2026-12-03T06:00:00.000Z');
    expect(metricsWindow(midnight, 'today').from.toISOString()).toBe('2026-12-03T06:00:00.000Z');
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

  it('maps API failures to the messages the screen can show', () => {
    expect(metricsError('network-unavailable')).toBe('offline');
    expect(metricsError('store-not-found')).toBe('storeNotFound');
    expect(metricsError('internal-error')).toBe('unavailable');
  });
});

describe('MetricsService', () => {
  it('asks for the store window in local days and returns the DTO', async () => {
    const merchantApi = new InMemoryMerchantApi({ metrics: METRICS });
    const { services } = testServices(true, 'granted', null, { merchantApi });
    await signInTestMerchant(merchantApi, services);
    const store = await createStore(merchantApi, services);
    const service = new MetricsService(services, () => new Date('2026-12-03T05:30:00.000Z'));

    const result = await service.load('week');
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

  it('asks for another store when none was registered on this device', async () => {
    const merchantApi = new InMemoryMerchantApi({ metrics: METRICS });
    const { services } = testServices(true, 'granted', null, { merchantApi });
    await signInTestMerchant(merchantApi, services);
    expect(await new MetricsService(services).load('week')).toEqual({ ok: false, error: 'noStore' });
  });

  it('maps failures, and clears the session when the API rejects the token', async () => {
    const merchantApi = new InMemoryMerchantApi({ metrics: METRICS });
    const { services } = testServices(true, 'granted', null, { merchantApi });
    await signInTestMerchant(merchantApi, services);
    await createStore(merchantApi, services);
    const service = new MetricsService(services);

    merchantApi.fail = 'network-unavailable';
    expect(await service.load('today')).toEqual({ ok: false, error: 'offline' });
    merchantApi.fail = 'store-not-found';
    expect(await service.load('today')).toEqual({ ok: false, error: 'storeNotFound' });

    merchantApi.fail = null;
    merchantApi.unauthorized = true;
    expect(await service.load('today')).toEqual({ ok: false, error: 'session' });
    expect(services.merchantSession.token()).toBeNull();
  });
});

describe('MerchantMetricsView', () => {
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

  it('shows the empty state, not an error, when the period had no sales', async () => {
    const { view } = await mount({
      metrics: { salesCentavos: 0, transactions: 0, averageTicketCentavos: 0 },
    });
    await settle(view);
    expect(view.querySelector('.merchant-metrics__empty')?.textContent).toContain(copy.empty.heading);
    expect(view.textContent).not.toContain(copy.errors.heading);
  });

  it('shows the offline error and retries with the same period', async () => {
    let failures = 1;
    const merchantApi = new InMemoryMerchantApi({ metrics: METRICS });
    const { services } = testServices(true, 'granted', null, { merchantApi });
    await signInTestMerchant(merchantApi, services);
    await createStore(merchantApi, services);
    const view = document.createElement('at-merchant-metrics') as MerchantMetricsView;
    const context: ViewContext = {
      params: {},
      query: new URLSearchParams(),
      strings: esMX,
      services,
      navigate: vi.fn(() => Promise.resolve()),
    };
    // Fail only the first read; the retry must succeed.
    const original = merchantApi.getMetrics.bind(merchantApi);
    merchantApi.getMetrics = (token, window) => {
      if (failures-- > 0) return Promise.resolve(failure('network-unavailable', 0));
      return original(token, window);
    };
    view.context = context;
    document.body.replaceChildren(view);
    await settle(view);
    expect(view.querySelector('.merchant-metrics__error')?.textContent).toContain(copy.errors.offline);

    view.querySelector<HTMLButtonElement>('.merchant-metrics__actions .at-button')?.click();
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

  it('sends the merchant to create a store when the device has no store record', async () => {
    const { view } = await mount({ withStore: false });
    expect(view.querySelector('.merchant-metrics__empty')?.textContent).toContain(copy.noStore.heading);
    const link = view.querySelector<HTMLAnchorElement>('.merchant-metrics__actions a');
    expect(link?.getAttribute('href')).toBe(PATHS.merchantOnboarding);
  });

  it('sends an expired session back to sign-in', async () => {
    const { view, navigate } = await mount({ signedIn: false });
    expect(view.querySelector('.merchant-metrics__amount')).toBeNull();
    expect(navigate).toHaveBeenCalledWith(`${PATHS.merchantAuth}?motivo=sesion`, { replace: true });
  });
});
