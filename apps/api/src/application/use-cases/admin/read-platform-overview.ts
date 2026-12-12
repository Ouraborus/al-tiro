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

/** One store's money and activity over the window. */
export interface PlatformTotals {
  readonly salesCentavos: number;
  readonly transactions: number;
  readonly checks: { readonly total: number; readonly matched: number; readonly mismatch: number };
}

/** The owner contact as the admin sees it: masked unless it is a seeded demonstration account. */
export interface PlatformOwnerOverview {
  readonly id: MerchantId;
  readonly name: string;
  readonly email: string;
}

export interface PlatformStoreOverview {
  readonly store: Store;
  readonly owner: PlatformOwnerOverview | null;
  /** Real or demonstration numbers only (never simulated, #397). */
  readonly salesCentavos: number;
  readonly transactions: number;
  /** Simulated payments of the same window, kept apart from the numbers above (#397). */
  readonly simulatedSalesCentavos: number;
  readonly simulatedTransactions: number;
  readonly checks: { readonly total: number; readonly matched: number; readonly mismatch: number };
}

export interface PlatformOverview {
  readonly generatedAt: Date;
  readonly from: Date;
  readonly to: Date;
  readonly stores: readonly PlatformStoreOverview[];
  readonly accounts: Readonly<Record<AccountRole, number>>;
  /**
   * Real money and demonstration money, never added together (#300), plus simulated payments as
   * their own bucket (#397). A number in `real` never includes a simulated receipt.
   */
  readonly totals: {
    readonly real: PlatformTotals;
    readonly demonstration: PlatformTotals;
    readonly simulated: PlatformTotals;
  };
}

/**
 * Hides the local part of an email except its first character, keeping the domain visible so the
 * admin still knows which provider it is: `real@example.com` → `r•••@example.com` (#300).
 */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at <= 0) return '•••';
  return `${email[0] ?? ''}•••@${email.slice(at + 1)}`;
}

/**
 * The first name plus the surname initial, so a real seller is recognisable to the operator but
 * not published: `Katia Ramírez` → `Katia R.` (#300). A single-word name stays as it is.
 */
export function maskName(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0] ?? '';
  if (parts.length < 2) return first;
  const initial = parts[1]?.[0]?.toUpperCase() ?? '';
  return initial === '' ? first : `${first} ${initial}.`;
}

export type ReadPlatformOverviewError = 'validation-failed';

export interface ReadPlatformOverviewDependencies {
  readonly stores: StoreRepository;
  readonly merchants: MerchantRepository;
  readonly metrics: MetricsRepository;
  readonly clock: Clock;
  /**
   * The seeded demonstration accounts (ADR-0021). Their contact is the only one shown unmasked:
   * they are fictional, and the operator already publishes them. Injected so the application
   * layer never imports the boot seed.
   */
  readonly demoAccountIds: readonly MerchantId[];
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
    const demoAccounts = new Set(this.deps.demoAccountIds);

    const real = emptyTotals();
    const demonstration = emptyTotals();
    // Every simulated purchase of the window, from any store: its own honest bucket (#397).
    const simulated = emptyTotals();
    const rows: PlatformStoreOverview[] = [];
    for (const store of stores) {
      // A store that only simulates payments (demo mode) is demonstration data as a whole: its
      // own numbers stay as they were. A live store's simulated receipts are split out (#397).
      const demoStore = store.hasDemoData || store.paymentMode === 'demo';
      const sample = await this.deps.metrics.read(store.id, window, invoicingTimeZone(store.invoicing), {
        includeSimulated: demoStore,
      });
      const owner = store.merchantId === null ? null : (byId.get(store.merchantId) ?? null);
      rows.push({
        store,
        owner: owner === null ? null : ownerOverview(owner, demoAccounts.has(owner.id)),
        salesCentavos: sample.salesCentavos,
        transactions: sample.transactions,
        simulatedSalesCentavos: sample.simulatedSalesCentavos,
        simulatedTransactions: sample.simulatedTransactions,
        checks: sample.checks,
      });
      // A store is demonstration when it carries the seeded week or still charges simulated
      // money (#300): mixing those with real CoDi sales would be an unverifiable number.
      addTo(demoStore ? demonstration : real, sample);
      // A demo store's simulated receipts already belong to its demonstration totals (#397);
      // only a live store's simulated payments need the honest bucket of their own, and they are
      // never part of `real`. Checks stay at zero here, they are not simulated-sale evidence.
      if (!demoStore) {
        addTo(simulated, {
          salesCentavos: sample.simulatedSalesCentavos,
          transactions: sample.simulatedTransactions,
          checks: { total: 0, matched: 0, mismatch: 0 },
        });
      }
    }

    const accounts: Record<AccountRole, number> = { buyer: 0, seller: 0, reviewer: 0, admin: 0 };
    for (const merchant of merchants) accounts[merchant.role] += 1;

    return {
      ok: true,
      value: {
        generatedAt: this.deps.clock.now(),
        from: window.from,
        to: window.to,
        stores: rows,
        accounts,
        totals: { real, demonstration, simulated },
      },
    };
  }
}

/** The contact as the admin may see it: unmasked only for a seeded demonstration account. */
function ownerOverview(merchant: Merchant, demonstration: boolean): PlatformOwnerOverview {
  if (demonstration) return { id: merchant.id, name: merchant.name, email: merchant.email };
  return { id: merchant.id, name: maskName(merchant.name), email: maskEmail(merchant.email) };
}

function emptyTotals(): {
  salesCentavos: number;
  transactions: number;
  checks: { total: number; matched: number; mismatch: number };
} {
  return { salesCentavos: 0, transactions: 0, checks: { total: 0, matched: 0, mismatch: 0 } };
}

function addTo(
  totals: {
    salesCentavos: number;
    transactions: number;
    checks: { total: number; matched: number; mismatch: number };
  },
  sample: {
    readonly salesCentavos: number;
    readonly transactions: number;
    readonly checks: { readonly total: number; readonly matched: number; readonly mismatch: number };
  },
): void {
  totals.salesCentavos += sample.salesCentavos;
  totals.transactions += sample.transactions;
  totals.checks = {
    total: totals.checks.total + sample.checks.total,
    matched: totals.checks.matched + sample.checks.matched,
    mismatch: totals.checks.mismatch + sample.checks.mismatch,
  };
}
