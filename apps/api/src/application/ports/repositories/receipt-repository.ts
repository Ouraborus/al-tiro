import type { CheckoutId, Receipt, ReceiptId, StoreId } from '@al-tiro/domain';

/**
 * Outcome of saving a receipt.
 * - `saved`: inserted, or updated by id (e.g. a new verification count).
 * - `duplicate`: another receipt already exists for the same checkout (`receipts.checkout_id`
 *   is unique); nothing was written. A repeated delivery answers `duplicate`, never a 500.
 * - `stale`: the stored row no longer has the `expectedVersion` the caller loaded (#175);
 *   nothing was written and the caller must reload before retrying.
 */
export type ReceiptSaveResult = 'saved' | 'duplicate' | 'stale';

/** Port: digital receipts. A checkout has at most one receipt. */
export interface ReceiptRepository {
  findById(id: ReceiptId): Promise<Receipt | null>;
  findByCheckoutId(id: CheckoutId): Promise<Receipt | null>;
  /** A store's receipts issued in `[from, to)`, oldest first (global invoice, #125). */
  listIssuedBetween(storeId: StoreId, from: Date, to: Date): Promise<readonly Receipt[]>;
  /**
   * Inserts or replaces by id, guarded by the receipt's write version (#175) when
   * `expectedVersion` is passed. Enforces "one receipt per checkout": a second receipt for an
   * existing `checkout_id` is a no-op reported as `duplicate`, so two simultaneous deliveries
   * of the same payment outcome cannot both win (and cannot throw).
   */
  save(receipt: Receipt, expectedVersion?: number): Promise<ReceiptSaveResult>;
  /**
   * Deletes up to `limit` receipts of one store issued before `cutoff` and, in the same adapter
   * operation, the paid checkouts that belong to them (#105); returns how many receipts went.
   *
   * Never one without the other: a receipt only exists to certify its checkout, so the pair
   * leaves together or not at all. Receipts inside the window, and their checkouts, are untouched.
   */
  deleteIssuedBefore(storeId: StoreId, cutoff: Date, limit: number): Promise<number>;
}
