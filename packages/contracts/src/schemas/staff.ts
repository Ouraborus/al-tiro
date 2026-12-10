import * as z from 'zod/mini';
import { Id } from './primitives.js';

/**
 * One store a signed-in reviewer may verify in (#336). The reviewer may serve several stores, so
 * the session answers a list; the current staff screens show the first one until #339 adds the
 * multi-store selector.
 */
export const StaffStoreRefDto = z.object({ id: Id, name: z.string() });
export type StaffStoreRefDto = z.infer<typeof StaffStoreRefDto>;

/**
 * `GET /v1/staff/session` (#336): the stores a signed-in reviewer may verify in, sorted by name.
 * A reviewer serves zero or more stores; with none it can sign in but cannot verify anything.
 */
export const StaffStoresDto = z.object({ stores: z.array(StaffStoreRefDto) });
export type StaffStoresDto = z.infer<typeof StaffStoresDto>;

/**
 * `?storeId=` of the store-scoped staff reads (#336). Omitted means "the only store I have"; a
 * reviewer with several stores must name one, and a reviewer with none cannot read anything.
 */
export const StaffStoreQuery = z.object({ storeId: z.optional(Id) });
export type StaffStoreQuery = z.infer<typeof StaffStoreQuery>;
