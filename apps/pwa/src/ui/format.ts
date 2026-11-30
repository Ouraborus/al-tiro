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

/** `8650` → `{ whole: '$86', cents: '.50' }` for typographic emphasis on the pesos. */
export function splitMoney(centavos: number): { whole: string; cents: string } {
  let whole = '';
  let cents = '';
  for (const part of currency.formatToParts(centavos / 100)) {
    if (part.type === 'decimal' || part.type === 'fraction') cents += part.value;
    else whole += part.value;
  }
  return { whole, cents };
}
