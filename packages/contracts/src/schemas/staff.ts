import * as z from 'zod/mini';
import { Id } from './primitives.js';

/**
 * Staff sign-in at the store. The demo issues a per-store PIN; the endpoint is the only place the
 * PWA needs, so replacing the PIN with a passkey ceremony later changes this contract and nothing
 * else in the staff flow.
 */
export const StaffSignInRequest = z.object({
  /** Code printed in the store's entry QR, e.g. `demo`. */
  storeCode: z.string().check(z.minLength(1), z.maxLength(64)),
  pin: z.string().check(z.regex(/^\d{4,8}$/)),
});
export type StaffSignInRequest = z.infer<typeof StaffSignInRequest>;

export const StaffSessionDto = z.object({
  /** Bearer credential for the staff endpoints. */
  token: z.string(),
  store: z.object({ id: Id, name: z.string() }),
});
export type StaffSessionDto = z.infer<typeof StaffSessionDto>;
