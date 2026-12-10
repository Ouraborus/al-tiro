import * as z from 'zod/mini';
import { DiscountDto } from './pricing.js';
import { Centavos, Id } from './primitives.js';

export const CartLineDto = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('unit'),
    key: z.string(),
    productId: Id,
    name: z.string(),
    unitPriceCentavos: Centavos,
    quantity: z.int().check(z.positive()),
    totalCentavos: Centavos,
  }),
  z.object({
    kind: z.literal('weighed'),
    key: z.string(),
    productId: Id,
    name: z.string(),
    pricePerKgCentavos: Centavos,
    grams: z.int().check(z.positive()),
    totalCentavos: Centavos,
  }),
]);
export type CartLineDto = z.infer<typeof CartLineDto>;

export const CartDto = z.object({
  id: Id,
  status: z.enum(['open', 'locked']),
  lines: z.array(CartLineDto),
  itemCount: z.int().check(z.nonnegative()),
  /** Σ line totals at the store's real prices: what the goods are worth, never what is charged. */
  totalCentavos: Centavos,
  /** Discounts the deployment applies to this basket (#330). Empty in a production deployment. */
  discounts: z.array(DiscountDto),
  /** What `/pagar` will charge: `totalCentavos − Σ discounts` (#330). */
  payableCentavos: Centavos,
});
export type CartDto = z.infer<typeof CartDto>;

/**
 * Idempotency key of a scan (#183): the PWA generates one UUID v4 when the shopper scans and
 * reuses it for every retry of that scan, so a lost response can never add the product twice.
 */
export const ScanId = z.uuidv4();
export type ScanId = z.infer<typeof ScanId>;

/** Scanned barcode, digits only (EAN-13, EAN-8, UPC-A or an in-store scale label). */
export const ScanItemRequest = z.object({
  barcode: z.string().check(z.regex(/^\s*\d{8,14}\s*$/)),
  /**
   * Optional only for clients written before #183: those retries stay non-idempotent. The PWA
   * always sends it; the API deduplicates per session when it is present.
   */
  scanId: z.optional(ScanId),
});
export type ScanItemRequest = z.infer<typeof ScanItemRequest>;

export const UpdateQuantityRequest = z.object({
  quantity: z.int().check(z.gte(0), z.lte(99)),
});
export type UpdateQuantityRequest = z.infer<typeof UpdateQuantityRequest>;
