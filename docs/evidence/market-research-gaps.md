# Market research gaps — what the owner must check (#419)

Everything that could not be verified from a primary source on **2026-12-15**, with the exact URL
or query to check. It complements [figure-register.md](figure-register.md) (the figures that are
registered and published) and [MARKET_STUDY.md](../MARKET_STUDY.md). The rule applied throughout:
if the primary page could not be opened or does not exist, the previous figure stays with its
source, the newer lead is **not** published, and the check is written here.

## 1. Most recent total of validated CoDi accounts (priority)

**What we found.** The last total Banco de México publishes directly is **22,103,832 validated
accounts at 17 November 2025**, on the CoDi microsite's statistics page (summary image
`cuentasValidadas1.jpg`). The microsite was opened on 2026-12-15 and the image still carries the
17/11/2025 date. The daily SIE series CF881 runs to **2 December 2026**, but it is a flow of newly
validated accounts from 24 May 2020 (21,095,709 accumulated) and does not include the accounts
validated before that date.

**Newer leads that are not published:**

- **23.2 million accounts at 27 July 2026**, attributed to Banco de México data by Mexico Business
  News (28 Sep 2026, https://mexicobusiness.news/es/finance/news/codi-232-millones-de-cuentas-37-bajo-meta-2026)
  and El Sol de México (8 Oct 2026, https://oem.com.mx/elsoldemexico/finanzas/pagos-con-codi-no-convencen-a-la-poblacion-mexicana-32273494).
  We could not open any Banxico page, report or presentation that states this total.
- **Our derived total at 2 December 2026 would be 23,780,417** (≈23.8 million): SIE CF881
  cumulative 21,095,709 + an opening balance of 2,684,708 accounts validated before 24 May 2020.
  The opening balance is derived from the microsite total at 17 Nov 2025 minus the SIE sum to that
  date (22,103,832 − 19,419,124), and it is independently confirmed by the 9 Sep 2024 anchor
  reported by El Economista (20,269,983 accounts) minus the SIE sum to that date (17,585,275) =
  2,684,708, and by the end-2021 anchor (12 million; SIE 9,358,642 + 2,684,708 = 12,043,350).
  Adding the same opening balance to the 27 Jul 2026 SIE sum gives 23,301,609, and the equivalent
  calculation for operations (21,516,803) and amount (MXN 20.263 B) matches the 27 Jul 2026 press
  figures. This is an arithmetic derivation from official data, **not an official published
  total**, so it is recorded in the register (X5–X7) and not published on the landing or in docs.

**What the owner must check (in this order):**

1. Re-open https://www.codi.org.mx/secundarias/estadisticas.html and its linked images
   (https://www.banxico.org.mx/multimedia/cuentasValidadas1.jpg and `cuentasValidadas2.jpg`). If
   Banxico refreshes them, replace 22.1 M in `market-figures.ts`, `docs/IMPACT.md`,
   `docs/submission/descripcion.md`, `docs/EVALUATION_MAP.md`, `docs/MARKET_STUDY.md` and both
   READMEs, with the new cut-off.
2. Re-run the SIE export for CF881–CF885 (https://www.banxico.org.mx/SieInternet/consultarDirectorioInternetAction.do?sector=21&accion=consultarCuadro&idCuadro=CF881&locale=es;
   the XLSX export took `&formatoXLS.x=1&fechaInicio=<ms>&fechaFin=<ms>`). Sum the daily flows and
   add the 2,684,708 opening balance; if Banxico publishes an opening balance itself, use that
   instead of the derived one.
3. Query Banco de México (press or data request): "cuentas validadas CoDi al cierre de
   2026" / "total de cuentas validadas CoDi desde el lanzamiento". If Banxico confirms 23.2 M (or
   a later total) in writing, publish that figure with the confirmation and its cut-off; until
   then the landing keeps 22.1 M at 17 Nov 2025.
4. Check the 2026 *Informe Anual sobre las Infraestructuras de los Mercados Financieros* when
   Banxico publishes it (the 2025 edition was published 11 Sep 2026) — it may add a total stock
   of validated accounts, which the 2025 edition does not carry.

**Consequence today:** the landing's "El mercado" section and every doc publish **22.1 million
validated accounts at 17 November 2025** from codi.org.mx (the last official total), and the
register explains the 23.2 M press lead and the 20.6 M/21.79 M discrepancies in §6.

## 2. Most recent enrolled-merchant count (priority)

**What we found.** The latest official enrolled-merchant count is **1,081 at the close of 2025**
(1,059 through a financial institution or third-party developer + 22 merchant developers), with
**56 third-party developers**, **32 SPEI participants** and **86 government entities** (Banxico,
*Informe Anual 2025*, p. 20, published 11 Sep 2026). No 2026 count was found.

**Why the 2026 tables do not answer it.** The «Avances detallados» page, last updated 10 July 2026
(https://www.banxico.org.mx/sistemas-de-pago/codi-avances-banco-mexico.html), has certification
tables: table 1 lists 38 institutions (33 mandatory + 5 voluntary) and table 2 lists **71
third-party developers and 16 "Comercios"** (https://www.banxico.org.mx/sistemas-de-pago/d/%7B9E07906A-7E80-12CD-4904-A2A252204495%7D.pdf).
Those are certification statuses, not an enrolled-merchant total, and they do not replace 56 or
1,081.

**What the owner must check:** query Banco de México for "comercios enrolados en CoDi al cierre
de 2026" / "terceros desarrolladores que proveen la funcionalidad CoDi 2026"; check the 2026
*Informe Anual* when published and the «Avances» page for a new table or note that adds enrolment
counts. Until then the landing, `docs/IMPACT.md`, `descripcion.md`, `EVALUATION_MAP.md` and both
READMEs publish **1,081 at 31 December 2025**.

## 3. Publication date of the microsite totals

The images say "Total de cuentas validadas … al 17/11/2025" and "Información actualizada al 17 de
noviembre del 2025"; the statistics page itself does not print a separate publication date. We use
**2025-11-17** for both the as-of and the publication/update date and say so in the register (A1).
Owner: confirm with Banxico's communication team or the page's changelog whether the image was
published on a different date; if so, update `publishedOn` in `market-figures.ts` and the register
(the landing shows both dates).

## 4. ENIF 2024 report publication date and exact question wording

The CNBV/INEGI results were presented on **13 March 2025**
(https://www.gob.mx/cnbv/articulos/cnbv-y-el-inegi-presentan-los-resultados-de-la-encuesta-nacional-de-inclusion-financiera-2024);
the cited PDF has creation metadata 26 May 2025 and modification 3 July 2025. We use 13 March 2025
as the publication date of the results (E1). The PDF states the result as "Para transacciones de
500 pesos o menos, el 85% de las personas reportaron utilizarlo con mayor frecuencia" (p. 59). We
could not find a separate CNBV publication page with a later date for that PDF.
Owner: if the CNBV page gives a different publication date for the *Reporte de resultados*, update
`publishedOn` in `market-figures.ts` and E1. Do not change the wording back to "85% of purchases":
the survey measures the payment method each person reports using most frequently by purchase
amount.

## 5. Oxxo self-checkout and queue claims (press-only)

`docs/IMPACT.md` §3.1 and §5 cite press reports for: Oxxo's self-checkout rollout and shopper
reaction (Merca2.0, 16 Jan 2025), the queue complaint and the branch with 18 registers that still
queues (Merca2.0, 24 Jun 2025), and the claim that long lines and a single open register are the
most common checkout complaint. No Oxxo/FEMSA release or representative measurement was found;
the reports rest on shopper videos and press. The claims are labelled as press and kept; the 18
registers are not a market figure. Owner: check the Oxxo/FEMSA press room
(https://www.oxxo.com/noticias or FEMSA's investor site) or ask Oxxo for the self-checkout rollout
scope; if a primary source appears, cite it and reclassify O1 from `unverifiable`. If none appears
before the evaluation, keep the press attribution (or remove the claims).

## 6. Bodega Aurrera self-checkout start and Sam's Club Scan & Go (press-only)

`docs/IMPACT.md` §5 cites Merca2.0 (22 Sep 2026) for "Bodega Aurrera self-checkout began arriving
in 2021" and "Sam's Club Scan & Go launched in Mexico on 15 July 2021 for 165 clubs". The store
counts (W1) are now primary in the Walmex 2Q26 report, but these two dates were not found in a
Walmex release. Owner: check Walmex's press releases/press room
(https://www.walmex.mx/ or https://www.walmartmexico.com/) and Sam's Club Mexico communications
for a primary statement; if found, add it to the register and update §5/§8. Otherwise keep them
labelled as press reports (W3/W4) or drop the dates while keeping the qualitative claim.

## 7. Tiendas 3B cash-and-CoDi-only pilot (press-only; dead link)

Bloomberg Línea (13 Aug 2026) quotes CEO Anthony Hatoum ("Es solo una prueba y eso no implica que
vayamos a ampliarla") and reports that some stores stopped taking cards and accept only cash and
CoDi. No company release was found. The El Economista article of **3 Aug 2026** cited before #419
now returns **HTTP 404** (checked 2026-12-15):
`https://www.eleconomista.com.mx/finanzaspersonales/tiendas-3b-cobrara-efectivo-codi-cuanto-te-cuesta-pagar-tarjeta-comercios-20260803-826381.html`.
We removed that link and replaced it with El Economista's 10 Aug 2026 article
(https://www.eleconomista.com.mx/finanzaspersonales/tiendas-3b-elimina-pagos-tarjeta-apostar-codi-20260810-827478.html)
as secondary, keeping Bloomberg as the report with the CEO quote. Owner: check the 2Q26/3Q26
earnings-call transcripts on Tiendas 3B's investor site
(https://www.investorstiendas3b.com) for the CEO's statement and the number of stores in the
pilot; if a transcript or release exists, cite it and reclassify T8.

## 8. "841,156 businesses digitised" is not CoDi merchant enrolment

Seen in the Xataka article and in El Economista (1 Sep 2026), citing the Segundo Informe de
Gobierno: between September 2025 and June 2026 the "Crece tu Mipyme con pagos digitales"
programme (launched December 2025 with 12 banks) reported **841,156 businesses digitised**. It is
a digital-payments adoption programme figure, **not** the number of merchants enrolled in CoDi;
it is not published by Al Tiro and was not mixed with the 1,081 (A8). Owner: if this figure is
ever used, verify it against the Segundo Informe de Gobierno
(https://www.gob.mx/presidencia) and label it as programme adoption, never as CoDi enrolment.
Source seen: https://www.eleconomista.com.mx/sectorfinanciero/gobierno-mide-adopcion-pagos-digitales-pequenos-negocios-parte-modernizacion-20260901-831356.html and
https://www.xataka.com.mx/banca-digital/mexico-quiere-digitalizar-tienditas-casi-millon-negocios-incorporaron-pagos-digitales.

## 9. CoDi regulatory limits in ADR-0014 (flagged for a separate fix; outside #419's scope)

`docs/adr/0014-money-precision-library.md` lines 20–21 state: "A CoDi payment is capped at 1,500
UDIS per operation (CNBV rule in force since 2025-10-01; about MXN 13,437 on 2026-12-03). CoDi
started in 2019 with a MXN 8,000 cap." The MXN 8,000 initial cap is confirmed by Banco de México
("Cobro Digital (CoDi)", *Reporte sobre el Sistema Financiero*, June 2019, p. 95:
https://www.banxico.org.mx/publicaciones-y-prensa/reportes-sobre-el-sistema-financiero/recuadros/%7B75A72A34-48CF-2FFB-E80D-9E156B0BA010%7D.pdf).
The 1,500-UDI cap as a **CoDi** limit is not what the sources we opened say:

- Circular 2/2025 (DOF 21 Feb 2025) modified the SPEI rules to allow CoDi payment messages of up
  to **6,000 UDIS** (https://diariooficial.gob.mx/nota_detalle.php?codigo=5749927&fecha=21/02/2025;
  Banxico rules PDF: https://www.banxico.org.mx/marco-normativo/normativa-emitida-por-el-banco-de-mexico/circular-14-2017/%7B38120077-A53D-064E-53C4-EFB02566B7F7%7D.pdf).
- 1,500 UDIS is the low-value transfer threshold (Circular 15/2022; see LTOSF 2025, p. 71,
  footnote 81) and the default MTU limit in force from 1 Oct 2025 (CNBV resolution; see
  https://www.concanaco.org/blog/normativas-y-regulaciones-20/monto-transaccional-del-usuario-mtu-1018).

Owner: check the current SPEI rules/DOF and CNBV MTU resolution, then correct ADR-0014 (or add the
right citation) in a separate docs change. This is a regulatory-claim fix, not a market figure; it
is recorded in the register §7 and was not edited here because ADR-0014 is outside #419's file
scope. Also note the `about MXN 13,437 on 2026-12-03` conversion depends on the UDI value of that
day and should be dated with the UDI used (Banxico SIE, series SF43718).

## 10. Publications checked without a newer accounts/merchants figure

- **Banxico, *Informe Anual sobre las Infraestructuras de los Mercados Financieros 2025***:
  published 11 Sep 2026 (Banxico news listing, 11/09/2026: https://www.banxico.org.mx/noticias/noticias001.html;
  PDF created 2 Sep 2026). We used 11 Sep 2026 as `publishedOn`. Owner: if the Banxico page gives
  a different date, update it in the register and `market-figures.ts`.
- **Banxico, *Informe anual 2025 … LTOSF***: submitted to Congress 14 Sep 2026 (SIL record:
  http://sil.gobernacion.gob.mx/Librerias/pp_ReporteSeguimiento.php?Seguimiento=5131575&Asunto=5128837;
  PDF: https://www.banxico.org.mx/publicaciones-y-prensa/informes-anuales-de-cumplimiento-de-la-ley-para-la/%7B948BBDB3-6938-D96C-B715-4C7BA2B313A0%7D.pdf).
  Scanned: only 4.4 M operations / MXN 3.9 B in 2025 on p. 71; no accounts or merchants totals.
- **Banxico, Informes Trimestrales 1T26, 2T26 and 3T26** (published 27 May, 26 Aug and 26 Nov
  2026; full texts:
  https://www.banxico.org.mx/publicaciones-y-prensa/informes-trimestrales/%7B09119556-1031-B992-121E-A5BF46D01E5D%7D.pdf,
  https://www.banxico.org.mx/publicaciones-y-prensa/informes-trimestrales/%7B1C6D1A06-5589-9F27-16E7-8B8303213E5C%7D.pdf,
  https://www.banxico.org.mx/publicaciones-y-prensa/informes-trimestrales/%7B86A3ED7D-A51D-F541-E160-2FF96DFF2373%7D.pdf).
  Scanned: CoDi is not mentioned in any of the three.
- **"Reporte sobre los Sistemas de Pago"**: a current Banxico publication with that exact name
  was not found on 2026-12-15. Owner: search https://www.banxico.org.mx/publicaciones-y-prensa/
  for "Reporte sobre los Sistemas de Pago" or ask the press office; the annual market
  infrastructures report and the LTOSF report are the two annual publications checked.
- **SIE CF950 «CoDi Valida»** (sector 27): a separate validation product with Jul–Sep 2026 data
  (not accounts or merchants). Owner: monitor in case Banxico adds a validated-accounts stock
  series; no such series exists as of 15 Dec 2026.

## 11. Newer official data recorded but not adopted in `docs/IMPACT.md`

- **Tiendas 3B 3Q26**: 3,765 stores at 30 Sep 2026, 6-K filed 2 Nov 2026 (T9 in the register). The
  case study keeps the FY2025 snapshot (3,346 stores, 2025 metrics); the owner may add the 3Q26
  count or move the snapshot to 2026 in a later edit.
- **Walmex 3Q26**: 3,389 stores in Mexico / 4,346 total at 30 Sep 2026, report of 27 Oct 2026 (W2).
  `docs/IMPACT.md` §5 keeps the 2Q26 counts the issue asked us to verify; the owner may update to
  3Q26 later.
- **SIE daily data**: CF881–CF885 through 2 Dec 2026 are registered (A18–A22) and used in
  `docs/MARKET_STUDY.md` with their cut-off; they do not replace the published totals.

## 12. Items that are deliberately not gaps

- The 20.6 M / 21.79 M / 23.2 M / 2.47 M discrepancies and the 1,081 vs 841,156 difference are
  resolved and explained in [figure-register.md](figure-register.md) §6; they are not open
  verification tasks, except for the official 23.2 M page in item 1.
- Oxxo, Bodega/Scan & Go and the 3B pilot are flagged above; they are not hidden.
- No TAM/SAM/SOM is published, so there is no market-size number to verify.
