import * as z from 'zod/mini';
import { DiscountDto } from './pricing.js';
import { Centavos, Id, Instant, MobilePhone } from './primitives.js';

export const PaymentChannelDto = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('push'), phone: MobilePhone }),
  z.object({ kind: z.literal('link') }),
  z.object({ kind: z.literal('qr') }),
]);
export type PaymentChannelDto = z.infer<typeof PaymentChannelDto>;

/**
 * A checkout is opened either for real CoDi or against the simulated bank (#397). `simulated` is
 * an explicit request field, never inferred from the client: the server refuses to make it real
 * in a store whose payments are simulated, and defaults it to real (CoDi) everywhere else.
 */
export const CreateCheckoutRequest = z.object({
  channel: PaymentChannelDto,
  simulated: z.optional(z.boolean()),
});
export type CreateCheckoutRequest = z.infer<typeof CreateCheckoutRequest>;

export const CheckoutStatusDto = z.enum(['created', 'requested', 'paid', 'expired', 'failed']);
export type CheckoutStatusDto = z.infer<typeof CheckoutStatusDto>;

export const CheckoutDto = z.object({
  id: Id,
  status: CheckoutStatusDto,
  /** The amount charged: `subtotalCentavos − Σ discounts` (#329, #330). */
  totalCentavos: Centavos,
  /** What the goods are worth (Σ line totals), before discounts (#329, #330). */
  subtotalCentavos: Centavos,
  /** Discounts applied when the checkout opened (#330). Empty without a demo discount. */
  discounts: z.array(DiscountDto),
  paymentRequest: z.nullable(
    z.object({
      channel: z.enum(['push', 'link', 'qr']),
      expiresAt: Instant,
      link: z.nullable(z.string()),
      qrPayload: z.nullable(z.string()),
    }),
  ),
  /** Present once the payment is confirmed and the digital receipt is issued. */
  receiptId: z.nullable(Id),
  failureReason: z.nullable(z.string()),
  /**
   * True for a purchase created against the simulated bank (#397): nothing was charged, the
   * receipt and exit pass say so, and it never counts as a real sale. Decided at creation.
   */
  simulated: z.boolean(),
});
export type CheckoutDto = z.infer<typeof CheckoutDto>;

/** Server-Sent Event payload on `GET /v1/checkouts/{checkoutId}/events`. */
export const CheckoutEventDto = z.object({
  type: z.literal('checkout.updated'),
  checkout: CheckoutDto,
});
export type CheckoutEventDto = z.infer<typeof CheckoutEventDto>;
