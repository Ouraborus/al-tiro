import * as z from 'zod/mini';
import { CartLineDto } from './cart.js';
import { Centavos, Id, Instant } from './primitives.js';

export const ReceiptDto = z.object({
  id: Id,
  storeId: Id,
  lines: z.array(CartLineDto),
  totalCentavos: Centavos,
  paidAt: Instant,
  /** SPEI tracking key or provider reference, when available. */
  paymentReference: z.nullable(z.string()),
  issuedAt: Instant,
  expiresAt: Instant,
});
export type ReceiptDto = z.infer<typeof ReceiptDto>;

/** Rotating QR shown on the receipt screen. Fetch again at `refreshAt`. */
export const ReceiptQrDto = z.object({
  token: z.string().check(z.maxLength(512)),
  refreshAt: Instant,
});
export type ReceiptQrDto = z.infer<typeof ReceiptQrDto>;

export const VerifyReceiptRequest = z.object({ qrToken: z.string().check(z.minLength(1), z.maxLength(512)) });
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
      lines: z.array(CartLineDto),
      totalCentavos: Centavos,
      paidAt: Instant,
      paymentReference: z.nullable(z.string()),
      verificationCount: z.int().check(z.nonnegative()),
      firstVerifiedAt: z.nullable(Instant),
    }),
  ),
  /**
   * The exit decision, computed by the server: a valid receipt may still need a quick count.
   * `null` for every other verdict, which has an outcome of its own.
   */
  check: z.nullable(CheckDecisionDto),
});
export type VerificationDto = z.infer<typeof VerificationDto>;
