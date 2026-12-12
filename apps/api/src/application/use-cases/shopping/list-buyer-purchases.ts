import {
  ok,
  type CartLine,
  type Checkout,
  type CheckoutId,
  type Clock,
  type MerchantId,
  type Receipt,
} from '@al-tiro/domain';
import type { AppResult } from '../app-result.js';
import type { CheckoutRepository } from '../../ports/repositories/checkout-repository.js';
import type { ReceiptRepository } from '../../ports/repositories/receipt-repository.js';
import type { StoreDirectory } from '../../ports/store-directory.js';

/** How many purchases one page of the buyer history shows. */
export const BUYER_PURCHASES_PAGE_SIZE = 20;

/**
 * What the exit pass of a purchase is today: `valid` inside the receipt window, `used` once staff
 * scanned it, `expired` after the window (or when no receipt survived, which leaves no usable
 * pass either). It is derived from the receipt at read time, never stored as a second state.
 */
export type BuyerPurchaseReceiptStatus = 'valid' | 'used' | 'expired';

/** One paid purchase as the buyer's history lists it. */
export interface BuyerPurchaseSummary {
  readonly checkoutId: CheckoutId;
  readonly storeName: string;
  readonly paidAt: Date;
  /** Integer centavos, like every amount in the system. */
  readonly totalCentavos: number;
  /** Items in the purchase, counted like the cart: units add up, a weighed line counts once. */
  readonly itemCount: number;
  readonly receiptStatus: BuyerPurchaseReceiptStatus;
  /** True when the purchase was paid against the simulated bank (#397): no money moved. */
  readonly simulated: boolean;
}

/** A page of the buyer's purchases, newest first. */
export interface BuyerPurchasePage {
  readonly purchases: readonly BuyerPurchaseSummary[];
  /**
   * The last `paidAt` of this page as an ISO instant, to pass back as `before` for the next page;
   * `null` when the history ends here.
   */
  readonly nextCursor: string | null;
}

/** The detail of one purchase: its summary plus the basket lines that were paid. */
export interface BuyerPurchaseDetail extends BuyerPurchaseSummary {
  readonly lines: readonly CartLine[];
}

export interface BuyerPurchaseDependencies {
  readonly checkouts: CheckoutRepository;
  readonly stores: StoreDirectory;
  readonly receipts: ReceiptRepository;
  readonly clock: Clock;
}

const receiptStatusOf = (receipt: Receipt | null, now: Date): BuyerPurchaseReceiptStatus => {
  if (receipt === null) return 'expired';
  if (receipt.verificationCount > 0) return 'used';
  return now >= receipt.expiresAt ? 'expired' : 'valid';
};

/**
 * Summarises one paid checkout for its buyer (#342). The list and the detail share this view; the
 * detail passes the receipt it already loaded so the summary never reads it twice.
 */
export async function buyerPurchaseOf(
  deps: BuyerPurchaseDependencies,
  checkout: Checkout,
  loadedReceipt?: Receipt | null,
): Promise<BuyerPurchaseSummary> {
  const [store, receipt] = await Promise.all([
    deps.stores.findById(checkout.storeId),
    loadedReceipt === undefined
      ? deps.receipts.findByCheckoutId(checkout.id)
      : Promise.resolve(loadedReceipt),
  ]);
  return {
    checkoutId: checkout.id,
    // A paid sale outlives a removed store record: an empty name is better than failing the history.
    storeName: store?.name ?? '',
    // A purchase is `paid` by definition; the fallback keeps the read total if a snapshot is odd.
    paidAt: checkout.payment?.paidAt ?? checkout.createdAt,
    totalCentavos: checkout.amount.centavos,
    itemCount: checkout.itemCount,
    receiptStatus: receiptStatusOf(receipt, deps.clock.now()),
    simulated: checkout.simulated,
  };
}

/**
 * The buyer's paid purchases, newest first, in pages of 20 (#342). Only the account's own purchases
 * are read, and only `paid` ones: an open cart on another device is not a purchase, and a checkout
 * created without a buyer is nobody's.
 */
export class ListBuyerPurchases {
  constructor(private readonly deps: BuyerPurchaseDependencies) {}

  async execute(buyerId: MerchantId, before?: Date): Promise<AppResult<BuyerPurchasePage>> {
    // One extra row proves whether a next page exists without a second count query.
    const rows = await this.deps.checkouts.listPaidByBuyer(buyerId, {
      ...(before === undefined ? {} : { before }),
      limit: BUYER_PURCHASES_PAGE_SIZE + 1,
    });
    const page = rows.slice(0, BUYER_PURCHASES_PAGE_SIZE);
    const purchases = await Promise.all(page.map((checkout) => buyerPurchaseOf(this.deps, checkout)));
    const last = page.at(-1);
    const hasNextPage = rows.length > BUYER_PURCHASES_PAGE_SIZE;
    return ok({
      purchases,
      nextCursor: hasNextPage && last?.payment ? last.payment.paidAt.toISOString() : null,
    });
  }
}
