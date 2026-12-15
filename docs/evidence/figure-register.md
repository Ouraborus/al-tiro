# Figure register — market study and verification (#419)

Every market figure Al Tiro publishes about CoDi, cash, Tiendas 3B or retail is registered here
with its definition, cut-off date, publication date, primary source and the places it is used.
The rules are AGENTS.md §8 and the issue's research instructions: numbers are sourced or labelled
as assumptions; primary sources come first; no figure is estimated, rounded up or extrapolated.
The register was built on **2026-12-15** (America/Mexico_City); every source below was opened or
re-opened on that date. Companion files: [market-research-gaps.md](market-research-gaps.md) (what
could not be verified) and [MARKET_STUDY.md](../MARKET_STUDY.md) (the study built from these rows).

## How to re-verify

Open the primary source before trusting any row. In order: (1) the CoDi microsite's platform
statistics (`codi.org.mx/secundarias/estadisticas.html`), whose summary images carry the last
published total of validated accounts and accounts with at least one payment or collection;
(2) the SIE series CF881–CF885 for the latest daily data — note that CF881 is a **flow** of newly
validated accounts since 24 May 2020, not a stock; (3) the current *Informe Anual sobre las
Infraestructuras de los Mercados Financieros* for enrolled merchants, developers, SPEI
participants, government entities and active accounts; (4) the *Informe Anual … LTOSF* and the
quarterly reports for any newer CoDi total; (5) ENIF for the cash share; (6) the latest Tiendas 3B
earnings release on SEC EDGAR and the latest Walmex quarterly report. When a number changes,
update `apps/pwa/src/features/landing/market-figures.ts`, `docs/IMPACT.md`,
`docs/submission/descripcion.md`, `docs/EVALUATION_MAP.md`, `docs/MARKET_STUDY.md` and both
READMEs in the same change, re-run the landing unit tests (they fail if the page drifts from the
module), and record the old → new value in the commit message. `17/11/2025`-style dates in this
file are data cut-offs; **as-of** and **published** are separate columns on purpose.

## Status legend

`verified` — opened in the primary source and matches. `updated` — a newer official figure
replaced a baseline. `corrected` — the value was right but our definition, wording or source
attribution was wrong. `unverifiable` — no primary source (press-only or a page that does not
open); kept only with its press attribution and flagged in the gaps file. `drop` — cannot be
backed as a figure and is not published.

---

## 1. CoDi accounts, operations and enrolment

