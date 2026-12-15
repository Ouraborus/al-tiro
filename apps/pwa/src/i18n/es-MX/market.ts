/**
 * Landing "El mercado" section (#419). Every visible string here is es-MX and addresses the
 * reader as "tú" (docs/UX_WRITING.md).
 *
 * The figures themselves (value, label, definition, source, as-of and publication dates) live in
 * `apps/pwa/src/features/landing/market-figures.ts`, so a number and its source are edited in one
 * place; this file holds the section's interface copy and the phrases that wrap those dates.
 *
 * No unverifiable claim: no savings figure, no lost-sales estimate and no partner or endorsement.
 * "Lo que no medimos" states the limit of these numbers (docs/IMPACT.md §6).
 */
export const market = {
  /** Section heading; the URL anchor is #mercado. */
  title: 'El mercado',
  lede: 'Aquí ves cifras públicas del mercado mexicano, con su fuente y fecha de corte. Al Tiro no tiene relación con las cadenas, bancos ni autoridades citadas.',
  /** Visible source line, e.g. "Fuente: Banco de México, Informe Anual 2025, 2 de septiembre de 2026". */
  source: (name: string, date: string) => `Fuente: ${name}, ${date}`,
  /** Accessible hint appended to a source link that opens in a new tab. */
  opensInNewTab: 'abre en una pestaña nueva',
  /** As-of phrases by date precision: "Datos de 2024", "Datos a noviembre de 2025", "Datos al 31 de diciembre de 2025". */
  asOf: {
    year: (year: string) => `Datos de ${year}`,
    month: (monthYear: string) => `Datos a ${monthYear}`,
    day: (date: string) => `Datos al ${date}`,
  },
  /** The one-line limit of the section: what these figures do not measure. */
  notMeasured: {
    label: 'Lo que no medimos',
    text: 'No publicamos ventas perdidas en las filas, costo de manejar efectivo ni tasa de conversión.',
  },
} as const;
