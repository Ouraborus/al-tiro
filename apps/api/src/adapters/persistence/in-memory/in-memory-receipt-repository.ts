import type { CheckoutId, Receipt, ReceiptId, StoreId } from '@al-tiro/domain';
import type { ReceiptRepository, ReceiptSaveResult } from '../../../application/ports/repositories/index.js';
import { InMemoryPurchaseData } from './in-memory-purchase-data.js';

export class InMemoryReceiptRepository implements ReceiptRepository {
  constructor(private readonly data = new InMemoryPurchaseData()) {}

  async findById(id: ReceiptId): Promise<Receipt | null> {
    return this.data.receipts.get(id) ?? null;
  }

  async findByCheckoutId(id: CheckoutId): Promise<Receipt | null> {
    for (const receipt of this.data.receipts.values()) {
      if (receipt.checkoutId === id) return receipt;
    }
    return null;
  }

  async listIssuedBetween(storeId: StoreId, from: Date, to: Date): Promise<readonly Receipt[]> {
    return [...this.data.receipts.values()]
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
  async save(receipt: Receipt, expectedVersion?: number): Promise<ReceiptSaveResult> {
    const stored = this.data.receipts.get(receipt.id);
    if (stored) {
      // Same version guard as SQLite's conditional upsert (#175).
      if (expectedVersion !== undefined && stored.version !== expectedVersion) return 'stale';
      this.data.receipts.set(receipt.id, receipt);
      return 'saved';
    }
    if (await this.findByCheckoutId(receipt.checkoutId)) return 'duplicate';
    this.data.receipts.set(receipt.id, receipt);
    return 'saved';
  }

  /**
   * One adapter operation, like the SQLite transaction (#105): the receipt and its paid checkout
   * leave together or not at all. Bounded and store-scoped; oldest issued first.
   */
  async deleteIssuedBefore(storeId: StoreId, cutoff: Date, limit: number): Promise<number> {
    const expired = [...this.data.receipts.values()]
      .filter((receipt) => receipt.storeId === storeId && receipt.issuedAt.getTime() < cutoff.getTime())
      .sort((a, b) => a.issuedAt.getTime() - b.issuedAt.getTime() || a.id.localeCompare(b.id))
      .slice(0, limit);
    for (const receipt of expired) {
      this.data.checkouts.delete(receipt.checkoutId);
      this.data.receipts.delete(receipt.id);
    }
    return expired.length;
  }

  /** Read-model seam: every stored receipt, newest last. Used by the metrics adapter. */
  all(): readonly Receipt[] {
    return [...this.data.receipts.values()];
  }
}
