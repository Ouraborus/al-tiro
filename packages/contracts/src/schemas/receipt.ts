import * as z from 'zod/mini';
import { CartLineDto } from './cart.js';
import { DiscountDto } from './pricing.js';
import { Centavos, Id, Instant } from './primitives.js';

export const ReceiptDto = z.object({
  id: Id,
  storeId: Id,
  lines: z.array(CartLineDto),
  /** The amount paid: `subtotalCentavos − Σ discounts` (#329, #330). */
  totalCentavos: Centavos,
  /** What the goods are worth (Σ line totals), before discounts (#329, #330). */
  subtotalCentavos: Centavos,
  /** Why the total differs from the subtotal (#330). Empty on a normal purchase. */
  discounts: z.array(DiscountDto),
  paidAt: Instant,
  /** SPEI tracking key or provider reference, when available. */
  paymentReference: z.nullable(z.string()),
  issuedAt: Instant,
  expiresAt: Instant,
  /**
   * True when the purchase was made against the simulated bank (#397): no money moved. The
   * receipt is still valid at staff; it is just labelled as simulated everywhere it travels.
   */
  simulated: z.boolean(),
});
export type ReceiptDto = z.infer<typeof ReceiptDto>;

/** Rotating QR shown on the receipt screen. Fetch again at `refreshAt`. */
export const ReceiptQrDto = z.object({
  token: z.string().check(z.maxLength(512)),
  refreshAt: Instant,
});
export type ReceiptQrDto = z.infer<typeof ReceiptQrDto>;

/**
 * One staff scan of a receipt QR. `scanId` is the client-generated id of the physical scan
 * (#298): a retried call after a lost response reuses it and the server answers the same verdict,
 * while a new camera scan gets a new id. Required so every client can be idempotent.
 */
export const VerifyReceiptRequest = z.object({
  qrToken: z.string().check(z.minLength(1), z.maxLength(512)),
  scanId: z.string().check(z.minLength(1), z.maxLength(64)),
});
export type VerifyReceiptRequest = z.infer<typeof VerifyReceiptRequest>;

/** Why the exit asks for a quick count. Copy is written per reason, so it never feels random. */
export const CheckDecisionDto = z.object({
  required: z.boolean(),
  reason: z.enum(['new-shopper', 'high-risk-item', 'high-value', 'large-basket', 'spot-check']),
});
export type CheckDecisionDto = z.infer<typeof CheckDecisionDto>;

/** What the staff member found when counting the bag against the receipt. */
export const AuditOutcomeDto = z.enum(['matched', 'mismatch']);
export type AuditOutcomeDto = z.infer<typeof AuditOutcomeDto>;

export const RecordCheckRequest = z.object({
  receiptId: Id,
  outcome: AuditOutcomeDto,
});
export type RecordCheckRequest = z.infer<typeof RecordCheckRequest>;

/** Checks performed recently at the store, and how many found a difference. */
export const AuditSummaryDto = z.object({
  checks: z.int().check(z.nonnegative()),
  mismatches: z.int().check(z.nonnegative()),
});
export type AuditSummaryDto = z.infer<typeof AuditSummaryDto>;

/** How many recent differences the staff panel asks for by default, and the most it may ask. */
export const RECENT_DIFFERENCES_DEFAULT_LIMIT = 20;
export const RECENT_DIFFERENCES_MAX_LIMIT = 50;

/**
 * Query of `GET /v1/staff/checks/recent`. `limit` arrives as a string in the URL, so the schema
 * coerces it; the use case applies the default when it is absent. Bounded by the max so one
 * request cannot read an unbounded slice of the store's evidence.
 */
export const RecentDifferencesQuery = z.object({
  limit: z.optional(z.coerce.number().check(z.int(), z.minimum(1), z.maximum(RECENT_DIFFERENCES_MAX_LIMIT))),
  /** Which assigned store to read (#336); omitted means the reviewer's only store. */
  storeId: z.optional(Id),
});
export type RecentDifferencesQuery = z.infer<typeof RecentDifferencesQuery>;

/**
 * One exit-check difference (#85): the receipt it refers to, its total and when the check
 * happened. This is evidence without identity: no shopper id, phone, name or passkey is stored or
 * returned, and the receipt id is the only reference back to the purchase.
 */
export const RecentDifferenceDto = z.object({
  receiptId: Id,
  /** The checkout total at record time, as integer centavos. */
  totalCentavos: Centavos,
  checkedAt: Instant,
  /** Kept on the wire even though the list filters to mismatches, so the shape is stable. */
  outcome: AuditOutcomeDto,
});
export type RecentDifferenceDto = z.infer<typeof RecentDifferenceDto>;

/** The store's last differences, newest first, for the staff panel (#85). */
export const RecentDifferencesDto = z.object({
  storeId: Id,
  differences: z.array(RecentDifferenceDto),
});
export type RecentDifferencesDto = z.infer<typeof RecentDifferencesDto>;

/**
 * The receipt behind one difference, so the staff panel can show the same basket lines the
 * verify screen shows. Store-scoped by the staff credential; it carries no shopper data.
 */
export const StaffReceiptDto = z.object({
  receiptId: Id,
  lines: z.array(CartLineDto),
  /** The amount paid: `subtotalCentavos − Σ discounts` (#330). */
  totalCentavos: Centavos,
  /** What the goods are worth, before discounts (#330), so staff see a demo discount is not an error. */
  subtotalCentavos: Centavos,
  /** Why the total differs from the subtotal (#330). Empty on a normal purchase. */
  discounts: z.array(DiscountDto),
  /** True for a purchase paid against the simulated bank (#397); nothing was charged. */
  simulated: z.boolean(),
});
export type StaffReceiptDto = z.infer<typeof StaffReceiptDto>;

export const VerificationDto = z.object({
  verdict: z.enum([
    'valid',
    'already-verified',
    'expired',
    'other-store',
    'not-paid',
    'forged',
    'stale-qr',
    'not-found',
  ]),
  receipt: z.nullable(
    z.object({
      receiptId: Id,
      /** The store the pass belongs to, so the door sees whose receipt it is (#339). */
      storeName: z.string(),
      lines: z.array(CartLineDto),
      /** The amount paid: `subtotalCentavos − Σ discounts` (#330). */
      totalCentavos: Centavos,
      /** What the goods are worth, before discounts (#330). */
      subtotalCentavos: Centavos,
      /** Why the total differs from the subtotal (#330); empty on a normal purchase. */
      discounts: z.array(DiscountDto),
      paidAt: Instant,
      paymentReference: z.nullable(z.string()),
      verificationCount: z.int().check(z.nonnegative()),
      firstVerifiedAt: z.nullable(Instant),
      /**
       * True when the purchase was paid against the simulated bank (#397): the pass is valid,
       * the receipt is just marked as simulated so staff never read it as real money.
       */
      simulated: z.boolean(),
    }),
  ),
  /**
   * The exit decision, computed by the server: a valid receipt may still need a quick count.
   * `null` for every other verdict, which has an outcome of its own.
   */
  check: z.nullable(CheckDecisionDto),
});
export type VerificationDto = z.infer<typeof VerificationDto>;
