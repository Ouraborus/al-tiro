# Impact case

Al Tiro exists because the CoDi rails are ready and the tills are not. Mexico already has
instant, interbank QR payments; what a store still lacks is software that turns a shopper's phone
into a checkout lane. This document states the problem with public sources, models the merchant
value with every assumption labelled, shows a worked case with public Tiendas 3B figures, and is
explicit about what we have **not** measured.

**In the order that matters:** the largest effect is **sales not lost to queues**, then **staff
hours freed**, then **less cash handling**. Only the middle one is modelled here, because it is
the only one we can put a defensible number on today. The calculator at `/impacto` reproduces
§3.2 exactly and does not claim the other two.

**No partnership.** Tiendas 3B is a public case study, not a customer, pilot or partner. Al Tiro
has no relationship with Tiendas 3B, Banco de México, pey or any other chain named here, and no
one has endorsed this project. Every 3B figure below comes from a filing or a news article cited
in §7.

## 1. The problem, in three sourced facts

**Cash still owns the small purchase.** In 2024, 85% of purchases of MXN 500 or less were paid in
cash ([INEGI, ENIF 2024, via CNBV](https://www.cnbv.gob.mx/Inclusi%C3%B3n/Anexos%20Inclusin%20Financiera/Reporte_ENIF2024.pdf),
p. 59). Every one of those purchases is a queue, a cash drawer and a reconciliation.

**CoDi has accounts, not merchants.** By November 2025 there were **22.1 million validated CoDi
accounts** and **18.6 million operations** since launch, with **4.4 million operations in 2025**.
At the close of 2025 only **1,081 merchants** were enrolled through **56 third-party developers**,
and 86 government entities accepted it ([Banxico, Informe Anual 2025, pp. 19–20](https://www.banxico.org.mx/publicaciones-y-prensa/informe-anual-sobre-las-infraestructuras-de-los-me/%7BDF8FE964-F97C-1B2D-777B-B026EF74C9CF%7D.pdf);
figures reported by [El Economista, 28 Sep 2026](https://www.eleconomista.com.mx/sectorfinanciero/codi-cumple-siete-anos-operacion-viene-nuevo-impulso-pagos-electronicos-20260928-835786.html)).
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

- The most common complaint about Oxxo checkout is that the second register rarely opens, and a
  branch with 18 registers still runs a queue ([Merca2.0, 24 Jun 2025](https://www.merca20.com/el-oxxo-mas-productivo-tiene-hasta-18-cajas-pero-sigue-lleno/)).
- Self-checkout arrived at Oxxo and shoppers celebrated paying without waiting for a cashier
  ([Merca2.0, 16 Jan 2025](https://www.merca20.com/consumidores-celebran-la-llegada-del-autocobro-en-oxxo/)).
- 91% of Mexican respondents in a 10-country survey say that finding the product and making a
  quick purchase is important when deciding how to shop in store; 68% are more inclined to shop
  with stores that use technology to improve the in-person experience ([SOTI, 2025 retail report,
  n = 1,000 in Mexico](https://soti.net/media/zb0l3zm2/soti-industry-report-the-rise-of-social-commerce-turning-tech-driven-browers-into-influenced-buyers-a4-web.pdf)).

What we do not have is a **public Mexican measurement that isolates queue walk-outs**. We found no
source we can cite for "X% of shoppers abandon a basket at a discount store", so we claim no lost
sales and the calculator excludes them. For scale only, and explicitly **not as a claim**: one
basket a day that never reaches a till is 365 × MXN 94.90 = about **MXN 34,600 a year per store**
at the public 3B average ticket. That arithmetic is why sales is the first-order term and why
instrumenting walk-outs is the first measurement job (§6).

### 3.2 Second: staff hours freed (the modelled number)

We model a discount supermarket store with published Tiendas 3B figures and label every input.
The inputs that are not public are assumptions, and the calculator exposes them:

| Input | Value | Status | Where it comes from |
|---|---|---|---|
| Stores in the chain scale | **3,346** | Public | Tiendas 3B at 31 Dec 2025 ([4Q25 release](https://www.sec.gov/Archives/edgar/data/1978954/000119312526102363/tbbb_4q25_earnings_relea.htm)) |
| Baskets per store per day | **675** | Derived, conservative | 825 million transactions in 2025 ÷ 3,346 stores ÷ 365 days = 675.5, rounded down. Using the year-end store count as the denominator understates a mature store, because stores opened during 2025 count for the whole year but sold for only part of it |
| Average ticket | **MXN 94.90** | Public | 4Q25 release (up 11.0% from MXN 85.40 in 2024) |
| Staff minutes saved per basket | **0.9** (base) | Assumption | The shopper scans and pays; staff supervise and verify. Not measured in a store: this is the number to instrument first |
| Loaded staff cost per minute | **MXN 0.98** | Public wage, assumed load | MXN 315.04 a day ÷ 480 minutes × 1.5. Wage: [Conasami, 2026 minimum](https://www.gob.mx/conasami/articulos/se-publican-en-el-diario-oficial-de-la-federacion-los-salarios-minimos-vigentes-a-partir-del-1-de-enero-de-2026); the 1.5 for IMSS, benefits and holidays is an assumption. The exact wage gives MXN 0.9845; the model uses 0.98, which understates the value by about 0.5% instead of inflating it |
| Operating days per month | **30** | Assumption | Simplifies the comparison; no holidays or seasonality |
| Al Tiro subscription | **MXN 499** per store per month | Business assumption | The proposed "Sucursal" price in [`BUSINESS_MODEL.md`](BUSINESS_MODEL.md), not a market price |

| Scenario | Minutes per basket | Hours freed per store per day | Value per store per day | Value per store per month | Subscription as % of value |
|---|---|---|---|---|---|
| Conservative | 0.4 | 4.5 h | MXN 264.60 | MXN 7,938.00 | 6.3% |
| Base | 0.9 | 10.1 h | MXN 595.35 | MXN 17,860.50 | 2.8% |
| Aggressive | 1.4 | 15.8 h | MXN 926.10 | MXN 27,783.00 | 1.8% |

The money is rounded half-up to the centavo at the daily value and then multiplied by 30, which is
what the calculator does; a test pins the two together. At the Tiendas 3B chain scale (3,346
stores) the base scenario is **33,878 staff hours freed per day** and **MXN 59,761,233 of monthly
value** against **MXN 1,669,654 in subscriptions**. The share does not change with scale because
the price is per store.

Read the base row as: *"about ten staff hours a day per store, more than one 8-hour shift, for a
flat MXN 499 a month and no commission on sales."* The subscription is worth about 8.5 staff hours
a month, so it pays for itself with the first hours freed. The point is not the exact peso in a
model whose key input is an assumption. It is the order of magnitude between the value of a staff
hour and the price of the software. The calculator labels this amount **valor del tiempo de
personal**, never revenue: it is the freed minutes valued at the loaded minute cost, and the page
says so.

**Why these numbers are not a promise.** 0.9 minutes per basket is a planning assumption, the 1.5
load factor is an assumption, and 675 baskets is a conservative derived average. The model prices
one thing only: staff minutes. It does not add a commission, a fee per payment or a share of sales.

### 3.3 Third: less cash handling

Cash is still how 85% of purchases of MXN 500 or less are paid (§1), and a MXN 94.90 average
ticket means most discount-store baskets sit in that band. Every cash basket is counting, change,
a cash-drawer reconciliation and a deposit. Tiendas 3B's own payment moves point the same way: it
ended its payment-terminal relationship in 4Q25 (a MXN 230 million write-off it says it is
pursuing legally) and then piloted accepting only cash and CoDi in some stores, with the CEO
describing it as a test, not a chain-wide policy
([4Q25 release](https://www.sec.gov/Archives/edgar/data/1978954/000119312526102363/tbbb_4q25_earnings_relea.htm);
[Bloomberg Línea, 13 Aug 2026](https://www.bloomberglinea.com/latinoamerica/mexico/tiendas-3b-hasta-donde-ira-la-prueba-de-aceptar-solo-pagos-con-qr-y-efectivo/);
[El Economista, 3 Aug 2026](https://www.eleconomista.com.mx/finanzaspersonales/tiendas-3b-cobrara-efectivo-codi-cuanto-te-cuesta-pagar-tarjeta-comercios-20260803-826381.html)).

We do **not** put a peso value on cash handling: we found no verifiable Mexican cost per cash
basket, so the calculator does not model it. The direction is public; the number is not.

## 4. Tiendas 3B as a case study (public record)

Tiendas 3B is the hard-discount chain that motivated the product. The public record at 31 December
2025:

| Fact | Value | Source |
|---|---|---|
| Stores | 3,346 (+574 net in 2025, +21%) | 4Q25 release |
| Total revenue 2025 | MXN 78,153 million (+36.1%) | 4Q25 release |
| Transactions 2025 | 825 million (+23.0%) | 4Q25 release |
| Average ticket 2025 | MXN 94.90 (+11.0%) | 4Q25 release |
| Private-label share | 58.2% of merchandise sales | 4Q25 release |
| Payment-terminal relationship | Terminated in 4Q25; MXN 230 million receivable written off; processing migrated to one of Mexico's three largest banks | 4Q25 release; Bloomberg Línea |
| Cash and CoDi pilot | Some stores stopped accepting credit and debit cards; the CEO called it "solo una prueba" that would not be extended massively | Bloomberg Línea, 13 Aug 2026; El Economista, 3 Aug 2026 |

Why this is a useful case and not a claim: 3B runs very low tickets and high transaction counts
(675 baskets a store a day, MXN 94.90 each), and it has publicly moved away from card terminals
toward cash and CoDi. That is exactly the merchant profile Al Tiro targets. It does not make 3B a
customer, and it does not mean a card-free policy is chain-wide: public reports differ on how many
stores took part, and the company itself described it as a test.

**What the case does not say.** It does not say 3B has a queue problem we can measure, that it
endorses self-checkout, or that it would deploy Al Tiro. It says the basket size, the store count
and the payment direction are public, which is enough to size the opportunity.

## 5. Other discount chains and venues (public facts only)

The same problem is visible across Mexican retail. Al Tiro has no relationship with any of these
companies; they are public examples of formats where checkout speed is a stated concern.

| Where | Public fact | Why it matters | Source |
|---|---|---|---|
| Bodega Aurrera (Walmart's discount format) | Self-checkout arrived in 2021; Walmex operated 2,733 Bodega Aurrera, 338 Walmart, 104 Walmart Express and 176 Sam's Club stores in Mexico at 2Q26 (3,351 total) | The discount format has already taught shoppers to scan their own basket | [Merca2.0, 22 Sep 2026](https://www.merca20.com/mientras-bodega-aurrera-y-walmart-apuestan-por-cajas-de-autopago-en-sams-los-socios-pueden-comprar-desde-su-celular-sin-filas-ni-cajas-gracias-a-scan-go/) |
| Walmart, Aurrerá, Casa Ley | Self-checkout implemented across these Mexican supermarket chains; 71% of active adopters cite speed and 53% cite fewer lines as their reason to use it | Speed is the adoption driver, not novelty | [ITESM, Centro de Comercio Detallista, Jun 2025](https://centrocomerciodetallista.tec.mx/sites/g/files/vgjovo1571/files/Autopago.pdf) |
| Oxxo (convenience) | Self-checkout rolled out; the most common checkout complaint is long lines and a single open register | Convenience formats feel queue pain at the smallest basket | [Merca2.0, 16 Jan 2025](https://www.merca20.com/consumidores-celebran-la-llegada-del-autocobro-en-oxxo/); [Merca2.0, 24 Jun 2025](https://www.merca20.com/el-oxxo-mas-productivo-tiene-hasta-18-cajas-pero-sigue-lleno/) |
| Sam's Club | Scan & Go lets members scan and pay from their phone, without going through a register | Phone-as-scanner is already an accepted behaviour in Mexico | [Merca2.0, 22 Sep 2026](https://www.merca20.com/mientras-bodega-aurrera-y-walmart-apuestan-por-cajas-de-autopago-en-sams-los-socios-pueden-comprar-desde-su-celular-sin-filas-ni-cajas-gracias-a-scan-go/) |
| Government offices, mass transit and education | CoDi's enrolled merchants are mainly retail chains, department stores, financial and education services, state and municipal governments and mass-transit operators; 86 government entities accept CoDi | The rails already reach venues outside supermarkets; the missing piece is the checkout experience | [Banxico, Informe Anual 2025, pp. 19–20](https://www.banxico.org.mx/publicaciones-y-prensa/informe-anual-sobre-las-infraestructuras-de-los-me/%7BDF8FE964-F97C-1B2D-777B-B026EF74C9CF%7D.pdf) |
| Stadiums | Estadio Banorte installed cashless payment systems and mobile points of sale to move food and drink lines faster | Venues are already buying "pay somewhere other than a single till" | [Estadio Banorte, 24 Nov 2025](https://www.estadiobanorte.com.mx/noticias/mas-alimentos-mas-bebida-descubre-las-nuevas-areas) |

**Venues remain a hypothesis.** We found no public, representative measurement of queue
abandonment at Mexican stadiums, museums or campus cafeterias. The mechanics fit (a phone, a QR, a
receipt checked in one scan), but the volume is unmeasured and this document does not claim it.

## 6. What we have not measured

Being explicit matters more than a big number:

- **No store has run Al Tiro in production.** The 0.9 minutes and the 1.5 load factor are
  planning assumptions. The merchant metrics screen (#35) exists to replace them with measured
  baskets, self-checkout share and check outcomes.
- **No lost-sales figure.** Queue walk-outs are real in discount retail, but we found no public
  Mexican measurement that isolates them. The one-basket arithmetic in §3.1 is explicitly not a
  claim, and the calculator excludes lost sales.
- **No cash-handling cost.** We do not price the handling that stops when a basket is paid with
  CoDi; no verifiable Mexican per-basket cost was found.
- **No measured conversion** from cash to CoDi. The claim is that the software removes friction,
  not that it changes shopper habits on its own.
- **The 675 baskets** are a conservative derived average, not a store-level measurement, and the
  scenario table is a sizing exercise, not a forecast.
- **The subscription price is a proposal.** MXN 499 is the model in `BUSINESS_MODEL.md`, not a
  price in the market.
- **No partnership.** 3B is a case study; no chain, venue, bank, pey or Banco de México has
  endorsed, piloted or partnered on this project.

## 7. Why the model is sustainable

Al Tiro charges a **flat subscription**, never a commission
([`docs/BUSINESS_MODEL.md`](BUSINESS_MODEL.md)). Sales go straight into the merchant's own pey
account: Al Tiro never holds, routes or splits the money. That keeps the unit economics simple
(one shared deployment, multi-tenant by `storeId`) and the incentive aligned: the store keeps
100% of every peso it sells, and pays only for the software that saves it staff minutes.

## 8. Sources

All sources were opened and checked on 2026-12-04. Each entry says what it supports.

1. **INEGI / CNBV, *Encuesta Nacional de Inclusión Financiera 2024*.** Table "Medio de pago
   utilizado con más frecuencia por monto de compra", p. 59: 85% of purchases of MXN 500 or less
   paid in cash; 73% for purchases above MXN 500. [PDF](https://www.cnbv.gob.mx/Inclusi%C3%B3n/Anexos%20Inclusin%20Financiera/Reporte_ENIF2024.pdf)
2. **Banco de México, *Informe Anual sobre las Infraestructuras de los Mercados Financieros
   2025*.** Pp. 19–20: 32 SPEI participants offering CoDi, 56 third-party developers, 1,081
   enrolled merchants (1,059 through an institution or developer + 22 developers) and 86
   government entities; merchant sectors. [PDF](https://www.banxico.org.mx/publicaciones-y-prensa/informe-anual-sobre-las-infraestructuras-de-los-me/%7BDF8FE964-F97C-1B2D-777B-B026EF74C9CF%7D.pdf)
3. **El Economista, *CoDi cumple siete años de operación; viene nuevo impulso a pagos
   electrónicos*, 28 Sep 2026.** 22.1 million validated accounts (Nov 2025), 18.6 million
   operations since launch, 4.4 million in 2025, the 1,081 merchants / 56 developers figure and
   the *Ley de Economía Digital* measures (three clicks, static QR, QR at supermarket checkout
   screens). [Article](https://www.eleconomista.com.mx/sectorfinanciero/codi-cumple-siete-anos-operacion-viene-nuevo-impulso-pagos-electronicos-20260928-835786.html)
4. **Tiendas 3B (BBB Foods Inc.), *4Q25 and Full Year 2025 Earnings Release*, filed 11 Mar
   2026.** 3,346 stores (+574 in 2025), MXN 78,153 million revenue (+36.1%), 825 million
   transactions (+23.0%), average ticket MXN 94.90 (+11.0%), private label 58.2%, termination of
   the payment-terminal provider and the MXN 230 million write-off. [SEC filing](https://www.sec.gov/Archives/edgar/data/1978954/000119312526102363/tbbb_4q25_earnings_relea.htm)
5. **Merca2.0, *Mexicanos gastan más en Tiendas 3B: el ticket promedio sube 11% y llega a 94.9
   pesos*, 31 Mar 2026.** Secondary confirmation of the 2025 ticket, store count and sales.
   [Article](https://www.merca20.com/mexicanos-gastan-mas-en-tiendas-3b-el-ticket-promedio-sube-11-y-llega-a-94-9-pesos/)
6. **Bloomberg Línea, *Tiendas 3B: ¿hasta dónde irá la prueba de aceptar solo pagos con QR y
   efectivo?*, 13 Aug 2026.** Some stores stopped taking cards and accept cash and CoDi; the CEO
   says it is a test that will not be extended massively; the card-terminal relationship ended
   and processing moved to one of Mexico's three largest banks. [Article](https://www.bloomberglinea.com/latinoamerica/mexico/tiendas-3b-hasta-donde-ira-la-prueba-de-aceptar-solo-pagos-con-qr-y-efectivo/)
7. **El Economista, *Tiendas 3B sólo cobrará en efectivo o CoDi*, 3 Aug 2026.** The chain's public
   announcement that accepting cards "es caro", and the consumer debate it triggered.
   [Article](https://www.eleconomista.com.mx/finanzaspersonales/tiendas-3b-cobrara-efectivo-codi-cuanto-te-cuesta-pagar-tarjeta-comercios-20260803-826381.html)
8. **Conasami, *Se publican en el DOF los salarios mínimos vigentes a partir del 1 de enero de
   2026*, 9 Dec 2025.** MXN 315.04 per day in the general minimum-wage zone (13.0% increase).
   [gob.mx](https://www.gob.mx/conasami/articulos/se-publican-en-el-diario-oficial-de-la-federacion-los-salarios-minimos-vigentes-a-partir-del-1-de-enero-de-2026)
9. **Merca2.0, *Consumidores celebran la llegada del autocobro en Oxxo*, 16 Jan 2025.** Oxxo's
   self-checkout rollout and the shopper reaction. [Article](https://www.merca20.com/consumidores-celebran-la-llegada-del-autocobro-en-oxxo/)
10. **Merca2.0, *El Oxxo más productivo tiene hasta 18 cajas pero sigue lleno*, 24 Jun 2025.**
    Queue complaint and the 18-register branch that still queues. [Article](https://www.merca20.com/el-oxxo-mas-productivo-tiene-hasta-18-cajas-pero-sigue-lleno/)
11. **Merca2.0, *Mientras Bodega Aurrera y Walmart apuestan por cajas de autopago, en Sam's los
    socios pueden comprar desde su celular*, 22 Sep 2026.** Bodega Aurrera self-checkout since
    2021, Walmex store counts at 2Q26, and Sam's Scan & Go. [Article](https://www.merca20.com/mientras-bodega-aurrera-y-walmart-apuestan-por-cajas-de-autopago-en-sams-los-socios-pueden-comprar-desde-su-celular-sin-filas-ni-cajas-gracias-a-scan-go/)
12. **ITESM, Centro de Comercio Detallista, *Cajas de autocobro: beneficios y casos*, Jun 2025.**
    Self-checkout at Walmart, Aurrerá and Casa Ley; 71% of active adopters cite speed and 53%
    fewer lines; the finding that self-checkout needs human assistance. [PDF](https://centrocomerciodetallista.tec.mx/sites/g/files/vgjovo1571/files/Autopago.pdf)
13. **SOTI, *2025 retail report*, survey of 12,000 consumers in 10 countries (1,000 in Mexico).**
    P. 13: 91% of Mexican respondents say quick product finding and purchase is important in
    store; p. 17: 68% are more inclined to shop with stores that use technology in person.
    [PDF](https://soti.net/media/zb0l3zm2/soti-industry-report-the-rise-of-social-commerce-turning-tech-driven-browers-into-influenced-buyers-a4-web.pdf)
14. **Estadio Banorte, *Más alimentos y bebida: descubre las nuevas áreas*, 24 Nov 2025.**
    Cashless payment systems and mobile points of sale to speed food service at a venue.
    [Article](https://www.estadiobanorte.com.mx/noticias/mas-alimentos-mas-bebida-descubre-las-nuevas-areas)
