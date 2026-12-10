import type { CartLine } from '../cart/cart.js';
import { splitTaxIncluded, type IvaTreatment, type TaxProfile, type TaxSplit } from './tax-profile.js';
import { Money } from '../money/money.js';
import type { Receipt } from '../receipt/receipt.js';
import type { ProductId, ReceiptId, StoreId } from '../shared/ids.js';
import { err, ok, type Result } from '../shared/result.js';
import { isInGlobalPeriod, type GlobalPeriod } from './global-period.js';

/**
 * Global invoice to the general public for one store and period (rule 2.7.1.21, #125): every paid
 * receipt of the period that no shopper invoiced with their own data.
 *
 * Following SAT's filling guide for the global CFDI, each receipt becomes a concept identified by the
 * receipt's id (`NoIdentificacion`), with `ClaveProdServ 01010101`, `ClaveUnidad ACT`, quantity 1 and
 * description "Venta". A receipt whose lines have different IVA treatments becomes one concept per
 * treatment, both carrying the receipt's id, because every tax of a CFDI concept applies to the
 * concept's whole base. Each concept splits its tax-included amount once (`splitTaxIncluded`), so the
 * rounding difference is at most one centavo per concept (#134 absorbs it in the PAC adapter).
 * A discounted receipt is split on its *net* line totals (#329), so its concepts add up to what the
 * shopper paid (`total`), not to the pre-discount `subtotal`; without discounts they are the line
 * totals, exactly as before.
 *
 * Pure: the caller provides the receipts, which of them were invoiced, and the catalog's tax data.
 * A line's own tax snapshot (taken when it was added to the cart, #141) wins over the catalog, so the
 * invoice uses the rate in force at the sale; `taxFor` only covers lines stored before #141.
 */

/** Global invoice concepts use these SAT keys (guía de llenado, factura global). */
export const GLOBAL_CONCEPT_PRODUCT_KEY = '01010101';
export const GLOBAL_CONCEPT_UNIT_KEY = 'ACT';
export const GLOBAL_CONCEPT_DESCRIPTION = 'Venta';

/** Fixed order of concepts within a receipt, so the same input always builds the same invoice. */
const TREATMENT_ORDER: readonly IvaTreatment[] = ['rate-16', 'rate-0', 'exempt', 'none'];

export interface GlobalInvoiceConcept {
  /** The receipt this concept covers; its `NoIdentificacion`. */
  readonly receiptId: ReceiptId;
  readonly iva: IvaTreatment;
  /** What the shopper paid for this receipt's lines with this treatment (taxes included). */
  readonly gross: Money;
  readonly split: TaxSplit;
}

export interface GlobalInvoiceDraft {
  readonly storeId: StoreId;
  readonly period: GlobalPeriod;
  /** Receipts covered, sorted by issue time then id. */
  readonly receiptIds: readonly ReceiptId[];
  readonly concepts: readonly GlobalInvoiceConcept[];
  /** Sum of what shoppers paid for the covered receipts. */
  readonly gross: Money;
  /** Sum of concept bases (`SubTotal`). */
  readonly subtotal: Money;
  /** Sum of IVA amounts. */
  readonly taxTotal: Money;
  /**
   * `gross − (subtotal + taxTotal)`, in centavos. Bounded by the number of concepts; the PAC adapter
   * carries it with extra decimals so the stamped total equals `gross` (#134).
   */
  readonly roundingDifference: number;
}

/**
 * - `nothing-to-invoice`: no receipt of the store in the period lacks a nominative CFDI. No global
 *   invoice is issued (a CFDI with no concepts is not valid).
 * - `missing-tax-data`: some line's product has no merchant-confirmed tax data; call
 *   `productsWithoutTaxData` with the same receipts to list them. The global invoice is still owed; the merchant must confirm the data first (#135).
 */
export type GlobalInvoiceError = 'nothing-to-invoice' | 'missing-tax-data';

export interface GlobalInvoiceInput {
  readonly storeId: StoreId;
  readonly period: GlobalPeriod;
  /** Candidate receipts. Other stores' receipts and receipts outside the period are ignored. */
  readonly receipts: readonly Receipt[];
  /** True for receipts already covered by a nominative CFDI. */
  readonly isNominativelyInvoiced: (receiptId: ReceiptId) => boolean;
  /**
   * Catalog fallback: merchant-confirmed tax data of a product of this store, or `undefined`. Used
   * only for lines without their own snapshot.
   */
  readonly taxFor: (productId: ProductId) => TaxProfile | undefined;
}

