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
  /**
   * Bearer credential for the staff endpoints when the account used a legacy store PIN. A
   * reviewer signed in through `/entrar` has no separate token: the account session cookie is
   * the credential, so this is `null` and the browser sends the cookie (ADR-0020).
   */
  token: z.nullable(z.string()),
  store: z.object({ id: Id, name: z.string() }),
});
export type StaffSessionDto = z.infer<typeof StaffSessionDto>;

/**
 * `GET /v1/staff/session`: the store a signed-in reviewer works at. The unified login returns the
 * role and the store id; this read gives the store name the staff home greets them with. It is
 * also the cheapest way for a reloaded tab to prove the account session is still valid.
 */
export const StaffStoreDto = z.object({
  store: z.object({ id: Id, name: z.string() }),
});
export type StaffStoreDto = z.infer<typeof StaffStoreDto>;
