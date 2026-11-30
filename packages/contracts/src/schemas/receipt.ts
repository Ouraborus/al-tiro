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
});
export type VerificationDto = z.infer<typeof VerificationDto>;
