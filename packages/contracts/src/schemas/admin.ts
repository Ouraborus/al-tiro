import * as z from 'zod/mini';
import { MetricsChecksDto } from './metrics.js';
import { Centavos, Id, Instant } from './primitives.js';
import { PaymentModeDto } from './store.js';

/**
 * The admin's read-only picture of the platform (ADR-0020). The role exists so an operator can
 * see every tenant without impersonating one: nothing here mutates a store, an account or a
 * payment. A store's owner contact is masked unless it is a seeded demonstration account, and the
 * platform totals split real money from demonstration money (#300). No shopper data appears.
 */
export const AdminStoreDto = z.object({
  id: Id,
  name: z.string(),
  branch: z.nullable(z.string()),
  entryCode: z.string(),
  paymentMode: PaymentModeDto,
  /** True only for the fictional store whose sales were loaded by the demonstration seed (#108). */
  demoData: z.boolean(),
  /**
   * The seller that owns the store; `null` for the seeded demonstration fixtures. The contact is
   * **masked** for every account that is not one of the seeded demonstration accounts (#300):
   * the name keeps the first name and the surname initial, the email keeps its first character
   * and its domain. The published admin credentials therefore never reveal a real seller's data.
   */
  owner: z.nullable(
    z.object({
      id: Id,
      name: z.string(),
      email: z.string(),
    }),
  ),
  /** The store's numbers over the overview window, in the store's own time zone. */
  salesCentavos: Centavos,
  transactions: z.int().check(z.nonnegative()),
  checks: MetricsChecksDto,
  createdAt: Instant,
});
export type AdminStoreDto = z.infer<typeof AdminStoreDto>;

/** One count per role, so the panel can say who uses the platform without listing people. */
export const AdminAccountCountsDto = z.object({
  sellers: z.int().check(z.nonnegative()),
  buyers: z.int().check(z.nonnegative()),
  reviewers: z.int().check(z.nonnegative()),
  admins: z.int().check(z.nonnegative()),
});
export type AdminAccountCountsDto = z.infer<typeof AdminAccountCountsDto>;

/**
 * Money and activity over the window, for one kind of store (#300). Demonstration data and real
 * CoDi money are never added together: mixing them would be an unverifiable metric (AGENTS.md §8).
 */
export const AdminTotalsBreakdownDto = z.object({
  salesCentavos: Centavos,
  transactions: z.int().check(z.nonnegative()),
  checks: MetricsChecksDto,
});
export type AdminTotalsBreakdownDto = z.infer<typeof AdminTotalsBreakdownDto>;

export const AdminTotalsDto = z.object({
  stores: z.int().check(z.nonnegative()),
  accounts: AdminAccountCountsDto,
  /** Real money only: stores with a live payment account and no seeded demonstration data. */
  real: AdminTotalsBreakdownDto,
  /** The seeded demonstration week and stores in simulated (`demo`) payment mode. */
  demonstration: AdminTotalsBreakdownDto,
});
export type AdminTotalsDto = z.infer<typeof AdminTotalsDto>;

/**
 * `GET /v1/admin/overview`: every store and the platform totals over one window. The window is
 * half-open `[from, to)` and defaults to the last 30 days; the response echoes it so the screen
 * can label the numbers instead of implying "all time".
 */
export const AdminOverviewQuery = z.object({
  from: z.optional(Instant),
  to: z.optional(Instant),
});
export type AdminOverviewQuery = z.infer<typeof AdminOverviewQuery>;

export const AdminOverviewDto = z.object({
  generatedAt: Instant,
  from: Instant,
  to: Instant,
  totals: AdminTotalsDto,
  /** Every store, oldest first; a store with no sales answers zeros. */
  stores: z.array(AdminStoreDto),
});
export type AdminOverviewDto = z.infer<typeof AdminOverviewDto>;
