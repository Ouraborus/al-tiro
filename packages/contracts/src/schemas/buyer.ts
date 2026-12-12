import * as z from 'zod/mini';
import { CartLineDto } from './cart.js';
import { Centavos, Id, Instant } from './primitives.js';

/**
 * Query of `GET /v1/buyer/purchases` (#342). `before` is the `nextCursor` of the previous page,
 * an ISO instant: the history is read newest first, one page of 20 at a time. A malformed cursor
 * is `validation-failed` instead of a silent restart from the top.
 */
export const BuyerPurchasesQuery = z.object({
  before: z.optional(Instant),
});
export type BuyerPurchasesQuery = z.infer<typeof BuyerPurchasesQuery>;

/**
 * What the exit pass of a purchase is today: `valid` inside the receipt window, `used` once staff
 * scanned it, `expired` after the window or when no receipt survived. Derived at read time from
 * the receipt; never a second stored state.
 */
export const BuyerPurchaseReceiptStatusDto = z.enum(['valid', 'used', 'expired']);
export type BuyerPurchaseReceiptStatusDto = z.infer<typeof BuyerPurchaseReceiptStatusDto>;

/**
 * One paid purchase in the buyer's history. Amounts are integer centavos and the store name is
 * the only label: no shopper phone, CLABE or identifier is stored or returned.
 */
export const BuyerPurchaseDto = z.object({
  checkoutId: Id,
  storeName: z.string(),
  paidAt: Instant,
  totalCentavos: Centavos,
  /** Items in the purchase: units add up, a weighed line counts once. */
  itemCount: z.int().check(z.nonnegative()),
  receiptStatus: BuyerPurchaseReceiptStatusDto,
  /** True for a purchase paid against the simulated bank (#397): no money moved. */
  simulated: z.boolean(),
});
export type BuyerPurchaseDto = z.infer<typeof BuyerPurchaseDto>;

/** A page of the buyer's purchases, newest first. */
export const BuyerPurchasesDto = z.object({
  purchases: z.array(BuyerPurchaseDto),
  /** The last `paidAt` of the page, to send back as `before`; `null` when the history ends here. */
  nextCursor: z.nullable(Instant),
});
export type BuyerPurchasesDto = z.infer<typeof BuyerPurchasesDto>;

/** One purchase with the basket lines that were paid, so the receipt can be re-read later. */
export const BuyerPurchaseDetailDto = z.object({
  checkoutId: Id,
  storeName: z.string(),
  paidAt: Instant,
  totalCentavos: Centavos,
  itemCount: z.int().check(z.nonnegative()),
  receiptStatus: BuyerPurchaseReceiptStatusDto,
  /** True for a purchase paid against the simulated bank (#397): no money moved. */
  simulated: z.boolean(),
  lines: z.array(CartLineDto),
});
export type BuyerPurchaseDetailDto = z.infer<typeof BuyerPurchaseDetailDto>;
