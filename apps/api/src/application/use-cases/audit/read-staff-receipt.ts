import type { Receipt, ReceiptId, StoreId } from '@al-tiro/domain';
import type { ReceiptRepository } from '../../ports/repositories/receipt-repository.js';

export interface ReadStaffReceiptInput {
  readonly receiptId: ReceiptId;
  /** The store of the authenticated staff member; a receipt of another store is not disclosed. */
  readonly staffStoreId: StoreId;
}

/**
 * The receipt behind one difference (#85), so the staff panel can show the same basket lines the
 * verify screen shows. It answers `null` for an unknown receipt and for another store's receipt
 * alike: a store never learns that a receipt exists somewhere else.
 *
 * It reads the stored receipt only (lines and total); it does not change the verification counter,
 * because opening evidence is not a new scan at the exit.
 */
export class ReadStaffReceipt {
  constructor(private readonly deps: { readonly receipts: ReceiptRepository }) {}

  async execute({ receiptId, staffStoreId }: ReadStaffReceiptInput): Promise<Receipt | null> {
    const receipt = await this.deps.receipts.findById(receiptId);
    if (!receipt || receipt.storeId !== staffStoreId) return null;
    return receipt;
  }
}
