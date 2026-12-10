import {
  MAX_PRODUCT_PRICE_CENTAVOS,
  type MerchantProductDto,
  type MerchantStoreDto,
} from '@al-tiro/contracts';
import { Barcode, Money } from '@al-tiro/domain';
import { formatMoney } from '../../ui';

/** How many loaded products the screen keeps at hand for a quick reprice ("Cargados hoy"). */
export const MAX_RECENT_PRODUCTS = 20;

/**
 * Why a typed price cannot be used. Each one has its own message; none of them is "not a number":
 * the seller has to know what to change, and a mistyped decimal point is the common mistake.
 */
export type PriceError = 'empty' | 'invalid' | 'zero' | 'too-high';

export type ParsedPrice =
  { readonly ok: true; readonly centavos: number } | { readonly ok: false; readonly reason: PriceError };

/**
 * MXN price typed by the seller, parsed only through `Money` (AGENTS.md §2.6): a period is the
 * decimal separator (`34.50`), a comma typed by habit is accepted too (`34,50`), there are at most
 * two decimals, and the result is integer centavos. `null` is never "zero": zero is its own message.
 */
export function parsePriceInput(raw: string): ParsedPrice {
  const text = raw.trim().replace(',', '.');
  if (text === '') return { ok: false, reason: 'empty' };
  const parsed = Money.parseDecimal(text);
  if (!parsed.ok) {
    return { ok: false, reason: parsed.error === 'amount-too-large' ? 'too-high' : 'invalid' };
  }
  const centavos = parsed.value.centavos;
  if (centavos === 0) return { ok: false, reason: 'zero' };
  if (centavos > MAX_PRODUCT_PRICE_CENTAVOS) return { ok: false, reason: 'too-high' };
  return { ok: true, centavos };
}

/** `3450` → `"34.50"`: exact es-MX decimal text for the input (a period), never a rounded float. */
export function formatPriceInput(centavos: number): string {
  return Money.of(centavos).toDecimal();
}

/** `3450` → `"$34.50"`: the price as the seller and the shopper read it. */
export function priceLabel(centavos: number): string {
  return formatMoney(centavos);
}

/**
 * The barcode exactly as the domain understands it (EAN-13/EAN-8/UPC-A, check digit included), or
 * `null` when the typed/scanned text is not a retail code.
 */
export function parseBarcodeInput(raw: string): string | null {
  const parsed = Barcode.parse(raw);
  return parsed.ok ? parsed.value.value : null;
}

/**
 * Filters the store's catalog client-side, by name or by barcode. The seller types what is on the
 * shelf; the API list is small enough (one store) that no server search is needed.
 */
export function filterProducts(
  products: readonly MerchantProductDto[],
  query: string,
): readonly MerchantProductDto[] {
  const needle = query.trim().toLowerCase();
  if (needle === '') return products;
  return products.filter(
    (product) =>
      product.name.toLowerCase().includes(needle) ||
      (product.barcode ?? '').includes(needle) ||
      (product.itemCode ?? '').includes(needle),
  );
}

/**
 * "Cargados hoy": the products this visit already saved, newest first, at most
 * `MAX_RECENT_PRODUCTS`. Saving the same product again moves it to the top instead of duplicating
 * it.
 */
export function rememberSaved(
  recent: readonly MerchantProductDto[],
  product: MerchantProductDto,
): readonly MerchantProductDto[] {
  return [product, ...recent.filter((saved) => saved.id !== product.id)].slice(0, MAX_RECENT_PRODUCTS);
}

/**
 * The store the screen works on. `?tienda=` (a link from `/panel`) wins over the device preference,
 * but only when the API list actually contains that id: another account's store is never fetched.
 */
export function chooseStore(
  stores: readonly MerchantStoreDto[],
  preferredId: string | null,
): MerchantStoreDto | null {
  return stores.find((store) => store.id === preferredId) ?? stores[0] ?? null;
}

/** The field the sheet focuses first: the first one the seller still has to fill. */
export function firstEmptyField(values: { readonly name: string; readonly price: string }): 'name' | 'price' {
  if (values.name.trim() === '') return 'name';
  if (values.price.trim() === '') return 'price';
  return 'name';
}
