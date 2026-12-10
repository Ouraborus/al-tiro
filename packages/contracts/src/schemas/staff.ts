import * as z from 'zod/mini';
import { Id } from './primitives.js';

/**
 * `GET /v1/staff/session`: the store a signed-in reviewer works at. The unified login returns the
 * role and the store id; this read gives the store name the staff home greets them with. It is
 * also the cheapest way for a reloaded tab to prove the account session is still valid.
 */
export const StaffStoreDto = z.object({
  store: z.object({ id: Id, name: z.string() }),
});
export type StaffStoreDto = z.infer<typeof StaffStoreDto>;

/**
 * `GET /v1/staff/session` (#336): the stores a signed-in reviewer may verify in, sorted by name.
 * A reviewer serves zero or more stores; with none it can sign in but cannot verify anything.
 */
export const StaffStoreRefDto = z.object({ id: Id, name: z.string() });
export type StaffStoreRefDto = z.infer<typeof StaffStoreRefDto>;

export const StaffStoresDto = z.object({ stores: z.array(StaffStoreRefDto) });
export type StaffStoresDto = z.infer<typeof StaffStoresDto>;

/**
 * `?storeId=` of the store-scoped staff reads (#336). Omitted means "the only store I have"; a
 * reviewer with several stores must name one, and a reviewer with none cannot read anything.
 */
export const StaffStoreQuery = z.object({ storeId: z.optional(Id) });
export type StaffStoreQuery = z.infer<typeof StaffStoreQuery>;
