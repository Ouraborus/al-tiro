import type { StoreId } from '@al-tiro/domain';

/**
 * Port: the credentials staff use at the store.
 *
 * Two steps, deliberately separate: the PIN proves *who is at the store counter*, and the token is
 * the bearer credential the staff endpoints accept. Today both come from configuration; a passkey
 * ceremony replaces `storeIdForPin` without touching the routes or the PWA flow.
 */
export interface StaffCredentials {
  /** The store this PIN belongs to, or `null` when it matches none. */
  storeIdForPin(pin: string): Promise<StoreId | null>;
  /** Bearer token for the staff of that store, or `null` when none is configured. */
  tokenFor(storeId: StoreId): Promise<string | null>;
}
