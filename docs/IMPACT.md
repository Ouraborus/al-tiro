# Impact case

Al Tiro exists because the CoDi rails are ready and the tills are not. Mexico already has
instant, interbank QR payments; what a store still lacks is software that turns a shopper's phone
into a checkout lane. This document states the problem with public sources, shows a worked case
with public Tiendas 3B figures, and is explicit about what we have **not** measured.

Every market figure below is registered with its primary source, cut-off date and publication
date in the [figure register](evidence/figure-register.md); the [market study](MARKET_STUDY.md)
puts them together, and [market-research-gaps.md](evidence/market-research-gaps.md) lists what
could not be verified.

Al Tiro does not publish a savings estimate: the only merchant numbers it shows are the store's
real sales in `/panel`.

**In the order that matters:** the largest effect is **sales not lost to queues**, then **less
cash handling**, then the staff minutes that stop being spent at a till. We put a peso value on
none of them: §3 says why, and §6 lists what we have not measured.

**No partnership.** Tiendas 3B is a public case study, not a customer, pilot or partner. Al Tiro
has no relationship with Tiendas 3B, Banco de México, pey or any other chain named here, and no
one has endorsed this project. Every 3B figure below comes from a filing or a news article cited
in §8.

## 1. The problem, in three sourced facts

**Cash still owns the small purchase.** In 2024, **85% of the people surveyed said cash was their
most frequent way to pay for purchases of MXN 500 or less**, and 73% said so for purchases above
MXN 500 ([INEGI and CNBV, ENIF 2024, Reporte de resultados, p. 59](https://www.cnbv.gob.mx/Inclusi%C3%B3n/Anexos%20Inclusin%20Financiera/Reporte_ENIF2024.pdf)).
The ENIF asks which payment method a person reports using most frequently by purchase amount,
not the share of transactions; every one of those purchases is still a queue, a cash drawer and a
reconciliation.

**CoDi has accounts, not merchants.** At 17 November 2025, Banco de México's CoDi microsite
reported **22,103,832 validated CoDi accounts** (22.1 million) and **18,653,982 operations**
(18.6 million) since launch ([codi.org.mx, «Estadísticas de la plataforma»](https://www.codi.org.mx/secundarias/estadisticas.html)).
The *Informe Anual 2025* reports **4.4 million operations in 2025** and, at the close of 2025,
only **1,081 merchants** enrolled through **56 third-party developers**, with 32 SPEI participants
offering CoDi and 86 government entities implementing it ([Banxico, Informe Anual 2025, pp. 18–20](https://www.banxico.org.mx/publicaciones-y-prensa/informe-anual-sobre-las-infraestructuras-de-los-me/%7BDF8FE964-F97C-1B2D-777B-B026EF74C9CF%7D.pdf);
secondary confirmation: [El Economista, 28 Sep 2026](https://www.eleconomista.com.mx/sectorfinanciero/codi-cumple-siete-anos-operacion-viene-nuevo-impulso-pagos-electronicos-20260928-835786.html)).
Banxico has not refreshed the published account total since 17 November 2025: its daily SIE
series runs through 2 December 2026 but reports flows, and press reported 23.2 million accounts at
27 July 2026 from Banxico data without an official page publishing that total. We keep the last
directly published total and flag the gap in the [register](evidence/figure-register.md) §6 and
[market-research-gaps.md](evidence/market-research-gaps.md).
The bottleneck is not the payment network. It is merchant software: a shop that accepts CoDi at
the till today needs a bank app, a printed QR and a person reconciling by hand.

**The legislative push is coming.** The *Ley de Economía Digital* package proposes static QR in
small shops and QR on supermarket checkout screens, with easier CoDi payment "in three clicks"
from any bank app ([El Economista, 28 Sep 2026](https://www.eleconomista.com.mx/sectorfinanciero/codi-cumple-siete-anos-operacion-viene-nuevo-impulso-pagos-electronicos-20260928-835786.html)).
A store that adopts self-checkout now is ready for that; one that waits will do it under pressure.

## 2. Who feels it

| Who | Today | With Al Tiro |
|---|---|---|
| Shopper | Queues at the till, especially at peak hours, for a basket of two or three items | Scans while walking, pays from their bank app, leaves with a verifiable receipt |
| Cashier | Repeats the same two motions (scan, charge) all shift | Supervises self-checkout lanes and helps where needed |
| Store | Pays cashier minutes for every basket, and loses baskets to queue walk-outs | Same floor space, more lanes, staff redeployed to restocking and attention |
| Shopper's bank | Cannot reach small merchants through CoDi | Reaches them through the store's own pey account |

## 3. The value, in the order that matters

### 3.1 First: sales not lost to queues

This is the largest term and the one we deliberately do **not** price. Queue pain in Mexican retail
is public and repeated:

- Merca2.0 reported that the most common complaint about Oxxo checkout is that the second register
  rarely opens, and that a branch with 18 registers still runs a queue ([Merca2.0, 24 Jun 2025](https://www.merca20.com/el-oxxo-mas-productivo-tiene-hasta-18-cajas-pero-sigue-lleno/)).
  The claim rests on shopper videos and press, not on an Oxxo release; it is flagged in
  [market-research-gaps.md](evidence/market-research-gaps.md).
- Merca2.0 reported that self-checkout arrived at Oxxo and shoppers celebrated paying without
  waiting for a cashier ([Merca2.0, 16 Jan 2025](https://www.merca20.com/consumidores-celebran-la-llegada-del-autocobro-en-oxxo/)).
- 91% of Mexican respondents in a 10-country survey say that finding the product and making a
  quick purchase is important when deciding how to shop in store; 68% are more inclined to shop
  with stores that use technology to improve the in-person experience ([SOTI, 2025 retail report,
  n = 1,000 in Mexico](https://soti.net/media/zb0l3zm2/soti-industry-report-the-rise-of-social-commerce-turning-tech-driven-browers-into-influenced-buyers-a4-web.pdf)).

What we do not have is a **public Mexican measurement that isolates queue walk-outs**. We found no
source we can cite for "X% of shoppers abandon a basket at a discount store", so we claim no lost
sales. For scale only, and explicitly **not as a claim**: one basket a day that never reaches a
till is 365 × MXN 94.90 = **MXN 34,638.50**, about **MXN 34,600 a year per store**, at the public
3B average ticket. That arithmetic is why sales is the first-order term and why instrumenting
walk-outs is the first measurement job (§6).

### 3.2 Second: less cash handling

Cash is still the most frequent way to pay for purchases of MXN 500 or less (85% of people
surveyed, §1), and a MXN 94.90 average ticket means most discount-store baskets sit in that band.
Every cash basket is counting, change, a cash-drawer reconciliation and a deposit. Tiendas 3B's
own payment moves point the same way: it ended its payment-terminal relationship in 4Q25 (a MXN
230 million write-off it says it is pursuing legally) and then piloted accepting only cash and
CoDi in some stores, with the CEO describing it as "solo una prueba", not a chain-wide policy
([4Q25 release](https://www.sec.gov/Archives/edgar/data/1978954/000119312526102363/tbbb_4q25_earnings_relea.htm);
[Bloomberg Línea, 13 Aug 2026](https://www.bloomberglinea.com/latinoamerica/mexico/tiendas-3b-hasta-donde-ira-la-prueba-de-aceptar-solo-pagos-con-qr-y-efectivo/);
secondary: [El Economista, 10 Aug 2026](https://www.eleconomista.com.mx/finanzaspersonales/tiendas-3b-elimina-pagos-tarjeta-apostar-codi-20260810-827478.html)).

We do **not** put a peso value on cash handling: we found no verifiable Mexican cost per cash
basket, so we claim no cash-handling saving. The direction is public; the number is not.

## 4. Tiendas 3B as a case study (public record)

Tiendas 3B is the hard-discount chain that motivated the product. The public record at 31 December
2025:

| Fact | Value | Source |
|---|---|---|
| Stores | 3,346 (+574 net in 2025, +21%) | 4Q25 release |
| Total revenue 2025 | MXN 78,153 million (+36.1%) | 4Q25 release |
| Transactions 2025 | 825 million (+23.0%) | 4Q25 release |
| Average ticket 2025 | MXN 94.90 (+11.0%) | 4Q25 release |
| Private-label share | 58.2% of revenues | 4Q25 release |
| Payment-terminal relationship | Terminated in 4Q25; MXN 230 million receivable written off; processing migrated to one of Mexico's three largest banks | 4Q25 release; Bloomberg Línea |
| Cash and CoDi pilot | Some stores stopped accepting credit and debit cards; the CEO called it "solo una prueba" that would not be extended massively | Bloomberg Línea, 13 Aug 2026; El Economista, 10 Aug 2026 |

The public record moved on after 31 December 2025: the 3Q26 release (filed 2 November 2026)
reports **3,765 stores** at 30 September 2026. This document keeps the FY2025 snapshot because every
other figure in the table is for 2025; the newer store count is in the
[figure register](evidence/figure-register.md).

Why this is a useful case and not a claim: 3B runs very low tickets and high transaction counts
(825 million transactions in 2025, MXN 94.90 each), and it has publicly moved away from card terminals
toward cash and CoDi. That is exactly the merchant profile Al Tiro targets. It does not make 3B a
customer, and it does not mean a card-free policy is chain-wide: the company did not disclose how
many stores took part, and the CEO himself described it as a test.

**What the case does not say.** It does not say 3B has a queue problem we can measure, that it
endorses self-checkout, or that it would deploy Al Tiro. It says the basket size, the store count
and the payment direction are public, which is enough to size the opportunity.

## 5. Other discount chains and venues (public facts only)

The same problem is visible across Mexican retail. Al Tiro has no relationship with any of these
companies; they are public examples of formats where checkout speed is a stated concern.

| Where | Public fact | Why it matters | Source |
|---|---|---|---|
| Bodega Aurrera (Walmart's discount format) | Walmex reported 2,733 Bodega Aurrera, 338 Walmart Supercenter, 104 Walmart Express and 176 Sam's Club stores in Mexico at 30 June 2026 (3,351 total; the sum checks). Self-checkout arrived at Bodega Aurrera in 2021 (press report) | The discount format has already taught shoppers to scan their own basket | [Walmex 2Q26 report, p. 6](https://files.walmex.mx/upload/files/2026/ES/Trimestral/2T26/Walmex%20Reporte%20de%20Resultados%202T26.pdf) (22 Jul 2026); [Merca2.0, 22 Sep 2026](https://www.merca20.com/mientras-bodega-aurrera-y-walmart-apuestan-por-cajas-de-autopago-en-sams-los-socios-pueden-comprar-desde-su-celular-sin-filas-ni-cajas-gracias-a-scan-go/) |
| Walmart, Aurrerá, Casa Ley | Self-checkout implemented across these Mexican supermarket chains; 71% of active adopters cite speed and 53% cite fewer lines as their reason to use it (survey of 323 shoppers; 77% were active adopters) | Speed is the adoption driver, not novelty | [ITESM, Centro de Comercio Detallista, Jun 2025, pp. 8–9](https://centrocomerciodetallista.tec.mx/sites/g/files/vgjovo1571/files/Autopago.pdf) |
| Oxxo (convenience) | Merca2.0 reported self-checkout rolled out and that the most common checkout complaint is long lines and a single open register (press-only; no Oxxo release found; see [gaps](evidence/market-research-gaps.md)) | Convenience formats feel queue pain at the smallest basket | [Merca2.0, 16 Jan 2025](https://www.merca20.com/consumidores-celebran-la-llegada-del-autocobro-en-oxxo/); [Merca2.0, 24 Jun 2025](https://www.merca20.com/el-oxxo-mas-productivo-tiene-hasta-18-cajas-pero-sigue-lleno/) |
| Sam's Club | Scan & Go (launched in Mexico on 15 July 2021) lets members scan and pay from their phone, without going through a register (press report; see [gaps](evidence/market-research-gaps.md)) | Phone-as-scanner is already an accepted behaviour in Mexico | [Merca2.0, 22 Sep 2026](https://www.merca20.com/mientras-bodega-aurrera-y-walmart-apuestan-por-cajas-de-autopago-en-sams-los-socios-pueden-comprar-desde-su-celular-sin-filas-ni-cajas-gracias-a-scan-go/) |
| Government offices, mass transit and education | CoDi's enrolled merchants are mainly retail chains, department stores, financial and education services, state and municipal governments and mass-transit operators; 86 government entities implemented CoDi (52 municipal, 28 state, 6 federal) | The rails already reach venues outside supermarkets; the missing piece is the checkout experience | [Banxico, Informe Anual 2025, p. 20](https://www.banxico.org.mx/publicaciones-y-prensa/informe-anual-sobre-las-infraestructuras-de-los-me/%7BDF8FE964-F97C-1B2D-777B-B026EF74C9CF%7D.pdf) |
| Stadiums | Estadio Banorte installed cashless payment systems and mobile points of sale to move food and drink lines faster | Venues are already buying "pay somewhere other than a single till" | [Estadio Banorte, 24 Nov 2025](https://www.estadiobanorte.com.mx/noticias/mas-alimentos-mas-bebida-descubre-las-nuevas-areas) |

**Venues remain a hypothesis.** We found no public, representative measurement of queue
abandonment at Mexican stadiums, museums or campus cafeterias. The mechanics fit (a phone, a QR, a
receipt checked in one scan), but the volume is unmeasured and this document does not claim it.

## 6. What we have not measured

Being explicit matters more than a big number:

- **No store has run Al Tiro in production.** The merchant metrics screen (#35) reports measured
  baskets, self-checkout share and check outcomes; those are the merchant numbers the product
  shows, and they are the store's own.
- **No lost-sales figure.** Queue walk-outs are real in discount retail, but we found no public
  Mexican measurement that isolates them. The one-basket arithmetic in §3.1 is explicitly not a
  claim.
- **No user count.** The 22.1 million validated CoDi accounts are accounts that can generate
  payment requests, not active users: at 17 November 2025, 2.534 million had made at least one
  payment and 1,094,521 had received at least one payment (codi.org.mx; the exact payer count at
  that date is 2,533,596 in SIE CF882), and Banxico counts 279.4 thousand accounts active in 4Q25
  (Informe Anual 2025, Cuadro A10). Neither is a merchant count.
- **No market size.** We publish no TAM, SAM or SOM: the inputs a defensible estimate would need
  (merchants by segment, conversion, lost sales, cash-handling cost) are not measured here; see
  [MARKET_STUDY.md](MARKET_STUDY.md).
- **No cash-handling saving.** We do not price the handling that stops when a basket is paid with
  CoDi; no verifiable Mexican per-basket cost was found.
- **No measured conversion** from cash to CoDi. The claim is that the software removes friction,
  not that it changes shopper habits on its own.
- **No savings estimate.** Al Tiro publishes none: the merchant value is whatever the store's own
  receipts show in `/panel`.
- **The subscription price is a proposal.** MXN 499 is the proposed price in `BUSINESS_MODEL.md`,
  not a price in the market.
- **No partnership.** 3B is a case study; no chain, venue, bank, pey or Banco de México has
  endorsed, piloted or partnered on this project.

## 7. Why the business is sustainable

Al Tiro charges a **flat subscription**, never a commission on sales
([`docs/BUSINESS_MODEL.md`](BUSINESS_MODEL.md)). Sales go straight into the merchant's own pey
account: Al Tiro never holds, routes or splits the money. That keeps the unit economics simple
(one shared deployment, multi-tenant by `storeId`) and the incentive aligned: the store keeps
100% of every peso it sells, and pays only the flat subscription for the software.

## 8. Sources

All sources were opened and checked on 2026-12-15. Primary sources for each figure, with its
cut-off date and the date the page was opened, are in the
[figure register](evidence/figure-register.md); every entry below says what it supports. Press
entries are secondary unless noted.

1. **INEGI and CNBV, *Encuesta Nacional de Inclusión Financiera (ENIF) 2024: Reporte de
   resultados*, 2025.** "Uso de medios de pago", p. 59 (PDF p. 63): 85% of people surveyed
   reported using cash most frequently for purchases of MXN 500 or less, and 73% for purchases
   above MXN 500. Headline results presented 13 March 2025.
   [PDF](https://www.cnbv.gob.mx/Inclusi%C3%B3n/Anexos%20Inclusin%20Financiera/Reporte_ENIF2024.pdf)
2. **Banco de México, *Informe Anual sobre las Infraestructuras de los Mercados Financieros
   2025*, published 11 September 2026.** Pp. 18–20, 89: 4.4 million CoDi operations in 2025
   (Cuadro A8: 4,354.9 thousand), 32 SPEI participants offering CoDi, 56 third-party developers,
   1,081 enrolled merchants (1,059 through an institution or developer + 22 merchant developers),
   86 government entities (52 municipal, 28 state, 6 federal; Cuadro 3.2), 279.4 thousand active
   accounts in 4Q25 (Cuadro A10) and 0.5% of beneficiary accounts belonging to merchants and
   government. It does not publish a total of validated accounts.
   [PDF](https://www.banxico.org.mx/publicaciones-y-prensa/informe-anual-sobre-las-infraestructuras-de-los-me/%7BDF8FE964-F97C-1B2D-777B-B026EF74C9CF%7D.pdf)
3. **Banco de México, CoDi microsite, «Estadísticas de la plataforma».** Summary images updated
   17 November 2025: 22,103,832 validated accounts, 2.534 million accounts with at least one
   payment, 1,094,521 with at least one collection, 18,653,982 operations and MXN 17,447.3 million
   from 30 September 2019 to 17 November 2025. The page links to the SIE series.
   [Page](https://www.codi.org.mx/secundarias/estadisticas.html)
4. **Banco de México, Sistema de Información Económica (SIE), Cuadros CF881–CF885.** Daily data
   exported 15 December 2026 for 24 May 2020–2 December 2026: 21,095,709 validated accounts
   (CF881, flows), 2,980,205 accounts with at least one payment and 1,151,065 with at least one
   collection (CF882), 22,738,595 operations (CF884) and MXN 21,401,856,272 (CF885). The SIE series
   starts on 24 May 2020 and does not include accounts validated before that date; see the
   [register](evidence/figure-register.md) §6 before adding its flows to the published total.
   [CF881](https://www.banxico.org.mx/SieInternet/consultarDirectorioInternetAction.do?sector=21&accion=consultarCuadro&idCuadro=CF881&locale=es) ·
   [CF882](https://www.banxico.org.mx/SieInternet/consultarDirectorioInternetAction.do?sector=21&accion=consultarCuadro&idCuadro=CF882&locale=es) ·
   [CF884](https://www.banxico.org.mx/SieInternet/consultarDirectorioInternetAction.do?sector=21&accion=consultarCuadro&idCuadro=CF884&locale=es) ·
   [CF885](https://www.banxico.org.mx/SieInternet/consultarDirectorioInternetAction.do?sector=21&accion=consultarCuadro&idCuadro=CF885&locale=es)
5. **El Economista, *CoDi cumple siete años de operación; viene nuevo impulso a pagos
   electrónicos*, 28 Sep 2026 (updated 23:24).** Secondary confirmation of 22.1 million validated
   accounts and 18.6 million operations (November 2025, citing codi.org.mx), the 4.4 million
   operations of 2025, the 1,081 merchants / 56 developers figure and the *Ley de Economía
   Digital* measures (three clicks, static QR, QR at supermarket checkout screens).
   [Article](https://www.eleconomista.com.mx/sectorfinanciero/codi-cumple-siete-anos-operacion-viene-nuevo-impulso-pagos-electronicos-20260928-835786.html)
6. **Tiendas 3B (BBB Foods Inc.), *4Q25 and Full Year 2025 Earnings Release*, filed 11 March
   2026.** 3,346 stores (+574 net in 2025, +21%), MXN 78,153 million revenue (+36.1%), 825 million
   transactions (+23.0%), average ticket MXN 94.90 (+11.0%), private-label revenue share 58.2%,
   termination of the payment-terminal provider and the MXN 230 million write-off with processing
   migrated to one of Mexico's three largest banks. [SEC filing](https://www.sec.gov/Archives/edgar/data/1978954/000119312526102363/tbbb_4q25_earnings_relea.htm)
7. **Tiendas 3B (BBB Foods Inc.), *6-K, 3Q26 earnings release*, filed 2 November 2026.** 3,765
   stores at 30 September 2026; newer than the FY2025 snapshot in §4 and not used in its table.
   [SEC filing](https://www.sec.gov/Archives/edgar/data/1978954/000119312526443746/6k_tbbb_3q26_earnings_re.htm)
8. **Merca2.0, *Mexicanos gastan más en Tiendas 3B: el ticket promedio sube 11% y llega a 94.9
   pesos*, 31 March 2026.** Secondary confirmation of the 2025 ticket, store count and revenue.
   [Article](https://www.merca20.com/mexicanos-gastan-mas-en-tiendas-3b-el-ticket-promedio-sube-11-y-llega-a-94-9-pesos/)
9. **Bloomberg Línea, *Tiendas 3B: ¿hasta dónde irá la prueba de aceptar solo pagos con QR y
   efectivo?*, 13 August 2026.** Some stores stopped taking cards and accept cash and CoDi; the
   CEO says "es solo una prueba" that will not be extended massively. Press report; no company
   release found (see [gaps](evidence/market-research-gaps.md)).
   [Article](https://www.bloomberglinea.com/latinoamerica/mexico/tiendas-3b-hasta-donde-ira-la-prueba-de-aceptar-solo-pagos-con-qr-y-efectivo/)
10. **El Economista, *Tiendas 3B elimina pagos con tarjeta: ¿cómo y por qué apostar por CoDi?*,
    10 August 2026.** Secondary coverage of the same pilot and the card-cost debate. The earlier
   3 August article is no longer reachable (HTTP 404 on 15 Dec 2026; see
   [gaps](evidence/market-research-gaps.md)). [Article](https://www.eleconomista.com.mx/finanzaspersonales/tiendas-3b-elimina-pagos-tarjeta-apostar-codi-20260810-827478.html)
11. **Merca2.0, *Consumidores celebran la llegada del autocobro en Oxxo*, 16 January 2025.**
    Oxxo's self-checkout rollout and the shopper reaction. Press report, no Oxxo release found
    (see [gaps](evidence/market-research-gaps.md)). [Article](https://www.merca20.com/consumidores-celebran-la-llegada-del-autocobro-en-oxxo/)
12. **Merca2.0, *El Oxxo más productivo tiene hasta 18 cajas pero sigue lleno*, 24 June 2025.**
    Queue complaint and the 18-register branch that still queues. Press report, no Oxxo release
    found (see [gaps](evidence/market-research-gaps.md)). [Article](https://www.merca20.com/el-oxxo-mas-productivo-tiene-hasta-18-cajas-pero-sigue-lleno/)
13. **Walmart de México y Centroamérica, *Reporte de Resultados 2T26*, 22 July 2026.** P. 6:
    2,733 Bodega Aurrera, 338 Walmart Supercenter, 104 Walmart Express and 176 Sam's Club stores in
    Mexico at 30 June 2026 (3,351 total; 4,305 including Central America). The 3Q26 report
    (27 October 2026, p. 5) reports 3,389 stores in Mexico and 4,346 total at 30 September 2026.
    [2Q26 PDF](https://files.walmex.mx/upload/files/2026/ES/Trimestral/2T26/Walmex%20Reporte%20de%20Resultados%202T26.pdf) ·
    [3Q26 PDF](https://files.walmex.mx/upload/files/2026/ES/Trimestral/3T26/Walmex%203T26%20Reporte%20de%20Resultados.pdf)
14. **Merca2.0, *Mientras Bodega Aurrera y Walmart apuestan por cajas de autopago, en Sam's los
    socios pueden comprar desde su celular*, 22 September 2026.** Bodega Aurrera self-checkout
    since 2021, Sam's Club Scan & Go launched in Mexico on 15 July 2021, and the 2Q26 store
    counts. Press report for the self-checkout dates (see [gaps](evidence/market-research-gaps.md)); the store counts
    are primary in entry 13. [Article](https://www.merca20.com/mientras-bodega-aurrera-y-walmart-apuestan-por-cajas-de-autopago-en-sams-los-socios-pueden-comprar-desde-su-celular-sin-filas-ni-cajas-gracias-a-scan-go/)
15. **ITESM, Centro de Comercio Detallista, *Cajas de autocobro: beneficios y casos*, June 2025.**
    Pp. 8–9: quantitative study of 323 shoppers aged 25–45 (77% active adopters); self-checkout at
    Walmart, Aurrerá and Casa Ley; 71% of active adopters cite speed and 53% fewer lines; the
    finding that self-checkout needs human assistance. [PDF](https://centrocomerciodetallista.tec.mx/sites/g/files/vgjovo1571/files/Autopago.pdf)
16. **SOTI, *2025 retail report*, survey of 12,000 consumers in 10 countries (1,000 in Mexico).**
    P. 13: 91% of Mexican respondents say quick product finding and purchase is important in
    store; p. 17: 68% are more inclined to shop with stores that use technology in person.
    [PDF](https://soti.net/media/zb0l3zm2/soti-industry-report-the-rise-of-social-commerce-turning-tech-driven-browers-into-influenced-buyers-a4-web.pdf)
17. **Estadio Banorte, *Más alimentos y bebida: descubre las nuevas áreas*, 24 November 2025.**
    Cashless payment systems and mobile points of sale to speed food service at a venue.
    [Article](https://www.estadiobanorte.com.mx/noticias/mas-alimentos-mas-bebida-descubre-las-nuevas-areas)
