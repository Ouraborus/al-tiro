# Hackathon constraints — Hackatón México 2026

Source: https://hackatonmexico.com/reglas (read on 2026-12-14). If the official
rules change, the official rules win; update this file.

All times are Mexico City (UTC−6). Deadlines can only be extended, never moved
earlier.

## Key dates

| Milestone | Date |
|---|---|
| Kick-off | Nov 14 |
| Bounties published | by Nov 30 |
| **Application (postulación) closes** | **Dec 15, 23:59** |
| **Submission closes** | **Dec 15, 23:59** |
| Results | Dec 19 |
| Keep demo, video and repo available at least until | results (recommended: Jan 31, 2027) |

Postulación and Entrega close at the same time; the Portal timestamp is the only
valid one. Our original internal target was everything submitted by **Dec 10**.

## Eligibility and team

- Individuals 18+ (15–17 need written guardian consent sent to legal@pey.mx).
- One account per person, real name, verified email. ID, CURP or RFC may be
  requested to verify eligibility or pay prizes.
- Teams of 1–10 people. The Representative creates the project, is the only formal
  contact and receives prizes. The member list freezes when Postulación closes
  and can only shrink.
- All members are jointly responsible: one violation can disqualify the project.

## Application (postulación, closes Dec 15, 23:59)

- Name, short description (what it is and **how it uses CoDi via the pey API**),
  category if any, full member list.
- A project that was not applied for cannot be submitted.
- Sensitive topics must be declared in the Portal when applying; the Organizers
  answer through legal@pey.mx.

## Mandatory pey / CoDi integration

- Functional integration of the pey API: generate **at least one CoDi Payment
  Request** (QR, push notification or link) **and react to its result** (e.g.
  webhooks).
- Must work in the **production environment**. Simulated or decorative
  integrations do not count.
- The project name must not suggest it is an official pey or Banco de México
  product (no "CoDi" or "pey" in our name).

## Credentials and money

- The production API is free during the hackathon.
- Credentials belong to one adult team member, who is responsible for their use.
- Collecting real money requires a legal entity or an individual with business
  activity, their own CLABE and pey validation. **Approval before the deadline is
  not guaranteed — request it immediately.** (Account registration with Banxico
  can take up to ~5 business days.)

## Security

- Do not store data that must not be stored.
- Protect credentials: **never in public repositories or client-side code.**
- Report incidents within 24 hours.
- Testing for vulnerabilities is forbidden without written authorization.

## Prohibited business types and practices

- Forbidden without official permits and written pey authorization: gambling,
  remittances, credit or deposit-taking, **pharmacies**, financial entities,
  vulnerable activities above legal thresholds.
- Forbidden without exception: adult content, narcotics, weapons, pyramid
  schemes, crypto-asset trading, selling personal data or official documents,
  counterfeits.
- Alcohol and tobacco only with licences. Donations only to authorized
  recipients.
- Forbidden: misleading the payer, unsolicited mass charges, phishing, charging
  to accounts other than the credential holder's, reverse engineering, reselling
  or competing with the API. Direct dispersal to third parties is allowed;
  concentrating payments for other businesses is not.

Rules §7.4: projects that resell API access, offer it as their own service to
third parties, or build infrastructure that replaces or competes with the pey API
are not admitted. Points of sale, management systems, e-commerce and
reconciliation tools **are** admitted.

**Implications for Al Tiro (platform model, see `docs/BUSINESS_MODEL.md`):**

- Al Tiro is POS + management software. Each merchant connects **its own** pey
  account; sales go straight to the merchant. Al Tiro never holds, routes or splits
  sales and never charges per CoDi request.
