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
 * Opens a checkout. The payment mode is not a client input: the server derives it from the
 * gateway it resolves for the store. A store whose payments are simulated (the demo store, or a
 * store this deployment serves with the simulated provider) charges the simulated bank; every
 * live store charges real CoDi through its own pey account. `CheckoutDto.simulated` carries the
 * immutable answer.
 */
export const CreateCheckoutRequest = z.object({
  channel: PaymentChannelDto,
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
