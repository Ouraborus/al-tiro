/**
 * The basket lines of a receipt, shared by the staff verify screen and the evidence sheet of the
 * staff panel (#85): a row opens the same lines the exit check showed, so the two screens cannot
 * drift apart. It is a view helper inside `features/staff/`, not a UI primitive (AGENTS.md §4.3).
 *
 * `ui/` owns no copy: the caller passes the line labels it read from `i18n/es-MX.ts`.
 */
import type { CartLineDto } from '@al-tiro/contracts';
import { el, formatMoney } from '../../ui';
import './receipt-lines.css';

export interface ReceiptLinesCopy {
  /** `2 × $26.50` */
  readonly unitLine: (quantity: number, price: string) => string;
  /** `500 g` */
  readonly weighed: (grams: number) => string;
}

/** The receipt lines as a list: product name on the left, quantity or weight on the right. */
export function renderReceiptLines(lines: readonly CartLineDto[], copy: ReceiptLinesCopy): HTMLElement {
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
  return list;
}
