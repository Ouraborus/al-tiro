import * as z from 'zod/mini';
import { CartDto } from './cart.js';
import { Id, Instant } from './primitives.js';
import { PaymentModeDto } from './store.js';

export const StartSessionRequest = z.object({
  /** Code printed in the store's entry QR. */
  storeCode: z.string().check(z.regex(/^[A-Za-z0-9_-]{1,64}$/)),
});
export type StartSessionRequest = z.infer<typeof StartSessionRequest>;

export const StoreDto = z.object({
  id: Id,
  name: z.string(),
  /** `demo`: payments are simulated, so the PWA may offer the simulated bank. */
  paymentMode: PaymentModeDto,
});
export type StoreDto = z.infer<typeof StoreDto>;

export const SessionDto = z.object({
  /** Also the shopper's bearer credential for this visit: keep it private. */
  sessionId: Id,
  expiresAt: Instant,
  store: StoreDto,
  cart: CartDto,
});
export type SessionDto = z.infer<typeof SessionDto>;
