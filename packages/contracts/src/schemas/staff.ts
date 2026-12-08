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
