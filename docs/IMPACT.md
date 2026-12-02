# Impact case

Al Tiro exists because the CoDi rails are ready and the tills are not. Mexico already has
instant, free, interbank QR payments; what a store still lacks is software that turns a
shopper's phone into a checkout lane. This document states the problem with sources, models the
merchant value with every assumption labelled, and is explicit about what we have **not**
measured.

## 1. The problem, in three sourced facts

**Cash still owns the small purchase.** In 2024, 85% of purchases of MXN 500 or less were paid in
cash ([INEGI, ENIF 2024, via CNBV](https://www.cnbv.gob.mx/Inclusi%C3%B3n/Anexos%20Inclusin%20Financiera/Reporte_ENIF2024.pdf)).
Every one of those purchases is a queue, a cash drawer and a reconciliation.

**CoDi has accounts, not merchants.** By November 2025 there were **22.1 million validated CoDi
accounts** and **18.6 million operations** since launch, with **4.4 million operations in 2025**.
At the close of 2025 only **1,081 merchants** were enrolled through **56 third-party
developers**, and 86 government entities accepted it
([Banxico, Informe Anual 2025, as reported by El Economista](https://www.eleconomista.com.mx/sectorfinanciero/codi-cumple-siete-anos-operacion-viene-nuevo-impulso-pagos-electronicos-20260928-835786.html)).
The bottleneck is not the payment network. It is merchant software: a shop that accepts CoDi at
the till today needs a bank app, a printed QR and a person reconciling by hand.

**The legislative push is coming.** The *Ley de Economía Digital* package proposes static QR in
small shops and QR on supermarket checkout screens, with easier CoDi payment "in three taps"
from any bank app
([El Economista, 28 Sep 2026](https://www.eleconomista.com.mx/sectorfinanciero/codi-cumple-siete-anos-operacion-viene-nuevo-impulso-pagos-electronicos-20260928-835786.html)).
A store that adopts self-checkout now is ready for that; one that waits will do it under
pressure.

## 2. Who feels it

| Who | Today | With Al Tiro |
|---|---|---|
| Shopper | Queues at the till, especially at peak hours, for a basket of two or three items | Scans while walking, pays from their bank app, leaves with a verifiable receipt |
| Cashier | Repeats the same two motions (scan, charge) all shift | Supervises self-checkout lanes and helps where needed |
| Store | Pays cashier minutes for every basket, and loses baskets to queue walk-outs | Same floor space, more lanes, staff redeployed to restocking and attention |
| Shopper's bank | Cannot reach small merchants through CoDi | Reaches them through the store's own pey account |

## 3. The value, modelled (not measured)

We modelled a discount supermarket store using **published averages from Tiendas 3B**, the
hard-discount chain that already accepts only cash or CoDi and that motivated this project:
**3,346 stores**, **MXN 78,153 million** in 2025 sales and an **average ticket of MXN 94.9**
([Tiendas 3B, 2025 results, as reported by Merca2.0](https://www.merca20.com/tiendas-3b-rompe-record-abre-574-tiendas-en-2025-y-ya-supera-las-3300-sucursales/);
[4Q25 earnings release](https://www.sec.gov/Archives/edgar/data/1978954/000119312526102363/tbbb_4q25_earnings_relea.htm)).
The cost of a staff minute uses the 2026 minimum wage of **MXN 315.04 per day** in the general
zone ([Conasami](https://www.gob.mx/conasami/articulos/se-publican-en-el-diario-oficial-de-la-federacion-los-salarios-minimos-vigentes-a-partir-del-1-de-enero-de-2026)).

| Assumption | Value | Why |
|---|---|---|
| Baskets per store per day | **674** | `78,153M / 3,346 stores / MXN 94.9 / 365 days`. Derived from the figures above; using the year-end store count biases it **upward**, because stores opened during the year sold for fewer days |
| Loaded staff cost per minute | **MXN 0.98** | `315.04 / 480 minutes × 1.5`, where 1.5 covers IMSS, benefits and holidays. The load factor is an assumption |
| Staff minutes saved per basket | **0.9** | The shopper scans and pays; staff only supervise and verify. Not measured in a store: it is the number to instrument first |
| Operating days per month | 30 | Simplifies the comparison |

| Scenario | Minutes saved per basket | Hours freed per store per day | Value per store per month | Al Tiro subscription | Subscription as % of value |
|---|---|---|---|---|---|
| Conservative | 0.4 | 4.5 h | MXN 7,966 | MXN 499 | 6.3% |
| Base | 0.9 | 10.1 h | MXN 17,924 | MXN 499 | 2.8% |
| Aggressive | 1.4 | 15.7 h | MXN 27,882 | MXN 499 | 1.8% |

Read the base row as: *"about one cashier shift per store per day, for a flat fee of MXN 499 a
month and no commission on sales"*. The point is not the exact peso. It is the order of
magnitude between the value of a staff hour and the price of the software.

## 4. What we have not measured

Being explicit matters more than a big number:

- **No store has run Al Tiro in production.** The 0.9 minutes and the 1.5 load factor are
  planning assumptions. The merchant metrics screen (#35) exists to replace them with measured
  baskets, self-checkout share and check outcomes.
- **No lost-sales figure.** Queue walk-outs are real in discount retail but we have no source
  that isolates them, so we do not claim a number.
- **No measured conversion** from cash to CoDi. The claim is that the software removes friction,
  not that it changes shopper habits on its own.
- **The 674 baskets** inherit the bias of the year-end store count; treat the table as a sizing
  exercise, not a forecast.

## 5. Why the model is sustainable

Al Tiro charges a **flat subscription**, never a commission
([`docs/BUSINESS_MODEL.md`](BUSINESS_MODEL.md)). Sales go straight into the merchant's own pey
account: Al Tiro never holds, routes or splits the money. That keeps the unit economics simple
(one shared deployment, multi-tenant by `storeId`) and the incentive aligned: the store keeps
100% of every peso it sells, and pays only for the software that saves it staff minutes.

## 6. Sources

1. INEGI/CNBV, *Encuesta Nacional de Inclusión Financiera 2024* — 85% of purchases ≤ MXN 500 paid in cash: [PDF](https://www.cnbv.gob.mx/Inclusi%C3%B3n/Anexos%20Inclusin%20Financiera/Reporte_ENIF2024.pdf)
2. Banco de México, *Informe Anual sobre las Infraestructuras de los Mercados Financieros 2025* — CoDi participants, merchants and developers: [PDF](https://www.banxico.org.mx/publicaciones-y-prensa/informe-anual-sobre-las-infraestructuras-de-los-me/{DF8FE964-F97C-1B2D-777B-B026EF74C9CF}.pdf)
3. El Economista, *CoDi cumple siete años de operación* (28 Sep 2026) — 22.1M accounts, 18.6M operations, 4.4M in 2025, 1,081 merchants, legislative push: [article](https://www.eleconomista.com.mx/sectorfinanciero/codi-cumple-siete-anos-operacion-viene-nuevo-impulso-pagos-electronicos-20260928-835786.html)
4. Tiendas 3B, 2025 results — 3,346 stores, MXN 78,153M sales, MXN 94.9 average ticket: [4Q25 release](https://www.sec.gov/Archives/edgar/data/1978954/000119312526102363/tbbb_4q25_earnings_relea.htm), [Merca2.0 summary](https://www.merca20.com/tiendas-3b-rompe-record-abre-574-tiendas-en-2025-y-ya-supera-las-3300-sucursales/)
5. Conasami, *Salarios mínimos 2026* — MXN 315.04 per day, general zone: [gob.mx](https://www.gob.mx/conasami/articulos/se-publican-en-el-diario-oficial-de-la-federacion-los-salarios-minimos-vigentes-a-partir-del-1-de-enero-de-2026)
