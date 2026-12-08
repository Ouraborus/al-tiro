import * as z from 'zod/mini';
import { MetricsChecksDto } from './metrics.js';
import { Centavos, Id, Instant } from './primitives.js';
import { PaymentModeDto } from './store.js';

/**
 * The admin's read-only picture of the platform (ADR-0020). The role exists so an operator can
 * see every tenant without impersonating one: nothing here mutates a store, an account or a
 * payment. Account emails are the same data a seller sees about itself; no shopper data appears.
 */
export const AdminStoreDto = z.object({
  id: Id,
  name: z.string(),
  branch: z.nullable(z.string()),
  entryCode: z.string(),
  paymentMode: PaymentModeDto,
  /** True only for the fictional store whose sales were loaded by the demonstration seed (#108). */
  demoData: z.boolean(),
  /** The seller that owns the store; `null` for the seeded demonstration fixtures. */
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

export const AdminTotalsDto = z.object({
  stores: z.int().check(z.nonnegative()),
  accounts: AdminAccountCountsDto,
  salesCentavos: Centavos,
  transactions: z.int().check(z.nonnegative()),
  checks: MetricsChecksDto,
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
