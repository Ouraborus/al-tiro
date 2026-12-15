/**
 * The market figures the landing publishes in its "El mercado" section (#419).
 *
 * One record per figure: the visible number, its plain-language definition and its source. The
 * section builder reads only this list, so editing a value, a date or a URL here updates the page,
 * and the unit tests fail if the page drifts from it. Each figure is sourced or labelled as an
 * assumption (AGENTS.md §8); never estimate, round up or extrapolate a number.
 *
 * The authority for every value below is `docs/evidence/figure-register.md`. The CoDi account
 * total is the last one Banco de México published on its CoDi microsite (17 Nov 2025); the daily
 * SIE series runs later, but only as flows, and the press-reported 23.2 M has no official page
 * (see the register §6 and `docs/evidence/market-research-gaps.md`). Update both files together.
 *
 * Invariants checked by `landing-market.test.ts`:
 * - every `sourceUrl` is an https URL;
 * - `asOf` (the data's cut-off) and `publishedOn` (when the source was published) are real ISO
 *   dates, and the data cannot postdate its source;
 * - `status` is `verified` (matches the cited source) or `updated` (a newer official figure
 *   replaced the baseline). Record the old value in the figure register, never on the landing.
 */

/** Whether the figure matches the cited source or replaced a baseline with a newer official one. */
export type MarketFigureStatus = 'verified' | 'updated';

/** Granularity of the as-of date, so the visible phrase stays grammatical and precise. */
export type MarketAsOfPrecision = 'year' | 'month' | 'day';

export interface MarketFigure {
  /** Stable id, also exposed as `data-figure-id` on the rendered tile. */
  readonly id: string;
  /** The exact headline shown at display size (e.g. "22.1 millones", "85%"). */
  readonly value: string;
  /** Short sentence-case label; with `value` it forms the definition-list term. */
  readonly label: string;
  /** One plain-language sentence: what the figure counts and, when useful, what it does not. */
  readonly definition: string;
  /** Who published the figure, shown after "Fuente:". */
  readonly sourceName: string;
  /** Canonical https URL of the source, opened in a new tab. */
  readonly sourceUrl: string;
  /** ISO date (YYYY-MM-DD) of the data's cut-off; the as-of date shown on the tile. */
  readonly asOf: string;
  /** ISO date (YYYY-MM-DD) the source was published or last updated. */
  readonly publishedOn: string;
  /** Whether the figure matches its source or replaced a baseline with a newer official figure. */
  readonly status: MarketFigureStatus;
  /** How granular the visible as-of phrase should be. */
  readonly asOfPrecision: MarketAsOfPrecision;
}

/**
 * Reading order on the page. The four tiles are: CoDi validated accounts, CoDi enrolled merchants,
 * the cash share of small purchases and one verified retail datum (Tiendas 3B's average ticket, as
 * a public case, not a customer).
 *
 * Definitions follow the primary source's wording, not the shorthand we used before #419:
 * - "validated accounts" can generate payment requests and are linked to an enrolled device;
 * - "enrolled merchants" were signed up by a bank/developer (1,059) or develop their own CoDi
 *   integration (22), totalling 1,081; none of this measures how many businesses digitised sales;
 * - ENIF 2024 asks which payment method people report using **most frequently** by purchase
 *   amount (85% chose cash for purchases of MXN 500 or less), not the share of transactions;
 * - Tiendas 3B's MXN 94.90 is its 2025 average ticket, the small-ticket profile Al Tiro targets.
 */
export const MARKET_FIGURES: readonly MarketFigure[] = [
  {
    id: 'codi-accounts',
    value: '22.1 millones',
    label: 'Cuentas CoDi validadas',
    definition:
      'Cuentas que pueden generar mensajes de cobro y están asociadas a un dispositivo enrolado; no mide cuántas se usan.',
    sourceName: 'Banco de México, codi.org.mx',
    sourceUrl: 'https://www.codi.org.mx/secundarias/estadisticas.html',
    // 22,103,832 validated accounts at 17 Nov 2025, the last total published on the CoDi microsite.
    asOf: '2025-11-17',
    publishedOn: '2025-11-17',
    status: 'verified',
    asOfPrecision: 'day',
  },
  {
    id: 'codi-merchants',
    value: '1,081',
    label: 'Comercios inscritos en CoDi',
    definition:
      'Comercios que un banco o un tercero desarrollador inscribió, o que desarrollaron su propia integración, para aceptar CoDi; no mide cuántos negocios digitalizaron sus ventas.',
    sourceName: 'Banco de México, Informe Anual 2025',
    sourceUrl:
      'https://www.banxico.org.mx/publicaciones-y-prensa/informe-anual-sobre-las-infraestructuras-de-los-me/%7BDF8FE964-F97C-1B2D-777B-B026EF74C9CF%7D.pdf',
    // End of 2025 (Informe Anual 2025, p. 20, Cuadro 3.1: 1,059 through an institution or developer
    // + 22 merchant developers = 1,081). Report published 11 Sep 2026.
    asOf: '2025-12-31',
    publishedOn: '2026-09-11',
    status: 'verified',
    asOfPrecision: 'day',
  },
  {
    id: 'cash-small-purchases',
    value: '85%',
    label: 'Personas que usan efectivo hasta $500',
    definition:
      'Porcentaje de personas encuestadas que dijeron usar efectivo con mayor frecuencia para compras de hasta $500 en 2024.',
    sourceName: 'INEGI y CNBV, ENIF 2024',
    sourceUrl: 'https://www.cnbv.gob.mx/Inclusi%C3%B3n/Anexos%20Inclusin%20Financiera/Reporte_ENIF2024.pdf',
    // ENIF 2024, "Uso de medios de pago", p. 59 (PDF p. 63): 85% of people reported using cash most
    // frequently for purchases of MXN 500 or less; 73% for purchases above MXN 500. Results
    // presented 13 Mar 2025.
    asOf: '2024-12-31',
    publishedOn: '2025-03-13',
    status: 'verified',
    asOfPrecision: 'year',
  },
  {
    id: 'tiendas-3b-ticket',
    value: '$94.90',
    label: 'Ticket promedio de Tiendas 3B en 2025',
    definition: 'Lo que gastó en promedio una compra en Tiendas 3B durante 2025.',
    sourceName: 'Tiendas 3B (BBB Foods), reporte de resultados 2025',
    sourceUrl:
      'https://www.sec.gov/Archives/edgar/data/1978954/000119312526102363/tbbb_4q25_earnings_relea.htm',
    // Average ticket of Ps. 94.90 in 2025 (from Ps. 85.4 in 2024, +11.0%), 4Q25 & FY2025 earnings
    // release filed 11 Mar 2026. The same release reports 3,346 stores at 31 Dec 2025.
    asOf: '2025-12-31',
    publishedOn: '2026-03-11',
    status: 'verified',
    asOfPrecision: 'day',
  },
];
