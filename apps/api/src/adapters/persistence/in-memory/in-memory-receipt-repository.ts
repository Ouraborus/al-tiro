import type { Receipt, ReceiptId } from '@al-tiro/domain';
import type { ReceiptRepository } from '../../../application/ports/repositories/receipt-repository.js';

export class InMemoryReceiptRepository implements ReceiptRepository {
  private readonly receipts = new Map<ReceiptId, Receipt>();

  async findById(id: ReceiptId): Promise<Receipt | null> {
    return this.receipts.get(id) ?? null;
  }

  async save(receipt: Receipt): Promise<void> {
    this.receipts.set(receipt.id, receipt);
  }
}
