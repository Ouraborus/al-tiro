/**
 * The priced basket as three term/value rows (#330, ADR-0024), shared by the cart, `/pagar`, the
 * receipt and the staff verification screen so the four screens can never disagree about what was
 * discounted or charged.
 *
 * A production deployment sends no discounts, and then this renders **only the total row it is
 * given**: a screen that does not need the breakdown keeps its previous look. The subtotal is a
 * real price, never a struck-through fake "before" price, and the discount amounts use a real
 * minus sign (U+2212), not the hyphen of a divider.
 *
 * `ui/` owns no copy: the strings arrive from the caller (`i18n/es-MX.ts`, `pricing`).
 */
import { el } from './dom';
import { formatMoney } from './format';

/** The typographic minus of an amount that is taken off: U+2212 MINUS SIGN. */
export const MINUS_SIGN = '\u2212';

/** One discount as the API sends it in every basket DTO (#330). */
export interface PriceSummaryDiscount {
  readonly code: string;
  readonly amountCentavos: number;
}

/**
 * The copy of the breakdown. It is the `pricing` namespace of `i18n/es-MX.ts`, passed whole, and
 * mirrors the demo discount, the only code the API sends today.
 */
export interface PriceSummaryCopy {
  readonly subtotal: string;
  readonly totalToPay: string;
  readonly paid: string;
  readonly discount: {
    /** The readable label of the `demo` discount. */
    readonly demo: string;
    /** How the demo explains the real prices, with the amount to pay formatted. */
    readonly demoHint: (amount: string) => string;
  };
}

export interface PriceSummaryOptions {
  /** Σ line totals: the store's real prices. */
  readonly subtotalCentavos: number;
  /** What was taken off; empty on a normal purchase. */
  readonly discounts: readonly PriceSummaryDiscount[];
  /** What is charged (to pay) or was paid (receipt). */
  readonly totalCentavos: number;
  readonly totalLabel: 'toPay' | 'paid';
  readonly copy: PriceSummaryCopy;
}

/** One id sequence per rendered summary, so `aria-describedby` never points at another hint. */
let summaryCount = 0;

const amount = (centavos: number): HTMLElement => {
  const price = el('at-price');
  price.setAttribute('centavos', String(centavos));
  return price;
};

/** One `<dt>`/`<dd>` pair; the discount rows append their hint as a second `<dd>`. */
function row(term: string, value: HTMLElement, modifier: string): HTMLElement {
  const wrapper = el('div', `at-price-summary__row ${modifier}`);
  const dd = el('dd', 'at-price-summary__value');
  dd.append(value);
  wrapper.append(el('dt', 'at-price-summary__term', term), dd);
  return wrapper;
}

/**
 * The breakdown: subtotal, one row per discount (with the hint that explains it) and the total.
 * With no discounts, only the total row is rendered.
 */
export function createPriceSummary(options: PriceSummaryOptions): HTMLElement {
  const { copy } = options;
  const summary = el('dl', 'at-price-summary');
  // A discount is always > 0 in the domain (a policy that discounts nothing returns no Discount),
  // but the UI stays defensive: `−$0.00` must never render, and an all-zero list is no discount.
  const discounts = options.discounts.filter((discount) => discount.amountCentavos > 0);

  if (discounts.length > 0) {
    summary.append(row(copy.subtotal, amount(options.subtotalCentavos), 'at-price-summary__row--subtotal'));
    summaryCount += 1;
    const summaryId = summaryCount;
    const hint = copy.discount.demoHint(formatMoney(options.totalCentavos));
    discounts.forEach((discount, index) => {
      const isDemo = discount.code === 'demo';
      const wrapper = el('div', 'at-price-summary__row at-price-summary__row--discount');
      const label = el('dt', 'at-price-summary__term', isDemo ? copy.discount.demo : discount.code);
      const value = el(
        'span',
        'at-price-summary__discount',
        `${MINUS_SIGN}${formatMoney(discount.amountCentavos)}`,
      );
      const dd = el('dd', 'at-price-summary__value');
      dd.append(value);
      // The hint is associated to its own row's amount, so a screen reader hears why it is
      // discounted when it reads what was taken off. Each row gets its own id: two discounts must
      // never share one (a duplicate id resolves to the wrong hint).
      if (isDemo) {
        const hintId = `at-price-summary-hint-${summaryId}-${index}`;
        const hintNode = el('dd', 'at-price-summary__hint', hint);
        hintNode.id = hintId;
        dd.setAttribute('aria-describedby', hintId);
        wrapper.append(label, dd, hintNode);
      } else {
        wrapper.append(label, dd);
      }
      summary.append(wrapper);
    });
  }

  summary.append(
    row(
      options.totalLabel === 'paid' ? copy.paid : copy.totalToPay,
      amount(options.totalCentavos),
      'at-price-summary__row--total',
    ),
  );
  return summary;
}
