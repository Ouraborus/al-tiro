import * as z from 'zod/mini';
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
  /** Quick-lane limit for this store. */
  maxItems: z.int().check(z.positive()),
  totalCentavos: Centavos,
});
export type CartDto = z.infer<typeof CartDto>;

/** Scanned barcode, digits only (EAN-13, EAN-8, UPC-A or an in-store scale label). */
export const ScanItemRequest = z.object({
  barcode: z.string().check(z.regex(/^\s*\d{8,14}\s*$/)),
});
export type ScanItemRequest = z.infer<typeof ScanItemRequest>;

export const UpdateQuantityRequest = z.object({
  quantity: z.int().check(z.gte(0), z.lte(99)),
});
export type UpdateQuantityRequest = z.infer<typeof UpdateQuantityRequest>;
