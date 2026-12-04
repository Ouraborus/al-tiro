# ADR-0016 — CFDI invoicing through an authorized PAC, merchant as issuer

Status: **proposed** (2026-12-02). Issue: #121. Research and sources: #120. Provider choice and real
adapter: #132. Open fiscal questions: #128. The motive-04 reissue below is designed but **not
implemented** in the current build: it needs nominative invoicing (#124) first, and the unwired
`ReissueGlobalInvoice` use case was removed in #189. The design stays here for #124/#126.

## Context

Merchants must issue CFDI 4.0. Al Tiro's receipt is a proof of payment, not a fiscal document (#82
H5). Research in #120 established that:

- Only an **authorized PAC** can stamp a CFDI; becoming one is a separate SAT authorization with
  guarantees and audits, out of reach and out of scope for a POS product.
- PACs offer **multi-issuer APIs** for platforms that invoice on behalf of many taxpayers: each
  merchant registers its own CSD and the platform issues with it.
- SAT expects the CFDI to be issued in the same act and place as the sale and says only referring the
  client to a web page does not meet the obligation (criterion 1/CFF/NV). The shopper's phone is our
  point of sale, so invoicing belongs in checkout.
- In 2026 SAT revoked or started revoking PACs that together validated about a fifth of national
  invoicing. A single hard-wired provider is a business-continuity risk.

## Decision

1. **The merchant is the issuer.** Every CFDI carries the merchant's RFC and is sealed with the
   merchant's CSD. Al Tiro is the software and processes fiscal data on the merchant's behalf
   (*persona encargada*, LFPDPPP 2025). Al Tiro never stamps and never invoices in its own name.
2. **`InvoicingGateway` port** in the application layer: `registerIssuer`, `issue`, `cancel`,
   `status`. Two adapters minimum (AGENTS.md §2.4): `FakeInvoicingGateway` now, a real PAC adapter in
   #132, and a second real PAC as fallback. One contract suite
   (`apps/api/test/contracts/invoicing-gateway.contract.ts`) runs against all of them.
3. **Money stays in centavos on the port.** Tax amounts are `base × rate` rounded half-up to the
   centavo (`taxAmount`), rates are integer parts per million. Conversion to CFDI decimals and the
   Anexo 20 rounding happen only inside real adapters.
4. **Shared draft rules** (`checkCfdiDraft`) are part of the contract: every adapter rejects the same
   malformed drafts with `invalid-draft` before calling a provider. Registry checks (RFC exists, name,
   régimen and CP match) are the PAC's, reported as `receiver-mismatch:<field>`.
5. **Scoped by store, idempotent per store and invoice id.** A CSD is registered for one store, a
   draft is stamped only with the CSD its own store registered, and `cancel`/`status` take the asking
   store and treat another store's UUID as `not-found` (AGENTS.md §2.10). A retried `issue` with the
   same `(storeId, invoiceId)` returns the first CFDI and never stamps twice.
6. **CSD custody: pass-through.** `registerIssuer` hands the `.cer`, `.key` and password to the PAC and
   returns only the certificate number, RFC and validity. Al Tiro stores no key material. Trade-off:
   switching PAC needs the merchant to upload the CSD again (or a second registration at onboarding
   when the fallback PAC is wired).