| ID | Figure | Value | Definition (one sentence) | As-of | Published | Primary source (URL + page) | Secondary source | Opened on | Status | Used in (file:line) |
|---|---|---|---|---|---|---|---|---|---|---|
| A1 | Cuentas CoDi validadas | **22,103,832** (published as **22.1 millones**) | Cuentas que pueden generar mensajes de cobro y que están asociadas a un dispositivo enrolado. | 2025-11-17 | 2025-11-17 (image updated; page has no separate publication date) | Banco de México, codi.org.mx «Estadísticas de la plataforma», image `cuentasValidadas1.jpg` ("Total de cuentas validadas* al 17/11/2025: 22,103,832"): https://www.codi.org.mx/secundarias/estadisticas.html · https://www.banxico.org.mx/multimedia/cuentasValidadas1.jpg | El Economista 28 Sep 2026; La Jornada 30 Sep 2026 | 2026-12-15 | verified (value unchanged; attribution corrected: the figure is from codi.org.mx, not from the Informe Anual) | `docs/IMPACT.md`:35,161,209,224; `docs/MARKET_STUDY.md`:14,19,94; `docs/submission/descripcion.md`:13,56; `docs/EVALUATION_MAP.md`:28; `README.md`:125; `README.es.md`:130; `market-research-gaps.md`:11,27,39,49,54; `market-figures.ts`:31,67,73; `landing-market.test.ts`:40,195; `e2e/landing.spec.ts`:594 |
| A2 | Cuentas con al menos un pago | 2,533,596 (shown as 2.534 M) | Cuentas que han realizado al menos un pago. | 2025-11-17 | 2025-11-17 | codi.org.mx image `cuentasValidadas2.jpg` ("Cuentas que han realizado al menos un pago: 2.534M", "Información actualizada al 17 de noviembre del 2025"): https://www.banxico.org.mx/multimedia/cuentasValidadas2.jpg; SIE CF882 row 12 at 17/11/2025 = 2,533,596 | — | 2026-12-15 | verified | `docs/IMPACT.md`:162,164,209; `docs/MARKET_STUDY.md`:34,35 |
| A3 | Cuentas con al menos un cobro | 1,094,521 | Cuentas que han realizado al menos un cobro. | 2025-11-17 | 2025-11-17 | codi.org.mx image `cuentasValidadas2.jpg`; SIE CF882 row 13 at 17/11/2025 = 1,094,521 | — | 2026-12-15 | verified | `docs/IMPACT.md`:163,210; `docs/MARKET_STUDY.md`:35 |
| A4 | Operaciones desde el lanzamiento | **18,653,982** (published as **18.6 millones**) | Operaciones realizadas a través de CoDi del 30/09/2019 al 17/11/2025. | 2025-11-17 | 2025-11-17 | codi.org.mx image `operacionesParticpante.jpg` ("Del 30/09/19 al 17/11/25 · Total 18,653,982 operaciones"): https://www.banxico.org.mx/multimedia/operacionesParticpante.jpg | El Economista 28 Sep 2026 | 2026-12-15 | verified (attribution corrected as A1) | `docs/IMPACT.md`:35,36,210,225; `docs/MARKET_STUDY.md`:15 |
| A5 | Monto operado desde el lanzamiento | MXN 17,447.3 millones | Monto operado a través de CoDi del 30/09/2019 al 17/11/2025. | 2025-11-17 | 2025-11-17 | codi.org.mx image `montoParticipante.jpg` ("Del 30/09/19 al 17/11/25 · Total 17,447.3 millones de pesos"): https://www.banxico.org.mx/multimedia/montoParticipante.jpg | El Economista 12 Apr 2026 ("> MXN 17,400 M") | 2026-12-15 | verified | `docs/IMPACT.md`:210; `docs/MARKET_STUDY.md`:16 |
| A6 | Operaciones CoDi en 2025 | **4.4 millones** (4,354.9 mil) | Número de operaciones realizadas a través de CoDi durante 2025. | 2025-12-31 | 2026-09-11 | Banco de México, *Informe Anual sobre las Infraestructuras de los Mercados Financieros 2025*, p. 18 (4.4 million) and p. 89, Cuadro A8 (4,354.9 miles); also *Informe anual 2025 LTOSF*, p. 71 (4.4 millones): https://www.banxico.org.mx/publicaciones-y-prensa/informe-anual-sobre-las-infraestructuras-de-los-me/%7BDF8FE964-F97C-1B2D-777B-B026EF74C9CF%7D.pdf · https://www.banxico.org.mx/publicaciones-y-prensa/informes-anuales-de-cumplimiento-de-la-ley-para-la/%7B948BBDB3-6938-D96C-B715-4C7BA2B313A0%7D.pdf | El Economista 28 Sep 2026 | 2026-12-15 | verified | `docs/IMPACT.md`:37,201,202,225; `market-research-gaps.md`:179 |
| A7 | Monto CoDi en 2025 | MXN 3,943.1 millones (pesos constantes de 2025) | Monto operado a través de CoDi en 2025, en millones de pesos constantes de 2025. | 2025-12-31 | 2026-09-11 | *Informe Anual 2025*, p. 89, Cuadro A8 (3,943.1); *Informe anual 2025 LTOSF*, p. 71 ("3.9 miles de millones de pesos reales") | — | 2026-12-15 | verified | register only; not used in published docs or tests (the 2025 amount is in the annual report, p. 89) |
| A8 | Comercios inscritos en CoDi | **1,081** | Comercios enrolados en CoDi al cierre de 2025: 1,059 a través de una institución financiera o un tercer desarrollador más 22 comercios desarrolladores. | 2025-12-31 | 2026-09-11 | *Informe Anual 2025*, p. 20, Cuadro 3.1 | El Economista 28 Sep 2026; Mexico Business News 28 Sep 2026; La Jornada 30 Sep 2026 | 2026-12-15 | verified | `docs/IMPACT.md`:38,203,226; `docs/MARKET_STUDY.md`:23,37,105; `docs/submission/descripcion.md`:14,57; `docs/EVALUATION_MAP.md`:28; `README.md`:126; `README.es.md`:131; `market-research-gaps.md`:60,70,76,142,207; `market-figures.ts`:59,81,89; `landing-market.test.ts`:40; `e2e/landing.spec.ts`:600 |
| A9 | Comercios vía institución o desarrollador | 1,059 | Comercios enrolados a través de una institución financiera o un tercer desarrollador. | 2025-12-31 | 2026-09-11 | *Informe Anual 2025*, p. 20, Cuadro 3.1 | — | 2026-12-15 | verified | `docs/IMPACT.md`:203; `docs/MARKET_STUDY.md`:24; `market-research-gaps.md`:61; `market-figures.ts`:58,88 |
| A10 | Comercios desarrolladores | 22 | Comercios que desarrollan su propia integración de CoDi. | 2025-12-31 | 2026-09-11 | *Informe Anual 2025*, p. 20, Cuadro 3.1 | — | 2026-12-15 | verified | `docs/IMPACT.md`:203; `market-research-gaps.md`:61; `market-figures.ts`:89 |
| A11 | Terceros desarrolladores | 56 | Terceros desarrolladores que proveen la funcionalidad CoDi a comercios al cierre de 2025. | 2025-12-31 | 2026-09-11 | *Informe Anual 2025*, p. 20 | El Economista 28 Sep 2026 | 2026-12-15 | verified | `docs/IMPACT.md`:38,202,226; `docs/MARKET_STUDY.md`:25; `market-research-gaps.md`:62 |
| A12 | Participantes del SPEI que ofrecen CoDi | 32 | Participantes del SPEI que ofrecían el servicio CoDi a sus usuarios al cierre de 2025 (cuatro no lo ofrecían por actualizaciones tecnológicas, nota 5). | 2025-12-31 | 2026-09-11 | *Informe Anual 2025*, p. 20 | El Economista 28 Sep 2026 | 2026-12-15 | verified | `docs/IMPACT.md`:38,202; `docs/MARKET_STUDY.md`:25; `market-research-gaps.md`:62 |
| A13 | Entidades gubernamentales que implementaron CoDi | 86 | Entidades gubernamentales que implementaron CoDi al cierre de 2025: 52 municipales, 28 estatales y 6 federales. | 2025-12-31 | 2026-09-11 | *Informe Anual 2025*, p. 20, Cuadro 3.2 | El Economista 28 Sep 2026 | 2026-12-15 | verified | `docs/IMPACT.md`:39,144,204; `docs/MARKET_STUDY.md`:26; `market-research-gaps.md`:62 |
| A14 | Cuentas activas en 4T2025 | 279.4 mil | Cuentas validadas que participaron en al menos una operación (pago o cobro) durante el 4T2025; 88.2% eran exclusivamente pagadoras. | 2025-12-31 | 2026-09-11 | *Informe Anual 2025*, p. 19 and p. 89, Cuadro A10 | — | 2026-12-15 | verified | `docs/IMPACT.md`:164,204; `docs/MARKET_STUDY.md`:36 |
| A15 | Cuentas beneficiarias que son comercios o gobierno | 0.5% | Proporción de las cuentas beneficiarias que corresponden a comercios y entidades gubernamentales. | 2025-12-31 | 2026-09-11 | *Informe Anual 2025*, p. 20 | — | 2026-12-15 | verified | `docs/IMPACT.md`:205; `docs/MARKET_STUDY.md`:27 |
| A16 | Operaciones dirigidas a comercios y gobierno | 86.2% (83.5% a comercios) | Porcentaje de las operaciones de 2025 dirigidas a comercios y entidades gubernamentales; dentro de ese bloque, 83.5% del volumen total se destinó a comercios. | 2025-12-31 | 2026-09-11 | *Informe Anual 2025*, p. 20 | — | 2026-12-15 | verified | `docs/MARKET_STUDY.md`:28 |
| A17 | Desarrolladores y comercios en la tabla de avances | 71 desarrolladores; 16 "Comercios" | Entidades listadas en las tablas de certificación de la página de avances de Banxico (terceros desarrolladores y comercios), no un conteo de comercios enrolados. | 2026-07-10 | 2026-07-10 (page last update) | Banco de México, «Avances detallados de las instituciones financieras en la implantación de CoDi», table 2 PDF: https://www.banxico.org.mx/sistemas-de-pago/codi-avances-banco-mexico.html · https://www.banxico.org.mx/sistemas-de-pago/d/%7B9E07906A-7E80-12CD-4904-A2A252204495%7D.pdf | — | 2026-12-15 | verified (as a certification table; **not** an enrolled-merchant count) | Register and gaps only; not used in docs |
| A18 | Cuentas validadas registradas desde el inicio de la serie SIE | 21,095,709 | Cuentas validadas entre el 24/05/2020 y el 02/12/2026 (flujos diarios acumulados; excluye las cuentas validadas antes del 24/05/2020). | 2026-12-02 | 2026-12-02 (latest observation; XLSX exported 2026-12-15) | Banco de México, SIE, Cuadro CF881 «Cuentas validadas», fila «Total de cuentas validadas»: https://www.banxico.org.mx/SieInternet/consultarDirectorioInternetAction.do?sector=21&accion=consultarCuadro&idCuadro=CF881&locale=es | — | 2026-12-15 | verified (flows only; not the published total) | `docs/IMPACT.md`:214; `docs/MARKET_STUDY.md`:18; `market-research-gaps.md`:15,25 |
| A19 | Cuentas con al menos un pago / un cobro (SIE) | 2,980,205 / 1,151,065 | Cuentas que han realizado al menos un pago / al menos un cobro al 02/12/2026. | 2026-12-02 | 2026-12-02 | SIE, Cuadro CF882, filas 12–13: https://www.banxico.org.mx/SieInternet/consultarDirectorioInternetAction.do?sector=21&accion=consultarCuadro&idCuadro=CF882&locale=es | — | 2026-12-15 | verified | `docs/IMPACT.md`:215; `docs/MARKET_STUDY.md`:20 |
| A20 | Operaciones CoDi desde el inicio de la serie SIE | 22,738,595 | Operaciones realizadas a través de CoDi del 24/05/2020 al 02/12/2026 (flujos diarios acumulados). | 2026-12-02 | 2026-12-02 | SIE, Cuadro CF884 «Operaciones realizadas a través de CoDi», fila 12: https://www.banxico.org.mx/SieInternet/consultarDirectorioInternetAction.do?sector=21&accion=consultarCuadro&idCuadro=CF884&locale=es | — | 2026-12-15 | verified (flows only) | `docs/IMPACT.md`:216; `docs/MARKET_STUDY.md`:17 |
| A21 | Monto CoDi desde el inicio de la serie SIE | MXN 21,401,856,272 | Monto procesado a través de CoDi del 24/05/2020 al 02/12/2026 (flujos diarios acumulados, pesos). | 2026-12-02 | 2026-12-02 | SIE, Cuadro CF885 «Monto procesado a través de CoDi», fila 12: https://www.banxico.org.mx/SieInternet/consultarDirectorioInternetAction.do?sector=21&accion=consultarCuadro&idCuadro=CF885&locale=es | — | 2026-12-15 | verified (flows only) | `docs/IMPACT.md`:216; `docs/MARKET_STUDY.md`:18 |
| A22 | Dispositivos móviles enrolados en CoDi | 24,644,945 Android; 11,239,999 iOS | Dispositivos móviles de los participantes enrolados en CoDi al 02/12/2026 (stock). | 2026-12-02 | 2026-12-02 | SIE, Cuadro CF883, filas 12 and 58: https://www.banxico.org.mx/SieInternet/consultarDirectorioInternetAction.do?sector=21&accion=consultarCuadro&idCuadro=CF883&locale=es | — | 2026-12-15 | verified | Register only; not used in docs |
| A23 | Cuentas validadas (lead de prensa, 2026) | **23.2 millones** (not published) | Total de cuentas validadas al 27/07/2026 según datos de Banxico citados por prensa; no hay página oficial que publique ese total. | 2026-07-27 | 2026-09-28 | No primary page found. Secondary: Mexico Business News 28 Sep 2026 (https://mexicobusiness.news/es/finance/news/codi-232-millones-de-cuentas-37-bajo-meta-2026); El Sol de México 8 Oct 2026 (https://oem.com.mx/elsoldemexico/finanzas/pagos-con-codi-no-convencen-a-la-poblacion-mexicana-32273494) | El Economista 28 Sep 2026 and others cite 22.1 M at Nov 2025 | 2026-12-15 | unverifiable (no primary publication); **not published**; see conflicts §6 and gaps | register §6; `docs/IMPACT.md`; `docs/evidence/market-research-gaps.md` §1; `docs/MARKET_STUDY.md` §1 (as lead, not published) |
| A24 | Cuentas validadas "primeros siete meses de 2026" (lead) | 20.6 millones (discarded as a total) | Suma de los flujos diarios de CF881 del 24/05/2020 al 31/07/2026; excluye las cuentas validadas antes del 24/05/2020, por lo que no es el total desde el lanzamiento. | 2026-07-31 | 2026-08-10 / 2026-08-11 | SIE CF881 (sum to 31/07/2026 = 20,642,674) | Milenio 10 Aug 2026 (https://www.milenio.com/negocios/pleito-tiendas-3b-impulsa-codi-cuentas-crecen-12-8); Ecosistema Startup 11 Aug 2026 (https://ecosistemastartup.com/codi-crece-12-8-con-20-6m-cuentas-leccion-de-tiendas-3b-para-tu-startup/) | 2026-12-15 | drop (as a total); explained in conflicts §6 | register §6; `docs/evidence/market-research-gaps.md` §1 (as discarded lead) |
| A25 | Cuentas validadas (lead de prensa, 2025) | 21.79 millones (superseded) | Cuentas validadas a septiembre de 2025; la suma SIE + cuentas previas a la serie da 21.88 millones al 30/09/2025, coherente con 21.79–21.8. | 2025-09-30 | 2025-09-30 | No primary page; SIE CF881 + opening balance gives 21,884,617 (see conflicts §6) | La Razón 30 Sep 2025 (https://www.razon.com.mx/negocios/2025/09/30/acusan-falta-de-promocion-y-voluntad-en-impulso-de-codi/) | 2026-12-15 | unverifiable (superseded by A1 at 17/11/2025); not published | register §6; `docs/evidence/market-research-gaps.md` §1 (as discarded lead) |
| A26 | Cuentas con al menos un pago (lead de prensa, 2025) | 2.47 millones (superseded) | Cuentas que habían realizado al menos un pago a septiembre de 2025; CF882 da 2,485,923 al 30/09/2025. | 2025-09-30 | 2025-09-30 | SIE CF882 row 12 at 30/09/2025 = 2,485,923 | La Razón 30 Sep 2025 | 2026-12-15 | unverifiable (superseded by A2 at 17/11/2025); not published | register §6; `docs/evidence/market-research-gaps.md` §1 (as discarded lead) |

**Notes on §1.** (1) A1–A5 are direct readings of the official summary images on the CoDi
microsite, published by Banco de México and updated on 17 November 2025; the 22.1 M and 18.6 M
figures are not in the Informe Anual. (2) A6–A16 come from the printed pages of the 2025 annual
report (PDF pages 29 and 98): 32 participants, 56 developers, 1,081 merchants, 1,059 + 22, 86
government entities, 4.4 M operations, 279.4 K active accounts, 0.5% and 86.2%/83.5%. (3) The SIE
series CF881–CF885 are the official daily data, but CF881, CF884 and CF885 are flows and CF882
and CF883 are stocks; the SIE series starts on 24 May 2020 and excludes earlier validated
accounts, so its flows must not be presented as a since-launch total without explaining the
opening balance (see conflicts §6). (4) The *Informe Anual 2025 LTOSF* (submitted to Congress on
14 September 2026, PDF dated 9 September 2026) repeats 4.4 M operations and MXN 3.9 B for 2025 on
p. 71; it publishes **no** accounts or merchants totals. (5) The 2026 Informes Trimestrales (1T26
published 27 May 2026, 2T26 26 Aug 2026, 3T26 26 Nov 2026; full texts 130, 129 and 131 pages)
contain no mention of CoDi, and the «Avances» page tables (10 July 2026) are certification lists,
not enrolment counts. (6) In the Avances table 1 there are 38 institutions (33 mandatory + 5
voluntary); table 2 lists 71 third-party developers and 16 "Comercios". Those are not comparable
to A8/A11 and were not used to replace them.

---

## 2. Cash and the small purchase (ENIF 2024)

| ID | Figure | Value | Definition (one sentence) | As-of | Published | Primary source (URL + page) | Secondary source | Opened on | Status | Used in (file:line) |
|---|---|---|---|---|---|---|---|---|---|---|
| E1 | Cash as the most frequent payment method (≤ MXN 500) | **85%** | Porcentaje de personas encuestadas que reportaron usar efectivo con mayor frecuencia para compras de MXN 500 o menos. | 2024 (survey year) | 2025-03-13 | INEGI and CNBV, *ENIF 2024: Reporte de resultados*, "Uso de medios de pago", p. 59 (PDF p. 63): "Para transacciones de 500 pesos o menos, el 85% de las personas reportaron utilizarlo con mayor frecuencia." https://www.cnbv.gob.mx/Inclusi%C3%B3n/Anexos%20Inclusin%20Financiera/Reporte_ENIF2024.pdf · results presented 13 Mar 2025: https://www.gob.mx/cnbv/articulos/cnbv-y-el-inegi-presentan-los-resultados-de-la-encuesta-nacional-de-inclusion-financiera-2024 | — | 2026-12-15 | **corrected** (value verified; wording corrected: ENIF asks for each person's most frequent payment method by purchase band, not the share of transactions; we used to say "85% of purchases") | `docs/IMPACT.md`:27,90,196; `docs/MARKET_STUDY.md`:50,51,52,64; `docs/submission/descripcion.md`:12; `docs/EVALUATION_MAP.md`:28; `README.md`:127; `README.es.md`:132; `market-research-gaps.md`:93,96; `market-figures.ts`:31,61,97,103; `e2e/landing.spec.ts`:606 |
| E2 | Cash as the most frequent payment method (> MXN 500) | 73% | Porcentaje de personas encuestadas que reportaron usar efectivo con mayor frecuencia para compras de más de MXN 500. | 2024 (survey year) | 2025-03-13 | Same ENIF 2024 PDF, p. 59: "Para compras de más de 500 pesos, el uso del efectivo también sigue siendo dominante (73%)." | — | 2026-12-15 | verified | `docs/IMPACT.md`:28,197; `docs/MARKET_STUDY.md`:50; `market-figures.ts`:104 |
| E3 | Purchase threshold | MXN 500 | Umbral de monto de compra con el que la ENIF reporta la participación del efectivo. | 2024 (survey year) | 2025-03-13 | Same ENIF 2024 PDF, p. 59 | — | 2026-12-15 | verified | `docs/IMPACT.md`:28,29,90,197,198; `docs/MARKET_STUDY.md`:50,64; `docs/submission/descripcion.md`:12; `docs/EVALUATION_MAP.md`:28; `README.md`:127; `README.es.md`:132; `market-research-gaps.md`:93; `market-figures.ts`:61,98,100,104 |

**Note on E1.** The report's own table title is "Uso de medios de pago" and the question asks
which payment method people report using most frequently by purchase amount. The headline
"85% of people surveyed use cash most frequently for purchases of MXN 500 or less" is the
defensible phrasing; "85% of purchases are paid in cash" would overstate what the survey measures.

---

## 3. Tiendas 3B (public record; FY2025 and newer)

| ID | Figure | Value | Definition (one sentence) | As-of | Published | Primary source (URL + page) | Secondary source | Opened on | Status | Used in (file:line) |
|---|---|---|---|---|---|---|---|---|---|---|
| T1 | Tiendas 3B stores | 3,346 | Tiendas operadas por Tiendas 3B al cierre de 2025. | 2025-12-31 | 2026-03-11 | Tiendas 3B (BBB Foods Inc.), *4Q25 and Full Year 2025 Earnings Release*, "Opened 184 net new stores during the quarter, reaching 3,346 units as of December 31, 2025": https://www.sec.gov/Archives/edgar/data/1978954/000119312526102363/tbbb_4q25_earnings_relea.htm | Merca2.0 31 Mar 2026 | 2026-12-15 | verified | `docs/IMPACT.md`:110,230; `docs/MARKET_STUDY.md`:55; `market-research-gaps.md`:197; `market-figures.ts`:120 |
| T2 | Net new stores in 2025 | +574 (+21%) | Aperturas netas de tiendas en 2025 y su crecimiento frente a 2024. | 2025-12-31 | 2026-03-11 | Same 4Q25 release ("Opened 574 net new stores during 2025, a 21% expansion compared to 2024"); arithmetic: 574 / (3,346 − 574) = 20.7%, so +21% is right | Merca2.0 31 Mar 2026 | 2026-12-15 | verified | `docs/IMPACT.md`:110,230 |
| T3 | Total revenue 2025 | MXN 78,153 million (+36.1%) | Ingresos totales de Tiendas 3B en 2025 y su crecimiento anual. | 2025-12-31 | 2026-03-11 | Same 4Q25 release ("Ps. 78,153 million in total revenue for the full year… 36.1% total revenue growth") | Merca2.0 31 Mar 2026 | 2026-12-15 | verified | `docs/IMPACT.md`:111,230 |
| T4 | Transactions 2025 | 825 million (+23.0%) | Número de transacciones de Tiendas 3B en 2025 (671 million in 2024) y su crecimiento. | 2025-12-31 | 2026-03-11 | Same 4Q25 release ("825 million from 671 million in 2024"; +23.0%) | — | 2026-12-15 | verified | `docs/IMPACT.md`:112,124,230; `docs/MARKET_STUDY.md`:55 |
| T5 | Average ticket 2025 | **MXN 94.90** (+11.0%) | Ticket promedio de una compra en Tiendas 3B en 2025 (MXN 85.4 in 2024). | 2025-12-31 | 2026-03-11 | Same 4Q25 release ("from Ps. 85.4 to Ps. 94.9, a gain of 11.0%") | Merca2.0 31 Mar 2026 | 2026-12-15 | verified | `docs/IMPACT.md`:84,91,113,124,231,237; `docs/MARKET_STUDY.md`:56,63,109; `README.md`:128; `README.es.md`:133; `market-figures.ts`:62,113,119; `landing-market.test.ts`:40; `e2e/landing.spec.ts`:612 |
| T6 | Private-label share | 58.2% | Participación de las marcas propias en las ventas/ingresos de Tiendas 3B en 2025 (53.6% in 2024); el release narrative dice "58.2% of revenues" y su tabla de métricas etiqueta la fila "(% of Sales of Merchandise)". | 2025-12-31 | 2026-03-11 | Same 4Q25 release (narrative: "private label penetration increased to 58.2% of revenues in 2025"; metrics table: "% of Sales of Merchandise") | — | 2026-12-15 | verified (both labels come from the same release; we quote the narrative "of revenues" and note the table label) | `docs/IMPACT.md`:114,231; `docs/EVALUATION_MAP.md`:30 |
| T7 | Payment-terminal termination and write-off | MXN 230 million | Cuenta por cobrar dada de baja en 4T25 al terminar la relación con el proveedor de terminales de pago, que la empresa persigue legalmente; el procesamiento migró a uno de los tres mayores bancos de México. | 2025-12-31 | 2026-03-11 | Same 4Q25 release, Additional Disclosures (one-time account receivable write-off of Ps. 230 million; migrated to terminals of one of the top three banks) | Bloomberg Línea 13 Aug 2026 | 2026-12-15 | verified | `docs/IMPACT.md`:94,115,232; `docs/MARKET_STUDY.md`:58 |
| T8 | Cash-and-CoDi-only pilot | Some stores (not disclosed) | Algunas sucursales dejaron de aceptar tarjetas y reciben solo efectivo y CoDi; el CEO dijo que "es solo una prueba" que no se ampliará masivamente. | 2026-08-13 | 2026-08-13 | No company release found. Press: Bloomberg Línea 13 Aug 2026 ("la prueba… en algunas sucursales… no se aplicará de forma masiva"; "Es solo una prueba y eso no implica que vayamos a ampliarla", CEO Anthony Hatoum): https://www.bloomberglinea.com/latinoamerica/mexico/tiendas-3b-hasta-donde-ira-la-prueba-de-aceptar-solo-pagos-con-qr-y-efectivo/ | El Economista 10 Aug 2026 (https://www.eleconomista.com.mx/finanzaspersonales/tiendas-3b-elimina-pagos-tarjeta-apostar-codi-20260810-827478.html) | 2026-12-15 | unverifiable (primary; press-only) — kept as press, flagged in gaps | `docs/IMPACT.md`:20,94,95,116,178,242,246; `docs/MARKET_STUDY.md`:59,60; `docs/EVALUATION_MAP.md`:30,108; `market-research-gaps.md`:122,124,134,210 |
| T9 | Stores at 30 September 2026 | 3,765 | Tiendas operadas por Tiendas 3B al 30 de septiembre de 2026. | 2026-09-30 | 2026-11-02 | Tiendas 3B, 6-K for 3Q26, filed 2 Nov 2026 ("reaching 3,765 stores as of September 30, 2026"), accession 0001193125-26-443746: https://www.sec.gov/Archives/edgar/data/1978954/000119312526443746/6k_tbbb_3q26_earnings_re.htm | — | 2026-12-15 | verified (newer; not used in the FY2025 table) | `docs/IMPACT.md`:119,234; `docs/MARKET_STUDY.md`:60; `market-research-gaps.md`:196 |

---

## 4. Other retail and venue facts

| ID | Figure | Value | Definition (one sentence) | As-of | Published | Primary source (URL + page) | Secondary source | Opened on | Status | Used in (file:line) |
|---|---|---|---|---|---|---|---|---|---|---|
| W1 | Walmex store counts in Mexico, 2Q26 | 2,733 Bodega Aurrera; 338 Walmart Supercenter; 104 Walmart Express; 176 Sam's Club; total **3,351** | Unidades de cada formato en México al cierre de junio de 2026; la suma 2,733 + 338 + 104 + 176 = 3,351. | 2026-06-30 | 2026-07-22 | Walmart de México y Centroamérica, *Reporte de Resultados 2T26*, p. 6 ("Al cierre de junio 2026, operaba 4,305 unidades comerciales"; "Total México 3,351"): https://files.walmex.mx/upload/files/2026/ES/Trimestral/2T26/Walmex%20Reporte%20de%20Resultados%202T26.pdf | Merca2.0 22 Sep 2026 (same counts); BMV 2T26 filing p. 76 | 2026-12-15 | verified (source upgraded from press to the company report) | `docs/IMPACT.md`:140,256,257; `docs/MARKET_STUDY.md`:72,73 |
| W2 | Walmex store counts in Mexico, 3Q26 | 3,389 in Mexico; 4,346 including Central America | Unidades comerciales al cierre de septiembre de 2026. | 2026-09-30 | 2026-10-27 | Walmex, *Reporte de Resultados 3T26*, p. 5: https://files.walmex.mx/upload/files/2026/ES/Trimestral/3T26/Walmex%203T26%20Reporte%20de%20Resultados.pdf | — | 2026-12-15 | verified (newer; not used in docs) | `docs/IMPACT.md`:258; `docs/MARKET_STUDY.md`:75; `market-research-gaps.md`:199 |
| W3 | Bodega Aurrera self-checkout start | 2021 | Año en que las cajas de autocobro comenzaron a llegar a Bodega Aurrera. | 2021 | 2026-09-22 | No company release found. Press: Merca2.0 22 Sep 2026 ("Las cajas de autocobro comenzaron a llegar a establecimientos de Bodega Aurrera en 2021"): https://www.merca20.com/mientras-bodega-aurrera-y-walmart-apuestan-por-cajas-de-autopago-en-sams-los-socios-pueden-comprar-desde-su-celular-sin-filas-ni-cajas-gracias-a-scan-go/ | — | 2026-12-15 | unverifiable (press-only) — flagged in gaps | `docs/IMPACT.md`:140,143,262,263; `docs/MARKET_STUDY.md`:74; `market-research-gaps.md`:112,114,115 |
| W4 | Sam's Club Scan & Go launch in Mexico | 15 July 2021 | Fecha de presentación en México de Scan & Go, que permite a los socios escanear y pagar desde la app. | 2021-07-15 | 2026-09-22 | No company release found. Press: Merca2.0 22 Sep 2026 ("El servicio fue presentado en México el 15 de julio de 2021… 165 clubes"): same URL as W3 | — | 2026-12-15 | unverifiable (press-only) — flagged in gaps | `docs/IMPACT.md`:143,263; `docs/MARKET_STUDY.md`:74; `market-research-gaps.md`:112,115,210 |
| I1 | ITESM self-checkout survey | 71% speed; 53% fewer lines | Porcentaje de adoptantes activos de cajas de autocobro que señalan la rapidez / la existencia de menos filas como razón de uso (n = 323; 77% adoptantes activos, 8% inactivos, 15% no adoptantes). | 2025-06 | 2025-06-05 (PDF creation; report dated June 2025) | ITESM, Centro de Comercio Detallista, *Cajas de autocobro: beneficios y casos*, pp. 8–9 (PDF pp. 8–9): https://centrocomerciodetallista.tec.mx/sites/g/files/vgjovo1571/files/Autopago.pdf | — | 2026-12-15 | verified (small non-probability study; not a national estimate) | `docs/IMPACT.md`:141,267,268; `docs/MARKET_STUDY.md`:76,77 |
| S1 | SOTI retail survey, Mexico | 91% speed; 68% tech inclination | Porcentaje de encuestados en México que dicen que encontrar el producto y hacer una compra rápida es importante al decidir cómo comprar en tienda / que están más inclinados a comprar en tiendas que usan tecnología para mejorar la experiencia presencial (n = 1,000 en México; 12,000 en 10 países). | 2025 | 2025-01-10 (PDF creation; 2025 report) | SOTI, *2025 retail report: The rise of social commerce*, p. 3 (methodology), p. 13 (91%) and p. 17 (68%): https://soti.net/media/zb0l3zm2/soti-industry-report-the-rise-of-social-commerce-turning-tech-driven-browers-into-influenced-buyers-a4-web.pdf | — | 2026-12-15 | verified (10-country consumer survey) | `docs/IMPACT.md`:76,77,79,270,271,272; `docs/MARKET_STUDY.md`:80,82 |
| O1 | Oxxo self-checkout and queue claims | 18 registers; "second register rarely opens" | Queja más común sobre el cobro en Oxxo (largas filas y una sola caja abierta) y una sucursal con 18 cajas que sigue haciendo fila; self-checkout en Oxxo. | 2025-06-24 / 2025-01-16 | 2025-06-24 / 2025-01-16 | No Oxxo/FEMSA release found. Press: Merca2.0 24 Jun 2025 (https://www.merca20.com/el-oxxo-mas-productivo-tiene-hasta-18-cajas-pero-sigue-lleno/) and 16 Jan 2025 (https://www.merca20.com/consumidores-celebran-la-llegada-del-autocobro-en-oxxo/) | — | 2026-12-15 | unverifiable (press-only; rests on shopper videos) — flagged in gaps | `docs/IMPACT.md`:70,71,72,74,142,249,250,252,253; `docs/MARKET_STUDY.md`:84,117; `market-research-gaps.md`:100,102,103,105,107,108,210 |
| B1 | Estadio Banorte cashless payments | Cashless payment systems and mobile points of sale | El estadio instaló sistemas de pago sin efectivo y puntos de venta móviles para agilizar alimentos y bebidas. | 2025-11-24 | 2025-11-24 | Estadio Banorte, *Más alimentos y bebida: descubre las nuevas áreas*: https://www.estadiobanorte.com.mx/noticias/mas-alimentos-mas-bebida-descubre-las-nuevas-areas | — | 2026-12-15 | verified (venue's own announcement; not independent evidence of results) | `docs/IMPACT.md`:145,274 |

---

## 5. Arithmetic and derived checks

| ID | Check | Result | Verdict | Used in (file:line) |
|---|---|---|---|---|
| X1 | One lost basket a day at the 3B average ticket | 365 × MXN 94.90 = **MXN 34,638.50**; "about MXN 34,600" is a fair rounding | verified (illustrative arithmetic, explicitly **not** a claim) | `docs/IMPACT.md`:84; `docs/MARKET_STUDY.md`:109 |
| X2 | Walmex 2Q26 Mexico store total | 2,733 + 338 + 104 + 176 = **3,351** | verified | `docs/IMPACT.md` §5, §8 |
| X3 | 3B net store growth | 3,346 − 574 = 2,772; 574 / 2,772 = 20.7% → **+21%** | verified | `docs/IMPACT.md` §4, §8 |
| X4 | CoDi merchant split | 1,059 + 22 = **1,081** | verified | `docs/IMPACT.md` §8; register A8–A10 |
| X5 | CoDi accounts total vs SIE flows | 22,103,832 (17 Nov 2025) − 19,419,124 (CF881 sum to 17 Nov 2025) = **2,684,708** accounts validated before 24 May 2020 | derived and cross-checked; see conflicts §6 | gaps |
| X6 | CoDi cumulative total at 2 Dec 2026 (derived) | 21,095,709 + 2,684,708 = **23,780,417** (≈23.8 M); at 27 Jul 2026: 23,301,609 | derived, **not published**; no official page states it | gaps |
| X7 | CoDi operations and amount since launch vs SIE | 18,653,982 − 18,231,239 = 422,743 operations before 24 May 2020; MXN 17,447.3 M − 17,100.4 M = MXN 346.9 M; both consistent with MBN's 27 Jul 2026 figures (21.5 M ops, MXN 20.263 B) | derived and cross-checked | gaps |
| X8 | Subscription price | MXN 499/month (Sucursal) and MXN 199/month (Tiendita) | **assumption** (proposal), not a market figure; out of the market study | `docs/BUSINESS_MODEL.md` |

---

## 6. Conflicts and how we resolved them

**22.1 M vs 23.2 M vs 20.6 M vs 21.79 M validated accounts.** These count different things or
different dates:

- **22.1 M (published)** is the direct official total on the CoDi microsite: **22,103,832 at
  17 November 2025** (A1), by Banco de México. It is the last total published there. El
  Economista (28 Sep 2026) and La Jornada (30 Sep 2026) cite it as the latest codi.org.mx figure.
  We publish **22.1 M at 17 Nov 2025**, now sourced to codi.org.mx instead of the newspaper.
- **23.2 M (not published)** is a press figure from Banxico data through **27 July 2026** (Mexico
  Business News 28 Sep 2026; El Sol de México 8 Oct 2026). No Banxico page or report we opened
  publishes that total; the microsite image still carries 17 Nov 2025. It is **consistent** with
  Banxico's data: SIE CF881 sums to 20,616,901 validated accounts from 24 May 2020 to 27 Jul
  2026; adding the opening balance of 2,684,708 gives 23,301,609 (≈23.3 M), and the same
  calculation matches the press-reported 21.5 M operations and MXN 20.263 B to the thousandth
  (X6–X7). But because the opening balance is not published in the SIE series and no official page
  states 23.2 M, we keep it as an `unverifiable` lead in the register and in the gaps rather than
  publishing it. The owner must check whether Banxico refreshes the microsite or confirms the
  total; our derived total at 2 Dec 2026 would be ≈23.8 M (X6).
- **20.6 M (discarded as a total)** is the sum of SIE CF881 flows from 24 May 2020 through
  July 2026: **20,642,674**. It omits accounts validated before the SIE series starts (2,684,708)
  and is not a since-launch total. Milenio (10 Aug 2026) and Ecosistema Startup (11 Aug 2026)
  report it; the latter frames it as accounts "validated in the first seven months of 2026", which
  confuses a stock with a flow (the January–July 2026 flow is 1,006,071; Milenio's 980,298 is
  close and also a flow). Not published.
- **21.79 M (superseded)** appears in La Razón (30 Sep 2025) for September 2025. SIE CF881
  through 30 Sep 2025 = 19,199,909; plus the opening balance 2,684,708 = 21,884,617 (≈21.88 M),
  coherent with 21.79–21.8 M. Superseded by the 17 Nov 2025 total; not published.
- **2.47 M accounts with at least one payment (superseded)** (La Razón, 30 Sep 2025). CF882 gives
  2,485,923 at 30 Sep 2025; 2.47 M is a nearby cut/rounding. Superseded by 2,533,596 at
  17 Nov 2025 (A2) and 2,980,205 at 2 Dec 2026 (A19). Not published.
- **The opening balance (2,684,708)** is not a published figure; it is derived from two official
  points: the microsite's 22,103,832 at 17 Nov 2025 minus SIE CF881's 19,419,124 sum to the same
  date. It is independently confirmed by the 9 Sep 2024 anchor reported by El Economista
  (20,269,983 accounts at 9 Sep 2024) minus the SIE sum to that date (17,585,275) = **2,684,708**
  exactly, and by the end-2021 anchor of 12 million (SIE 9,358,642 + 2,684,708 = 12,043,350). The
  derivation is shown in X5–X7; the derived totals are not published.

**1,081 enrolled merchants vs 841,156 businesses digitised.** The 841,156 figure is from the
federal "Crece tu Mipyme con pagos digitales" programme (Segundo Informe de Gobierno; El Economista
1 Sep 2026; Xataka): businesses that adopted some form of digital payment between September 2025
and June 2026. It is **not** CoDi merchant enrolment and is not used as one. The CoDi merchant
count at end-2025 remains **1,081** (A8). The 841,156 figure is not published by Al Tiro.

**56 developers / 1,081 merchants vs 71 developers / 16 merchants on the Avances page.** The
Avances page (last updated 10 July 2026) lists 71 third-party developers and 16 "Comercios" in its
certification tables (A17). Those are certification lists, not enrolment counts: they include
in-process certifications and direct merchant-developers, are not the "terceros desarrolladores
que proveen la funcionalidad a un total de 1,081 comercios" of the annual report, and do not
update the 1,081. We keep A8/A11 at end-2025 and flag the absence of a newer enrolment count. No
official 2026 enrolled-merchant count was found (see gaps).

**"85% of purchases" vs "85% of people".** ENIF asks which payment method each person reports
using **most frequently** by purchase amount (p. 59). The correct statement is "85% of people
surveyed said cash was their most frequent way to pay for purchases of MXN 500 or less"; the old
"85% of purchases were paid in cash" overstated the measure. The value is unchanged; the wording
is corrected in E1 and everywhere it appears.

**"58.2% of merchandise sales" vs "58.2% of revenues".** The 4Q25 release says "private label
penetration increased to 58.2% of revenues" (and "share of revenue from private labels"). The
value is unchanged; the wording is corrected in T6 and in `docs/IMPACT.md` §4.

**3B pilot source.** The El Economista article of 3 Aug 2026 returns HTTP 404 (checked
2026-12-15); we replaced it with El Economista 10 Aug 2026 as secondary and kept Bloomberg Línea
13 Aug 2026 as the press report that quotes the CEO ("Es solo una prueba…"). No company release
was found; flagged in gaps.

**SIE flows vs totals.** CF881 is labelled "Flujos" by the SIE and sums to 21,095,709 from
24 May 2020 to 2 Dec 2026; the microsite total at 17 Nov 2025 is 22,103,832. Adding SIE flows to a
past total without accounting for the 2,684,708 opening balance would double-count or understate;
the register keeps flows and totals as separate rows (A1 vs A18) and never presents A18 as the
total.

---

## 7. Adjacent CoDi claims outside this register's market-figure scope

- **`docs/adr/0014-money-precision-library.md` (lines 20–21)** says a CoDi payment is "capped at
  1,500 UDIS per operation (CNBV rule in force since 2025-10-01; about MXN 13,437 on 2026-12-03)"
  and that CoDi "started in 2019 with a MXN 8,000 cap". The 2019 MXN 8,000 cap is confirmed by
  Banco de México's June 2019 report ("hasta por un monto de 8 mil pesos o por montos superiores
  cuando el participante así lo decida"). The 1,500-UDI statement is not supported as a CoDi cap:
  Circular 2/2025 (DOF 21 Feb 2025) raised the CoDi payment-request limit from 1,500 to **6,000
  UDIS**; 1,500 UDIS is the low-value transfer threshold of Circular 15/2022 (LTOSF 2025, p. 71,
  footnote 81) and the default MTU limit in force from 1 Oct 2025. This is a regulatory claim, not
  a market figure, and ADR-0014 is outside #419's file scope; **flagged for the owner in gaps**.
- **`docs/BUSINESS_MODEL.md`**: MXN 199 and MXN 499 monthly subscription prices are labelled
  proposals/assumptions; they are not market figures and are not in the study.
- **CFDI fine range (MXN 22,300–127,530) and provider prices** in `docs/BUSINESS_MODEL.md` are
  cost assumptions with their own sources; they are not CoDi/cash/retail market figures.

---

## 8. What we checked and did not find newer official figures in

- **Banxico, «Avances detallados … CoDi»** (updated 10 Jul 2026): certification tables only; no
  account or enrolled-merchant totals (A17).
- **Banxico, *Informe Anual sobre las Infraestructuras de los Mercados Financieros 2025***
  (published 11 Sep 2026): 1,081 merchants, 56 developers, 32 participants, 86 government
  entities, 4.4 M operations, 279.4 K active accounts; no total validated accounts.
- **Banxico, *Informe anual 2025 … LTOSF*** (submitted 14 Sep 2026): 4.4 M operations and MXN
  3.9 B in 2025 (p. 71); no accounts or merchants totals.
- **Banxico, Informes Trimestrales 1T26, 2T26 and 3T26** (27 May, 26 Aug and 26 Nov 2026): full
  texts scanned; CoDi is not mentioned.
- **Banxico, SIE**: CF881–CF885 (CoDi accounts, operations, amount, devices) and CF950 «CoDi
  Valida» (a separate validation product, Jul–Sep 2026); no total validated-accounts stock series;
  the daily series runs through 2 Dec 2026.
- **codi.org.mx «Estadísticas de la plataforma»**: summary images still dated 17 Nov 2025; links
  to CF881–CF885.
- **"Reporte sobre los Sistemas de Pago"**: no such current Banxico publication was found under
  that name on 15 Dec 2026; the annual LTOSF report and the annual market-infrastructures report
  are the publications checked.
- **3Q26 and 2Q26 updates**: Tiendas 3B 3Q26 (3,765 stores at 30 Sep 2026, filed 2 Nov 2026);
  Walmex 3Q26 (3,389 stores in Mexico / 4,346 total at 30 Sep 2026, published 27 Oct 2026). Newer
  than the figures used in `docs/IMPACT.md`; recorded in T9 and W2.

Everything that could not be verified, with the exact URL or query for the owner, is in
[market-research-gaps.md](market-research-gaps.md).
