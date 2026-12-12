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
  /** The store's real numbers over the overview window, in the store's own time zone. */
  salesCentavos: Centavos,
  transactions: z.int().check(z.nonnegative()),
  /** Simulated payments of the same window, kept apart from every real number (#397). */
  simulatedSalesCentavos: Centavos,
  simulatedTransactions: z.int().check(z.nonnegative()),
  checks: MetricsChecksDto,
  createdAt: Instant,
  /**
   * When the store left Al Tiro (#385), by its owner or by the platform admin; `null` while it is
   * active. An archived store is out of the directory and its entry code opens nothing.
   */
  archivedAt: z.nullable(Instant),
});
export type AdminStoreDto = z.infer<typeof AdminStoreDto>;

/**
 * The admin archives a store for support (#385): a test store, an abandoned one, a duplicate.
 * The reason is required and kept with the store; it is the only write the admin role has.
 */
export const AdminArchiveStoreRequest = z.object({
  reason: z.string().check(z.minLength(3), z.maxLength(200)),
});
export type AdminArchiveStoreRequest = z.infer<typeof AdminArchiveStoreRequest>;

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
  /** Real money only: paid purchases that charged money, never a simulated one (#397). */
  real: AdminTotalsBreakdownDto,
  /** The seeded demonstration week and stores in simulated (`demo`) payment mode. */
  demonstration: AdminTotalsBreakdownDto,
  /**
   * Every simulated purchase of the window, from any store (#397). It is exposed as its own
   * bucket so no number above mixes real and simulated money.
   */
  simulated: AdminTotalsBreakdownDto,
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

/**
 * One store of the account directory (#344): the seller's own store, with the facts support needs
 * to answer "my reviewer can't verify". No payment credentials are selected: an entry code is
 * printed in the store's QR, and the payment mode is the same label the store already publishes.
 */
export const AdminAccountStoreDto = z.object({
  id: Id,
  name: z.string(),
  /** The code printed in the store's entry QR (how the shopper opens the visit). */
  entryCode: z.string(),
  /** The store's payment account cannot charge (a revoked key or a paused account). */
  suspended: z.boolean(),
  paymentMode: PaymentModeDto,
});
export type AdminAccountStoreDto = z.infer<typeof AdminAccountStoreDto>;

/**
 * A seller account in the account directory (#344): its own contact, when it was created and every
 * store it owns. The seller is the person support calls when a store cannot sell.
 */
export const AdminSellerAccountDto = z.object({
  id: Id,
  name: z.string(),
  email: z.string(),
  createdAt: Instant,
  /** The stores this seller owns, sorted by name; a seller with none answers `[]`. */
  stores: z.array(AdminAccountStoreDto),
});
export type AdminSellerAccountDto = z.infer<typeof AdminSellerAccountDto>;

/** A store a reviewer may verify in (#336), as the admin directory lists it. */
export const AdminReviewerStoreDto = z.object({ id: Id, name: z.string() });
export type AdminReviewerStoreDto = z.infer<typeof AdminReviewerStoreDto>;

/**
 * A reviewer account in the account directory (#344): the seller that employs it
 * (`employerId`, from #336) and the stores it may verify in. `disabled` is how the account was
 * removed by its seller: it cannot sign in, but support must still see why the person says
 * "my reviewer can't verify". `employerId` is `null` only for a legacy reviewer stored before
 * employers existed.
 */
export const AdminReviewerAccountDto = z.object({
  id: Id,
  name: z.string(),
  email: z.string(),
  employerId: z.nullable(Id),
  disabled: z.boolean(),
  /** The stores assigned to this reviewer, sorted by name; `[]` when it may verify nowhere. */
  stores: z.array(AdminReviewerStoreDto),
});
export type AdminReviewerAccountDto = z.infer<typeof AdminReviewerAccountDto>;

/**
 * `GET /v1/admin/accounts` (#344): the read-only account directory behind `/admin`, so the Al
 * Tiro team can support a seller without querying the database. It carries account identity and
 * assignment only: never a password, a session token or a payment-provider secret. Buyers are
 * only counted, never listed: their visits are shopper data (#344).
 */
export const AdminAccountsDto = z.object({
  /** Every seller, sorted by name, with the stores it owns. */
  sellers: z.array(AdminSellerAccountDto),
  /** Every reviewer, enabled or disabled, sorted by name, with its employer and assigned stores. */
  reviewers: z.array(AdminReviewerAccountDto),
  buyers: z.object({ count: z.int().check(z.nonnegative()) }),
});
export type AdminAccountsDto = z.infer<typeof AdminAccountsDto>;
