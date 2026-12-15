# Market study — what the public data says about Al Tiro's opportunity

This study is built only from figures registered in the [figure register](evidence/figure-register.md)
(IDs such as `A1` or `T5` point to its rows). Every figure has a definition, a cut-off date, a
publication date and a primary source there; [market-research-gaps.md](evidence/market-research-gaps.md)
lists what could not be verified. It deliberately publishes **no TAM, SAM or SOM** and **no
savings estimate**: the inputs a defensible market-size calculation would need are not measured
(§5). The case study is [IMPACT.md](IMPACT.md), and the same four headline figures appear on the
landing at `/#mercado`.

## 1. The gap: many accounts, few enrolled merchants

**The supply side is already built.** At 17 November 2025, Banco de México's CoDi microsite
reported **22,103,832 validated accounts** (`A1`): accounts that can generate payment requests and
are linked to an enrolled device. The same page reported **18,653,982 operations** and
**MXN 17,447.3 million** from launch to that date (`A4`, `A5`); the annual report counts **4.4
million operations in 2025** (`A6`), and the SIE daily series reaches **22,738,595 operations** and
**MXN 21.4 billion** by 2 December 2026 (`A20`, `A21`). The same SIE series records **21,095,709
validated accounts from 24 May 2020** (`A18`, a flow since the series start, not the 22.1 M total)
and, at 2 December 2026, **2,980,205 accounts with at least one payment** and **1,151,065 with at
least one collection** (`A19`).

**The merchant side is thin.** At the close of 2025 there were **1,081 enrolled merchants**
(`A8`): 1,059 enrolled through a financial institution or a third-party developer, plus 22
merchant developers. They were served by **56 third-party developers** (`A11`), **32 SPEI
participants** offered CoDi (`A12`) and **86 government entities** implemented it (`A13`). At the
close of 2025, **only 0.5% of beneficiary accounts** belonged to merchants or government entities
(`A15`), even though those accounts received **86.2% of the operations** (`A16`). The annual
report describes the enrolled merchants as mainly retail chains, department stores, education and
financial services, state and municipal governments, and mass transit.

**What the gap does and does not mean.** The figures describe a distribution gap: the accounts
and the rails exist, but the number of businesses accepting CoDi is small relative to the number
of accounts. They also describe a usage gap. Only **2.534 million accounts** had made at least one
payment (2,533,596 at that date in SIE CF882) and **1,094,521** had made at least one collection
by 17 November 2025 (`A2`, `A3`), and Banxico counts **279.4 thousand accounts active in 4Q25**
(`A14`): most validated accounts are not used regularly. This is **not** a conversion funnel — accounts are not users, and 1,081 merchants
is not a share of all Mexican retailers. No public dataset we found counts the merchant universe
by segment; that is why this study does not size it.

**Freshness note.** Banxico has not refreshed the published account total since 17 November 2025.
Its daily SIE series runs through 2 December 2026 but reports flows; press reported 23.2 million
accounts at 27 July 2026 from Banxico data with no official page publishing that total. The
register explains why we publish the directly published total (`A1`) and not the press lead
(`A23`), and why the 20.6 M and 21.79 M leads are not totals (`A24`, `A25`).

## 2. Cash still owns the small purchase

The ENIF 2024 asks which payment method people report using most frequently by purchase amount.
For purchases of **MXN 500 or less, 85% said cash**; for purchases above MXN 500, **73%** (`E1`,
`E2`). The survey measures reported behaviour, not transactions, so we say "85% of people
surveyed", not "85% of purchases".

The small-ticket profile is visible in the public record of Tiendas 3B, a hard-discount chain used
here only as a public case study. In 2025 it had **3,346 stores** (`T1`), **825 million
transactions** (`T4`) and an **average ticket of MXN 94.90** (`T5`): a purchase well inside the
band where cash is the most frequent payment method. Its public record also shows the direction
of travel: it ended its payment-terminal relationship in 4Q25 with a **MXN 230 million write-off**
(`T7`), and in August 2026 it piloted accepting only cash and CoDi in some stores, which its CEO
called "solo una prueba" (`T8`, press-only). The 3Q26 release reports **3,765 stores** at
30 September 2026 (`T9`).

The inference Al Tiro draws is narrow: for a purchase like 3B's average ticket (MXN 94.90), the
most frequently reported payment method is cash (85% for purchases of MXN 500 or less), and CoDi
is a public rail that can accept that basket without a card terminal. We do not claim that
shoppers will switch, or that a cash basket costs a specific amount to handle.

