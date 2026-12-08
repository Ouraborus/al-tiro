import {
  invoicingTimeZone,
  type AccountRole,
  type Merchant,
  type MerchantId,
  type Result,
  type Store,
} from '@al-tiro/domain';
import type { Clock } from '../../ports/clock.js';
import type { MerchantRepository } from '../../ports/repositories/merchant-repository.js';
import type { MetricsRepository } from '../../ports/repositories/metrics-repository.js';
import type { StoreRepository } from '../../ports/repositories/store-repository.js';

/** The read-only window the admin asks for. Half-open `[from, to)`, like every metrics read. */
export interface ReadPlatformOverviewInput {
  readonly from: Date;
  readonly to: Date;
}

export interface PlatformStoreOverview {
  readonly store: Store;
  readonly owner: Merchant | null;
  readonly salesCentavos: number;
  readonly transactions: number;
  readonly checks: { readonly total: number; readonly matched: number; readonly mismatch: number };
}

export interface PlatformOverview {
  readonly generatedAt: Date;
  readonly from: Date;
  readonly to: Date;
  readonly stores: readonly PlatformStoreOverview[];
  readonly accounts: Readonly<Record<AccountRole, number>>;
  readonly salesCentavos: number;
  readonly transactions: number;
  readonly checks: { readonly total: number; readonly matched: number; readonly mismatch: number };
}

export type ReadPlatformOverviewError = 'validation-failed';

export interface ReadPlatformOverviewDependencies {
  readonly stores: StoreRepository;
  readonly merchants: MerchantRepository;
  readonly metrics: MetricsRepository;
  readonly clock: Clock;
}

/** A window the overview accepts: at least one second, at most 366 days. */
export function platformWindow(from: Date, to: Date): { from: Date; to: Date } | null {
  const start = from.getTime();
  const end = to.getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  if (end <= start) return null;
  if (end - start > 366 * 24 * 60 * 60 * 1000) return null;
  return { from, to };
}

/**
 * The admin's read-only picture of the platform (ADR-0020): every store with its numbers, the
 * account count per role, and the totals over one window.
 *
 * It reuses the same metrics read a seller sees, one store at a time, so the admin cannot drift
 * from the tenant dashboard. Nothing here mutates a store, an account or a payment: the role is
 * an observer, not an operator.
 */
export class ReadPlatformOverview {
  constructor(private readonly deps: ReadPlatformOverviewDependencies) {}

  async execute(
    input: ReadPlatformOverviewInput,
  ): Promise<Result<PlatformOverview, ReadPlatformOverviewError>> {
    const window = platformWindow(input.from, input.to);
    if (!window) return { ok: false, error: 'validation-failed' };

    const stores = await this.deps.stores.list();
    const merchants = await this.deps.merchants.list();
    const byId = new Map<MerchantId, Merchant>(merchants.map((merchant) => [merchant.id, merchant]));

    const rows: PlatformStoreOverview[] = [];
    for (const store of stores) {
      const sample = await this.deps.metrics.read(store.id, window, invoicingTimeZone(store.invoicing));
      rows.push({
        store,
        owner: store.merchantId === null ? null : (byId.get(store.merchantId) ?? null),
        salesCentavos: sample.salesCentavos,
        transactions: sample.transactions,
        checks: sample.checks,
      });
    }

    const accounts: Record<AccountRole, number> = { buyer: 0, seller: 0, reviewer: 0, admin: 0 };
    for (const merchant of merchants) accounts[merchant.role] += 1;

    const checks = rows.reduce(
      (sum, row) => ({
        total: sum.total + row.checks.total,
        matched: sum.matched + row.checks.matched,
        mismatch: sum.mismatch + row.checks.mismatch,
      }),
      { total: 0, matched: 0, mismatch: 0 },
    );

    return {
      ok: true,
      value: {
        generatedAt: this.deps.clock.now(),
        from: window.from,
        to: window.to,
        stores: rows,
        accounts,
        salesCentavos: rows.reduce((sum, row) => sum + row.salesCentavos, 0),
        transactions: rows.reduce((sum, row) => sum + row.transactions, 0),
        checks,
      },
    };
  }
}
