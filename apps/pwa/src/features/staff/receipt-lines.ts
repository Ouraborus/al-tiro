/**
 * The basket lines of a receipt, shared by the staff verify screen and the evidence sheet of the
 * staff panel (#85): a row opens the same lines the exit check showed, so the two screens cannot
 * drift apart. It is a view helper inside `features/staff/`, not a UI primitive (AGENTS.md §4.3).
 *
 * When the receipt was discounted (#330), the shared price summary follows the lines: the
 * reviewer sees that the bag is worth more than the shopper paid and that the demo discount is
 * not an error. A normal receipt renders exactly the list it always did.
 *
 * `ui/` owns no copy: the caller passes the labels it read from `i18n/es-MX.ts`.
 */
import type { CartLineDto } from '@al-tiro/contracts';
import { createPriceSummary, el, formatMoney, type PriceSummaryCopy } from '../../ui';
import './receipt-lines.css';

export interface ReceiptLinesCopy {
  /** `2 × $26.50` */
  readonly unitLine: (quantity: number, price: string) => string;
  /** `500 g` */
  readonly weighed: (grams: number) => string;
}

/** The amounts behind the receipt, as the discount summary needs them (#330). */
export interface ReceiptTotals {
  readonly subtotalCentavos: number;
  readonly discounts: readonly { readonly code: string; readonly amountCentavos: number }[];
  readonly totalCentavos: number;
}

export interface ReceiptLinesPrice extends ReceiptTotals {
  readonly copy: PriceSummaryCopy;
}

/** The receipt lines as a list, plus the price summary when the receipt was discounted. */
export function renderReceiptLines(
  lines: readonly CartLineDto[],
  copy: ReceiptLinesCopy,
  price?: ReceiptLinesPrice,
): HTMLElement {
  const list = el('ul', 'at-receipt-lines');
  for (const line of lines) {
    const item = el('li', 'at-receipt-lines__item');
    const detail =
      line.kind === 'unit'
        ? copy.unitLine(line.quantity, formatMoney(line.unitPriceCentavos))
        : copy.weighed(line.grams);
    item.append(
      el('span', 'at-receipt-lines__name', line.name),
      el('span', 'at-receipt-lines__detail', detail),
    );
    list.append(item);
  }
  if (price === undefined || price.discounts.length === 0) return list;

  const group = el('div', 'at-receipt-lines__group');
  group.append(
    list,
    createPriceSummary({
      subtotalCentavos: price.subtotalCentavos,
      discounts: price.discounts,
      totalCentavos: price.totalCentavos,
      totalLabel: 'paid',
      copy: price.copy,
    }),
  );
  return group;
}
