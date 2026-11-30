import type { CheckoutId, Receipt, ReceiptId } from '@al-tiro/domain';

/** Port: digital receipts. A checkout has at most one receipt. */
export interface ReceiptRepository {
  findById(id: ReceiptId): Promise<Receipt | null>;
  findByCheckoutId(id: CheckoutId): Promise<Receipt | null>;
  /** Inserts or replaces by id. */
  save(receipt: Receipt): Promise<void>;
}
