/** Money formatting for display. Amounts arrive as integer centavos (MXN). */
const currency = new Intl.NumberFormat('es-MX', {
  style: 'currency',
  currency: 'MXN',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** `2650` → `$26.50` */
export function formatMoney(centavos: number): string {
  return currency.format(centavos / 100);
}

/** The three typographic parts of an amount, so pesos, separator and cents can be set apart. */
export interface MoneyParts {
  /** `$1,186` */
  readonly whole: string;
  /** `.` (locale decimal separator) */
  readonly separator: string;
  /** `40` */
  readonly fraction: string;
}

/** `118640` → `{ whole: '$1,186', separator: '.', fraction: '40' }` */
export function splitMoney(centavos: number): MoneyParts {
  let whole = '';
  let separator = '';
  let fraction = '';
  for (const part of currency.formatToParts(centavos / 100)) {
    if (part.type === 'decimal') separator += part.value;
    else if (part.type === 'fraction') fraction += part.value;
    else whole += part.value;
  }
  return { whole, separator, fraction };
}
