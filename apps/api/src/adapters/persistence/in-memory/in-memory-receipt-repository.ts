import type { CheckoutId, Receipt, ReceiptId, StoreId } from '@al-tiro/domain';
import type { ReceiptRepository, ReceiptSaveResult } from '../../../application/ports/repositories/index.js';

export class InMemoryReceiptRepository implements ReceiptRepository {
  private readonly receipts = new Map<ReceiptId, Receipt>();

  async findById(id: ReceiptId): Promise<Receipt | null> {
    return this.receipts.get(id) ?? null;
  }

  async findByCheckoutId(id: CheckoutId): Promise<Receipt | null> {
    for (const receipt of this.receipts.values()) {
      if (receipt.checkoutId === id) return receipt;
    }
    return null;
  }

  async listIssuedBetween(storeId: StoreId, from: Date, to: Date): Promise<readonly Receipt[]> {
    return [...this.receipts.values()]
      .filter(
        (receipt) =>
          receipt.storeId === storeId &&
          receipt.issuedAt.getTime() >= from.getTime() &&
          receipt.issuedAt.getTime() < to.getTime(),
      )
      .sort((a, b) => a.issuedAt.getTime() - b.issuedAt.getTime() || (a.id < b.id ? -1 : 1));
  }

  /**
   * Enforces the same `checkout_id` uniqueness as SQLite (contract tests compare both): the
   * first receipt for a checkout wins, a later one is reported as `duplicate` and not stored.
   */
  async save(receipt: Receipt): Promise<ReceiptSaveResult> {
    if (this.receipts.has(receipt.id)) {
      this.receipts.set(receipt.id, receipt);
      return 'saved';
    }
    if (await this.findByCheckoutId(receipt.checkoutId)) return 'duplicate';
    this.receipts.set(receipt.id, receipt);
    return 'saved';
  }

  /** Read-model seam: every stored receipt, newest last. Used by the metrics adapter. */
  all(): readonly Receipt[] {
    return [...this.receipts.values()];
  }
}
