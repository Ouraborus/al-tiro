import type { CheckoutId, Receipt, ReceiptId, StoreId } from '@al-tiro/domain';

/** Port: digital receipts. A checkout has at most one receipt. */
export interface ReceiptRepository {
  findById(id: ReceiptId): Promise<Receipt | null>;
  findByCheckoutId(id: CheckoutId): Promise<Receipt | null>;
  /** A store's receipts issued in `[from, to)`, oldest first (global invoice, #125). */
  listIssuedBetween(storeId: StoreId, from: Date, to: Date): Promise<readonly Receipt[]>;
  /** Inserts or replaces by id. */
  save(receipt: Receipt): Promise<void>;
}
