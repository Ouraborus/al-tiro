import * as z from 'zod/mini';
import { CheckoutStatusDto } from './checkout.js';
import { Centavos, Id, Instant } from './primitives.js';

/**
 * Operations surface (#180): checkouts whose provider outcome the state machine could not accept
 * (amount mismatch, impossible transition). Read-only, store-scoped by the staff credential, and
 * free of shopper data: ids, integer centavos, status, reason and age only.
 */
export const NeedsReviewPaymentDto = z.object({
  checkoutId: Id,
  sessionId: Id,
  totalCentavos: Centavos,
  checkoutStatus: CheckoutStatusDto,
  /** What the provider reported when the checkout could not accept it. */
  outcome: z.enum(['paid', 'expired', 'failed']),
  /** Stable machine reason (`CheckoutError`) the outcome was rejected with. */
  reason: z.string(),
  /** When the settlement was rejected. */
  detectedAt: Instant,
  /** Whole minutes since `detectedAt`, computed by the API (no client clock involved). */
  ageMinutes: z.int().check(z.nonnegative()),
});
export type NeedsReviewPaymentDto = z.infer<typeof NeedsReviewPaymentDto>;

export const NeedsReviewPaymentsDto = z.object({
  storeId: Id,
  count: z.int().check(z.nonnegative()),
  payments: z.array(NeedsReviewPaymentDto),
});
export type NeedsReviewPaymentsDto = z.infer<typeof NeedsReviewPaymentsDto>;
