import type { StoreMetricsDto, StoreProfileDto } from '@al-tiro/contracts';
import type { AppServices } from '../../app/composition-root';
import { isSessionInvalid } from '../../services/merchant-session';
import { metricsError, metricsWindow, type MetricsError, type MetricsPeriod } from './merchant-metrics-state';

export type MetricsResult =
  | {
      readonly ok: true;
      readonly period: MetricsPeriod;
      readonly metrics: StoreMetricsDto;
      readonly from: Date;
      readonly to: Date;
    }
  | { readonly ok: false; readonly error: 'session' | 'noStore' | MetricsError };

/**
 * Reads the merchant's dashboard from the API. The window is always the merchant's local
 * calendar days in America/Mexico_City, sent as UTC instants; the API buckets the hours in the
 * same zone, so a sale at 23:30 local belongs to that day and hour on both sides.
 */
export class MetricsService {
  constructor(
    private readonly services: AppServices,
    private readonly now: () => Date = () => new Date(),
  ) {}

  session(): boolean {
    return this.services.merchantSession.load() !== null;
  }

  /** The store this device registered at `/alta`; there is no list-my-stores endpoint yet. */
  store(): StoreProfileDto | null {
    return this.services.merchantStoreRecord.load();
  }

  async load(period: MetricsPeriod): Promise<MetricsResult> {
    const token = this.services.merchantSession.token();
    if (!token) return { ok: false, error: 'session' };
    const store = this.store();
    if (!store) return { ok: false, error: 'noStore' };

    const window = metricsWindow(this.now(), period);
    const result = await this.services.merchantApi.getMetrics(token, {
      storeId: store.id,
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