## 3. Self-checkout is already familiar in Mexican retail

The behaviour Al Tiro asks for — a shopper scanning their own basket — is not novel in Mexico:

- Walmex reported **2,733 Bodega Aurrera, 338 Walmart Supercenter, 104 Walmart Express and 176
  Sam's Club** stores in Mexico at 30 June 2026 (**3,351** in total; `W1`). Press reports date
  Bodega Aurrera self-checkout to 2021 and Sam's Club Scan & Go in Mexico to 15 July 2021 (`W3`,
  `W4`, press-only); the 3Q26 report counts 3,389 stores in Mexico (`W2`).
- An ITESM retail-centre study of 323 shoppers found **71% of active self-checkout adopters cite
  speed** and **53% fewer lines** as reasons to use it (`I1`). The study also notes that
  self-checkout needs human assistance, which is the model Al Tiro's staff verification is built
  around.
- SOTI's 2025 survey of 12,000 consumers in 10 countries (1,000 in Mexico) found **91% of Mexican
  respondents** say finding the product and making a quick purchase is important when deciding how
  to shop in store, and **68%** are more inclined to shop with stores that use technology to
  improve the in-person experience (`S1`).
- Press reports describe Oxxo self-checkout and queue complaints (`O1`, press-only) and Estadio
  Banorte's cashless payment systems and mobile points of sale (`B1`, the venue's own
  announcement).

Speed and fewer lines are the reasons shoppers give for using self-checkout; the same two
pressures are what Al Tiro's scan-while-walking, pay-with-CoDi, one-scan-exit flow is designed
against. None of these sources measures a queue walk-out rate or the effect of Al Tiro.

## 4. The bottleneck this points to

The payment network is not the missing piece: CoDi has 22.1 million validated accounts at
17 November 2025, a functioning SPEI rail and a growing operations base. What a small merchant still lacks is the
checkout layer: a cheap, mobile-first way to let a shopper scan a basket, pay with CoDi into the
merchant's own account, and leave with a receipt staff can verify. That is the layer Al Tiro
builds. The public figures support the *shape* of the opportunity — many accounts, few enrolled
merchants, cash in small tickets, self-checkout already accepted — and they do not prove its
size.

## 5. What is not measured (and why there is no TAM/SAM/SOM)

- **No merchant universe by segment.** There is no public count of the small retailers that
  accept CoDi or could accept it, split by format or basket size. The 1,081 enrolled merchants are
  a count of CoDi enrolment, not of the market.
- **No lost-sales figure.** Queue walk-outs are visible in press reports, but we found no
  representative Mexican measurement that isolates them; the one-basket arithmetic in
  [IMPACT.md](IMPACT.md) §3.1 (365 × MXN 94.90 = MXN 34,638.50) is explicitly not a claim.
- **No cash-handling cost.** No verifiable Mexican per-basket cost of handling cash was found.
- **No measured conversion.** No source measures how many cash payers switch to CoDi because a
  self-checkout lane exists.
- **No active-user series for merchants.** The public series count validated accounts, accounts
  with at least one payment or collection, and devices; they do not count merchants by activity.
- **No savings estimate.** Al Tiro publishes none: the merchant value is what each store's own
  receipts show in `/panel`.
- **No partnership.** Tiendas 3B, Walmex, Oxxo, Banxico, pey and the other names here are public
  examples or sources, not customers, pilots or partners.

A TAM/SAM/SOM built on these gaps would be a chain of assumptions presented as a measurement.
The study therefore stops at the registered facts and says where they end.

## 6. How to re-verify

Follow the "How to re-verify" section at the top of the [figure register](evidence/figure-register.md)
and the owner checklist in [market-research-gaps.md](evidence/market-research-gaps.md). In short:
codi.org.mx for the last published account total; SIE CF881–CF885 for the latest daily data;
the current *Informe Anual* for merchants, developers, participants and active accounts; ENIF for
cash; Tiendas 3B's latest SEC release and Walmex's latest quarterly report for retail. When a
figure changes, update `market-figures.ts`, the register, `IMPACT.md`, `descripcion.md`,
`EVALUATION_MAP.md`, this study and both READMEs together; the landing unit tests fail if the page
and the module disagree.
