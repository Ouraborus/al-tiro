import * as z from 'zod/mini';
import { Centavos, Id, Instant } from './primitives.js';

/**
 * Tax data of a product as a merchant confirms it for CFDI (#123, #135). IVA only (ADR-0013);
 * `productKey` is SAT's `c_ClaveProdServ` (8 digits), `unitKey` one of the retail `c_ClaveUnidad`
 * keys Al Tiro supports.
 */
export const ProductTaxDto = z.object({
  productKey: z.string().check(z.regex(/^\d{8}$/)),
  unitKey: z.enum(['H87', 'XUN', 'KGM', 'GRM', 'LTR', 'MLT', 'XBX', 'XPK']),
  iva: z.enum(['rate-16', 'rate-0', 'exempt', 'none']),
});
export type ProductTaxDto = z.infer<typeof ProductTaxDto>;

/** A product as the merchant console lists it. */
export const MerchantProductDto = z.object({
  id: Id,
  name: z.string(),
  pricing: z.enum(['unit', 'weighted']),
  /** Price per piece for `unit`, per kilogram for `weighted`. */
  priceCentavos: Centavos,
  barcode: z.nullable(z.string()),
  itemCode: z.nullable(z.string()),
  /** `null` until the merchant confirms it: such a product can be sold but not invoiced. */
  tax: z.nullable(ProductTaxDto),
  /** When the merchant confirmed `tax`; `null` for data from a seed or an import. */
  taxConfirmedAt: z.nullable(Instant),
});
export type MerchantProductDto = z.infer<typeof MerchantProductDto>;

export const MerchantProductListDto = z.object({
  products: z.array(MerchantProductDto),
  /** Products of the store without tax data, whatever the filter. */
  missingTax: z.int().check(z.nonnegative()),
});
export type MerchantProductListDto = z.infer<typeof MerchantProductListDto>;

export const ListMerchantProductsQuery = z.object({
  /** `true` lists only the products without tax data (what blocks invoicing). */
  missingTax: z.optional(z.enum(['true', 'false'])),
});
export type ListMerchantProductsQuery = z.infer<typeof ListMerchantProductsQuery>;

export const ConfirmProductTaxRequest = ProductTaxDto;
export type ConfirmProductTaxRequest = z.infer<typeof ConfirmProductTaxRequest>;

/**
 * The highest price a seller may type for one product: MXN 99,999.99 (integer centavos). Above
 * it is almost certainly a typo (a missing decimal point), so the contract refuses it instead of
 * letting the catalog hold a price no shelf has (#333).
 */
export const MAX_PRODUCT_PRICE_CENTAVOS = 9_999_999;

/**
 * `PUT /v1/merchant/stores/{storeId}/products/by-barcode/{barcode}` (#333): load a product the
 * store did not have, or reprice one it already has. The name is trimmed by the API and must be
 * 1–80 characters; the price is integer centavos, above zero and at most MXN 99,999.99. No tax
 * data: a new product shows up in the "missing tax" list the merchant still has to complete.
 */
export const SaveProductByBarcodeRequest = z.object({
  name: z.string().check(z.minLength(1), z.maxLength(80)),
  priceCentavos: Centavos.check(z.gte(1), z.lte(MAX_PRODUCT_PRICE_CENTAVOS)),
});
export type SaveProductByBarcodeRequest = z.infer<typeof SaveProductByBarcodeRequest>;