7. **SAT cancellation rules in the contract:** motive `01` needs the replacing UUID, which the real
   adapter sends as `FolioSustitucion`. For motive `04` the port also requires the reissued global
   invoice, only as our own check that the procedure ran in order; the real adapter must **not** send
   it to the PAC, because SAT takes a substitution folio for `01` only. A CFDI never replaces itself.
   Above MXN 1,000 and after 24 h a named receiver must accept (`pending-acceptance`); global invoices
   and generic RFCs never need acceptance. No cancellation after the month the annual return is due
   (end of March for personas morales, April for personas físicas), counted in the store's time zone
   (#146, #153; `America/Mexico_City` for a draft that predates the zone).
8. **Off by default.** `INVOICING_PROVIDER=off` wires no gateway, so no use case can invoice.
   `INVOICING_PROVIDER=fake` is refused unless `ADAPTERS=fake`: production can never hand a shopper a
   CFDI without fiscal validity.

## Consequences

- Invoicing use cases (#122 to #126, #130) can be built and tested end to end with the fake before a
  provider is chosen.
- The fake's XML is labelled as fake and is never valid before SAT.
- The first version supports IVA and IEPS computed on the same line base, at rates up to 300 % (IEPS
  on tobacco is 160 %). Not supported yet: IVA calculated on a base that includes IEPS, and IEPS
  charged per unit (`Cuota`). #123 decides whether the catalog needs them.
- Tax rounding (`taxOn`: `base × rate`, half-up to the centavo) lives in the domain, so the catalog
  (#123) and the port use the same rule.
- Products carry an optional, merchant-confirmed `TaxProfile` (#123) with **IVA only** (16 %, 0 %,
  exempt, not subject). Shelf prices include IVA; `splitTaxIncluded` derives the CFDI base and IVA and
  reports a rounding difference of at most one centavo (about 14 % of prices at 16 %). The PAC
  adapter absorbs it (#134).
- IEPS is deferred to #137: art. 12 LIVA puts IEPS inside the IVA base, rates of 100 % or more break
  the one-centavo bound, and whether a reseller to the public breaks IEPS out at all goes to #128.
  The port keeps the `IEPS` tax shape for that work. Border-region IVA (8 %) is not modelled.
- The global invoice (#125) is built in the domain (`buildGlobalInvoice`) from the period's receipts
  without a nominative CFDI. Periods (daily, weekly Monday to Sunday, biweekly 1–15 and 16–end,
  monthly) are computed in America/Mexico_City and **never cross a month boundary**, because
  `InformacionGlobal` names one month: a week spanning two months becomes two periods. Each receipt
  becomes one concept per IVA treatment (`01010101`, `ACT`, "Venta", `NoIdentificacion` = receipt id),
  split once per concept, so rounding is at most one centavo per concept (#134). Both choices are
  conservative readings of SAT's filling guide, to confirm with the advisor (#128). Tax data is
  snapshotted on each cart line when the product is added (#141), so an invoice uses the rate in
  force at the sale; lines stored before that fall back to the catalog's current data. The flip
  side: correcting a wrongly confirmed rate in the catalog does not fix sales already made; their
  CFDI must be cancelled and reissued with an explicit correction (#126). Periods follow the
  store's own Mexican time zone, `America/Mexico_City` by default (#146): border zones keep US
  daylight saving, so a day can last 23 or 25 hours. The zone is sent with the first invoicing
  profile and is locked once any global invoice record exists, because moving period boundaries would leave sales uninvoiced or
  invoiced twice at the switch.
- A sale already in a stamped global invoice that a shopper wants invoiced nominatively follows the
  motive-04 procedure (`ReissueGlobalInvoice`; designed for #126, removed as unreachable code in
  #189 until #124 can trigger it):
  1. reissue the global without the sale, related to the original with `TipoRelacion 04` and keyed
     `<periodKey>-r<n>-<digest>`;
  2. cancel the original with motive 04.

  The `<digest>` (8 hex digits) identifies the receipts the replacement keeps, so two different
  drafts never share a PAC idempotency key.
  Each step is saved before the next; the intent is recorded only after the request validates, and a
  `sent` flag is written before the replacement goes to the PAC. A repeated request resumes and,
  because the PAC answers the same CFDI for the same key, does not stamp twice; a PAC answer that does
  not match the draft stops with `replacement-mismatch` for an operator. A definitive refusal drops the
  intent only if no earlier call sent that key; otherwise the intent stays for an operator. One lease
  owner per request (from the id generator), so two requests in the
  same process exclude each other as two instances do. It is refused within an hour of the art. 29-A
  deadline (so the cancellation still lands) and, for RESICO issuers, after the month the global was
  issued. For RESICO the sources disagree (art. 113-G V LISR: month of issue; RMF 2023 rule 3.13.35:
  until day 17 of the next month; SAT's 2026 cancellation guide: the art. 29-A deadline); we apply
  the strictest until the advisor answers (#128). It is also refused when the global would be left empty, a
  case SAT's guidance does not settle (#128). #124 calls it before stamping the nominative CFDI.
- Production use waits for #132 (provider, sandbox numbers) and #128 (advisor answers).

## Alternatives considered

- **Become a PAC:** authorization, guarantees and audits; not viable.
- **Merchant's own portal after the sale:** costs more for the merchant (#120, section 9) and, if it is
  the only option offered, is the practice SAT's criterion describes as improper.
- **Store the CSD in our encrypted `SecretStore` (ADR-0006):** makes PAC switching seamless but turns
  Al Tiro into a holder of every merchant's signing key. Rejected for now; revisit with #132 if the
  fallback PAC needs it.
