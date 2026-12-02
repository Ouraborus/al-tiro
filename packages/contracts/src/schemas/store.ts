import * as z from 'zod/mini';
import { Id } from './primitives.js';

/** How a store collects money. `demo` uses the simulated provider. */
export const PaymentModeDto = z.enum(['live', 'demo']);
export type PaymentModeDto = z.infer<typeof PaymentModeDto>;

/**
 * Registers a store. The entry code is optional: when omitted the server derives one from the
 * name and makes it unique. New stores always start in `demo` mode — real charges require the
 * merchant's own pey account and the hackathon rules restrict them to the demo store.
 */
export const CreateStoreRequest = z.object({
  name: z.string().check(z.minLength(2), z.maxLength(80)),
  /** Optional branch label, e.g. "Sucursal Centro". */
  branch: z.optional(z.nullable(z.string().check(z.maxLength(60)))),
  /** Lowercase letters, digits and single hyphens, 3 to 32 characters. Derived when omitted. */
  entryCode: z.optional(z.string().check(z.regex(/^[a-z0-9][a-z0-9-]{1,30}[a-z0-9]$/))),
  /**
   * Copy another store's catalog into the new one, so it is scannable immediately. The demo
   * store's code is `demo`.
   */
  copyCatalogFrom: z.optional(z.string()),
});
export type CreateStoreRequest = z.infer<typeof CreateStoreRequest>;

export const StoreProfileDto = z.object({
  id: Id,
  name: z.string(),
  branch: z.nullable(z.string()),
  entryCode: z.string(),
  paymentMode: PaymentModeDto,
  /** Path a shopper opens to start a visit, e.g. `/s/abarrotes-centro`. */
  entryPath: z.string(),
  /** Products copied from another store's catalog (0 when none was requested). */
  copiedProducts: z.int().check(z.nonnegative()),
});
export type StoreProfileDto = z.infer<typeof StoreProfileDto>;
