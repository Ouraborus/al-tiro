/**
 * Money formatting for display. Amounts arrive as integer centavos (MXN) and reach `Intl` as exact
 * decimal text (`"86.50"`), never as `centavos / 100` (ADR-0014). Engines that read the text as a
 * number instead (before ES2023's Intl.NumberFormat v3) show the same two decimals.
 */
const currency = new Intl.NumberFormat('es-MX', {
  style: 'currency',
  currency: 'MXN',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** `2650` → `$26.50` */
export function formatMoney(centavos: number): string {
  return currency.format(asDecimal(centavos));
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
  for (const part of currency.formatToParts(asDecimal(centavos))) {
    if (part.type === 'decimal') separator += part.value;
    else if (part.type === 'fraction') fraction += part.value;
    else whole += part.value;
  }
  return { whole, separator, fraction };
}

/**
 * Integer centavos → `"86.50"` with string operations only, read by `Intl` as an exact numeric
 * string (ES2023, `Intl.StringNumericLiteral`). Same rule as `centavosToDecimalText` in the domain,
 * which the UI layer may not import.
 */
function asDecimal(centavos: number): Intl.StringNumericLiteral {
  if (!Number.isSafeInteger(centavos)) throw new Error(`Invalid centavos ${centavos}`);
  const sign = centavos < 0 ? '-' : '';
  const digits = String(Math.abs(centavos)).padStart(3, '0');
  return `${sign}${digits.slice(0, -2)}.${digits.slice(-2)}` as Intl.StringNumericLiteral;
}
