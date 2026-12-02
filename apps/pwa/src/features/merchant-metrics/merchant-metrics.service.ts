import type { MerchantStoreDto, StoreMetricsDto } from '@al-tiro/contracts';
import type { AppServices } from '../../app/composition-root';
import { isSessionInvalid } from '../../services/merchant-session';
import {
  metricsError,
  metricsWindow,
  type MetricsError,
  type MetricsPeriod,
  type StoresError,
} from './merchant-metrics-state';

export type ListStoresResult =
  | { readonly ok: true; readonly stores: readonly MerchantStoreDto[] }
  | { readonly ok: false; readonly error: 'session' | StoresError };

export type MetricsResult =
  | {
      readonly ok: true;
      readonly period: MetricsPeriod;
      readonly metrics: StoreMetricsDto;
      readonly from: Date;
      readonly to: Date;
    }
  | { readonly ok: false; readonly error: 'session' | MetricsError };

/**
 * Reads the merchant's stores and their dashboard from the API.
 *
 * The store list replaces the device record as the source of truth: a merchant who signs in on a
 * new phone reaches `/panel` for every store their account owns. The selected store is remembered
 * per device as a view preference only (see `MerchantStoreRecord`), and it is always validated
 * against the API list before a metrics request uses its id.
 *
 * The dashboard window is always the merchant's local calendar days in America/Mexico_City, sent
 * as UTC instants; the API buckets the hours in the same zone.
 */
export class MetricsService {
  constructor(
    private readonly services: AppServices,
    private readonly now: () => Date = () => new Date(),
  ) {}

  session(): boolean {
    return this.services.merchantSession.load() !== null;
  }

  /** Every store the session owns, oldest first. */
  async listStores(): Promise<ListStoresResult> {
    const token = this.services.merchantSession.token();
    if (!token) return { ok: false, error: 'session' };

    const result = await this.services.merchantApi.listStores(token);
    if (!result.ok) {
      if (isSessionInvalid(result.error)) {
        this.services.merchantSession.clear();
        return { ok: false, error: 'session' };
      }
      return {
        ok: false,
        error: result.error === 'network-unavailable' ? 'offline' : 'unavailable',
      };
    }
    return { ok: true, stores: result.value.stores };
  }

  /** The store id `/panel` used last on this device, as a preference, never as store data. */
  selectedStoreId(): string | null {
    return this.services.merchantStoreRecord.loadSelectedId();
  }

  rememberStore(storeId: string): void {
    this.services.merchantStoreRecord.saveSelectedId(storeId);
  }

  /** The metrics of one store over a local-day window. The id must come from `listStores`. */
  async load(period: MetricsPeriod, storeId: string): Promise<MetricsResult> {
    const token = this.services.merchantSession.token();
    if (!token) return { ok: false, error: 'session' };

    const window = metricsWindow(this.now(), period);
    const result = await this.services.merchantApi.getMetrics(token, {
      storeId,
      from: window.from.toISOString(),
      to: window.to.toISOString(),
    });
    if (!result.ok) {
      if (isSessionInvalid(result.error)) {
        this.services.merchantSession.clear();
        return { ok: false, error: 'session' };
      }
      return { ok: false, error: metricsError(result.error) };
    }
    return {
      ok: true,
      period,
      metrics: result.value,
      from: window.from,
      to: window.to,
    };
  }
}
