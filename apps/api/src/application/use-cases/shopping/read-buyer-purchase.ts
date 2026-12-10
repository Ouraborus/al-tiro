import { err, ok, type CheckoutId, type MerchantId } from '@al-tiro/domain';
import type { AppResult } from '../app-result.js';
import {
  buyerPurchaseOf,
  type BuyerPurchaseDependencies,
  type BuyerPurchaseDetail,
} from './list-buyer-purchases.js';

/**
 * One paid purchase of one buyer, with the basket lines that were paid (#342). The receipt is the
 * snapshot taken at payment; a checkout whose receipt is already gone still renders its own lines,
 * so a sale never becomes unreadable. Someone else's checkout (and an unknown one) answer the same
 * `not-found`, so the read never confirms the existence of another buyer's purchase.
 */
export class ReadBuyerPurchase {
  constructor(private readonly deps: BuyerPurchaseDependencies) {}

  async execute(buyerId: MerchantId, checkoutId: CheckoutId): Promise<AppResult<BuyerPurchaseDetail>> {
    const checkout = await this.deps.checkouts.findById(checkoutId);
    if (checkout === null || checkout.status !== 'paid' || checkout.buyerAccountId !== buyerId) {
      return err('not-found');
    }
    const receipt = await this.deps.receipts.findByCheckoutId(checkout.id);
    return ok({
      ...(await buyerPurchaseOf(this.deps, checkout, receipt)),
      lines: receipt?.lines ?? checkout.lines,
    });
  }
}
