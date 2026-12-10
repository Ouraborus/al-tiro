import * as z from 'zod/mini';
import { Centavos } from './primitives.js';

/**
 * Why an amount was taken off a basket, on the wire (#329, #330). A closed list: a new pricing
 * policy adds its code here, with its own copy in the PWA.
 */
export const DiscountCodeDto = z.enum(['demo']);
export type DiscountCodeDto = z.infer<typeof DiscountCodeDto>;

/**
 * One discount applied to a basket, as the PWA shows it before and after paying. `amountCentavos`
 * is positive and integer, like every money amount (AGENTS.md §2.6).
 */
export const DiscountDto = z.object({
  code: DiscountCodeDto,
  amountCentavos: Centavos,
});
export type DiscountDto = z.infer<typeof DiscountDto>;