- Al Tiro earns a flat software subscription from merchants, billed separately.
- During the hackathon real charges happen only in the team's store, Kati (entry code `kati`),
  registered at `/alta` like any merchant's (#340). Kati's charges settle into the CoDi account
  provided by the Hackatón; the team's own account (`01**2055`) is the payer in the recorded
  charge (`docs/evidence/production-test.md`). The seeded `demo` store is fictional and always
  simulated. **No other merchant's credentials are used with pey**: every other store registered
  at `/alta` runs in demo mode, where the merchant can try the whole connection, but the key is
  checked by the simulated verifier only, never sent to pey, stored or logged, and shoppers pay
  with the simulated bank. `LIVE_PAYMENT_STORES` (unset: no store may charge; on the public demo
  it is set to Kati's store id, see `docs/OPERATIONS.md`) decides which stores may use a pey
  account, enforced in the use cases, the gateway resolver and at boot (#31).
  <!-- HACKATHON(#31): remove after Hackatón México 2026 -->
- **The demo discount is real and visible (#330, ADR-0024).** On the public demo
  (`APP_ENV=debug`) every basket is charged `DEMO_DISCOUNT_CHARGE` (default MXN 0.01) instead of
  the shelf total. On Kati the charge is real money into the CoDi account provided by the
  Hackatón; on the simulated `demo` store the same amount runs on the simulated bank. The shopper
  sees `Subtotal`, `Descuento de demostración` and `Total a pagar` before paying, so the discount
  is never hidden. The store's real prices, receipts' subtotals and audit checks stay real; only
  the charged amount is small. In production the feature cannot be built: turning it on stops
  the boot.
- The demo store is fictional. Tiendas 3B is a public case study, never presented
  as a partner or customer, and we never charge on their behalf.
- Demo catalog excludes alcohol, tobacco and pharmacy items.
- No consultation with legal@pey.mx (#31, closed). This is the team's reading of the rules, not
  legal advice. §7.7 asks a team **with doubts** to consult before applications close. Al Tiro is
  a point of sale and management system (allowed by §7.4); during the hackathon the only real
  charges are Kati's, which settle into the CoDi account provided by the Hackatón; the team's own
  account is the payer in the recorded charge; no other merchant's credentials are used with pey;
  and the subscription is a software fee, never a price per CoDi charge. Reasoning in
  `docs/BUSINESS_MODEL.md` §"Rules decision". If a new doubt appears before Dec 15, 23:59, §7.7
  applies again.

## Prior work, AI and third parties

- Only work done between Nov 14 and the submission deadline is evaluated.
  Researching ideas beforehand is fine.
- Prior code or content is allowed if we have the right to use it and **declare
  it** (what existed before vs what we built). Undeclared work is presumed new.
- AI use is allowed with no obligation to declare it; the team is responsible for
  the result.
- Third-party libraries and services are allowed within their licences →
  keep `DECLARACION.md` up to date.
- A project may enter other contests if declared and the CoDi integration is new.

## Required deliverables (submission portal)

1. Name and description, **max 500 words**, explicitly explaining how the pey API
   is used.
2. **Public demo**: link accessible without invitation. If login is required,
   include test credentials.
3. **Demo video, max 3 minutes**, public or accessible by link, showing the full
   flow of a CoDi charge generated by the project, from the Payment Request
   (Mensaje de Cobro) to the project's reaction to its result. No professional
   quality is required; it must show the project working.
4. Repository or source files (optional). Public, or private with read access.
5. Declaration of prior and third-party components (or a statement that there
   are none).
6. Test instructions, **max 1000 words**.
7. Final member list, identical to the portal.

- Languages: Spanish or English.
- Optional materials (pitch, site, metrics) must be public links or private
  links with the credentials needed to view them.
- No late submissions. Content freezes at the deadline.

## Evaluation

| Criterion | Weight |
|---|---|
| Use of CoDi and the pey API | 30% |
| Impact and relevance | 25% |
| Technical execution | 15% |
| Experience and design | 15% |
| Originality | 15% |

- Each criterion scored 1–10 and weighted. At least two judges per project.
- Judges may request a live demo of up to 20 minutes.
- Tie-breakers: CoDi score, then impact, then the jury chair.

## Disqualification causes

- Incomplete submission, or demo/video not working at the deadline.
- Prohibited business types or API misuse.
- Plagiarism, or submitting a different project from the one applied for.
- Undeclared prior work. Duplicate submissions.
- **False information, including unverifiable metrics or partnerships.**
- Code of conduct violations.
- Not answering an authorship verification request within 48 hours.
- Sanctions can be applied even after results.

## Intellectual property

- The team keeps ownership. Organizers get a free, non-exclusive licence to
  promote the hackathon (source code excluded).
- Bounties require assigning the economic rights of the specific bounty
  deliverable only.

## Prizes

- Over MXN 1M in total value (cash, AI credits, cloud credits). Details in the
  separate "Documento de Premios".
- Paperwork within 15 calendar days; cash via SPEI within 30 days, subject to
  income tax withholding. Credits are non-transferable.

## Compliance checklist (verify before submitting)

- [ ] Applied in the portal before Dec 15, 23:59 (Postulación and Entrega close together)
- [x] Real CoDi charge generated in production and reacted to via webhook: the 2026-12-01 MXN 1.00
      charge settled by the verified webhook; six real charges in total, including five Kati
      MXN 0.01 charges (2026-12-11/14) evidenced by buyer history, receipts and the video's staff
      verdict (`docs/evidence/production-test.md`; pey transaction ids and a direct webhook log
      for the Kati charges `[pendiente]`)
- [x] Public demo URL works on mobile without invitation; test credentials listed
      (`https://al-tiro.onrender.com/entrar`, one login and the four demo roles, in `README.md`;
      the reviewer account enters `/staff`)
- [x] Video ≤ 3 min shows the full CoDi charge (155.3 s; ready and public on the landing page,
      with the 2026-12-14 Kati bank comprobante, receipt and staff verdict; YouTube upload and
      portal link pending, #29/#208)
- [x] Description ≤ 500 words, explains pey usage explicitly (494 words by `wc -w`;
      `docs/submission/descripcion.md`, counted in `docs/submission/README.md`)
- [x] Test instructions ≤ 1000 words (988 words by `wc -w`;
      `docs/submission/instrucciones-de-prueba.md`, counted in `docs/submission/README.md`)
- [x] `DECLARACION.md` complete and linked (runtime, data, development tooling, video)
- [x] Judges have read access to the repo (public: <https://github.com/Ouraborus/al-tiro>)
- [x] No secrets in the repo or client bundle (checked 2026-12-01: `.env` untracked, API key
      absent from `apps/pwa/dist`)
- [x] No pey/Banxico/3B branding implying an official product or partnership (notice in
      `README.md`)
- [x] Every number in our materials is sourced (`docs/IMPACT.md` §1 and §4–§8;
      `docs/EVALUATION_MAP.md`), and we publish no savings estimate of our own
- [x] Member list written in `docs/submission/equipo.md`: Katia Rodríguez García and Esteban
      Cardona Álvarez (roles and contact `[pendiente]` for the owner to complete)
- [ ] Member list matches the portal (the owner confirms when applying)
- [ ] Demo, video and repo stay available until at least Jan 31, 2027 (required at
      least until results)
