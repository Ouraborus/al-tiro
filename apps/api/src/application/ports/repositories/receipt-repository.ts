import type { Receipt, ReceiptId } from '@al-tiro/domain';

/** Port: receipt persistence. SQLite adapter and contract suite arrive with #9. */
export interface ReceiptRepository {
  findById(id: ReceiptId): Promise<Receipt | null>;
  save(receipt: Receipt): Promise<void>;
}