/**
 * The receipts the store's global invoice for the period must cover. A receipt passed twice counts
 * once. Receipts with a total of zero (possible with a tiny weighed line) are left out: there is
 * nothing to invoice and a CFDI concept needs an amount.
 */
export function globalInvoiceReceipts(input: Omit<GlobalInvoiceInput, 'taxFor'>): Receipt[] {
  const unique = new Map<ReceiptId, Receipt>();
  for (const receipt of input.receipts) if (!unique.has(receipt.id)) unique.set(receipt.id, receipt);
  return [...unique.values()]
    .filter(
      (receipt) =>
        receipt.storeId === input.storeId &&
        !receipt.total.isZero() &&
        isInGlobalPeriod(receipt.issuedAt, input.period) &&
        !input.isNominativelyInvoiced(receipt.id),
    )
    .sort((a, b) => a.issuedAt.getTime() - b.issuedAt.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** The tax data an invoice uses for a line: its own snapshot, else the catalog's. */
export function lineTaxProfile(
  line: CartLine,
  taxFor: (productId: ProductId) => TaxProfile | undefined,
): TaxProfile | undefined {
  return line.tax ?? taxFor(line.productId);
}

/** Distinct products on the given receipts without tax data, in first-seen order. */
export function productsWithoutTaxData(
  receipts: readonly Receipt[],
  taxFor: (productId: ProductId) => TaxProfile | undefined,
): ProductId[] {
  const missing = new Set<ProductId>();
  for (const receipt of receipts)
    for (const line of receipt.lines)
      if (lineTaxProfile(line, taxFor) === undefined) missing.add(line.productId);
  return [...missing];
}

export function buildGlobalInvoice(
  input: GlobalInvoiceInput,
): Result<GlobalInvoiceDraft, GlobalInvoiceError> {
  const receipts = globalInvoiceReceipts(input);
  if (receipts.length === 0) return err('nothing-to-invoice');
  if (productsWithoutTaxData(receipts, input.taxFor).length > 0) return err('missing-tax-data');

  const concepts: GlobalInvoiceConcept[] = [];
  for (const receipt of receipts) {
    const grossByTreatment = new Map<IvaTreatment, Money>();
    const netLineTotals = receipt.netLineTotals;
    for (const [index, line] of receipt.lines.entries()) {
      const profile = lineTaxProfile(line, input.taxFor);
      if (profile === undefined) throw new Error('unreachable: checked by productsWithoutTaxData');
      const net = netLineTotals[index];
      if (net === undefined) throw new Error('unreachable: net line totals follow the receipt lines');
      grossByTreatment.set(profile.iva, (grossByTreatment.get(profile.iva) ?? Money.ZERO).add(net));
    }
    for (const iva of TREATMENT_ORDER) {
      const gross = grossByTreatment.get(iva);
      if (gross === undefined || gross.isZero()) continue;
      concepts.push({
        receiptId: receipt.id,
        iva,
        gross,
        split: splitTaxIncluded(gross, treatmentProfile(iva)),
      });
    }
  }

  const gross = Money.sum(receipts.map((receipt) => receipt.total));
  const subtotal = Money.sum(concepts.map((concept) => concept.split.base));
  const taxTotal = Money.sum(concepts.flatMap((concept) => concept.split.taxes.map((tax) => tax.amount)));
  const roundingDifference = concepts.reduce((sum, concept) => sum + concept.split.roundingDifference, 0);

  // Receipt totals are the sum of their net lines (the discount spread over the lines, #329); if
  // that ever breaks, the invoice would not match what shoppers paid, so fail loudly instead of
  // stamping a wrong CFDI.
  if (gross.centavos !== subtotal.centavos + taxTotal.centavos + roundingDifference)
    throw new Error('Global invoice concepts do not add up to the receipts paid');

  return ok({
    storeId: input.storeId,
    period: input.period,
    receiptIds: receipts.map((receipt) => receipt.id),
    concepts,
    gross,
    subtotal,
    taxTotal,
    roundingDifference,
  });
}

/**
 * Only the IVA treatment matters to the split; the global concept uses its own SAT keys, not the
 * product's.
 */
function treatmentProfile(iva: IvaTreatment): TaxProfile {
  return { productKey: GLOBAL_CONCEPT_PRODUCT_KEY, unitKey: 'H87', iva };
}
