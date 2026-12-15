# Merchant onboarding: connecting a merchant's own CoDi account

Status: **implemented end to end**: per-store accounts and secrets (#96–#98), merchant accounts
and store registration (#99), the merchant connect/refresh/rotate/disconnect flow (#100, #101,
#109) and the screenshot-verified screens under `/alta` and `/alta/pagos/:storeId`. Open items:
email verification (#111) and password reset (#112) for password-only accounts, and an automated
pre-live verification charge.
<!-- HACKATHON(#31): remove after Hackatón México 2026 -->
**During the hackathon** this flow runs in **demo mode** for every store outside
`LIVE_PAYMENT_STORES` (unset by default; on the public demo it is set to Kati's store id; decision
in #31, `docs/BUSINESS_MODEL.md`): `/alta/pagos` says so before the merchant pastes anything, the
key is checked by the simulated verifier only (never sent to pey), nothing is stored, the account
reaches a simulated `ACTIVE` state and the store stays `demo`. Kati, the team's store registered
at `/alta`, is the only live store on the public demo; its charges settle into the CoDi account
provided by the Hackatón. The states below describe the flow for an allowed store
(`LIVE_PAYMENT_STORES=*` after the hackathon).

Everything here is either quoted from pey's documentation (links inline) or explicitly marked as
an assumption.

Owner: the team representative. Read together with `docs/BUSINESS_MODEL.md` (money flow),
`docs/ARCHITECTURE.md` (ports and multi-tenancy) and `docs/integrations/pey.md` (pey API
details).

## 1. The rule that decides everything

A merchant's sales are paid **into the merchant's own bank account**, with the merchant's own
pey account and the merchant's own API key. Al Tiro creates the CoDi Payment Request, reacts to
the webhook and issues the receipt; it never receives, holds, routes or splits the money.

That is what `docs/BUSINESS_MODEL.md` promises for every merchant onboarded through this flow,
and the reason onboarding is **not** "Al Tiro adds a CLABE to Al Tiro's pey account": it is "the
merchant connects their own account and delegates the *charging* to Al Tiro". During the
hackathon Kati is the exception: its charges settle into the CoDi account provided by the
Hackatón (below).

**Hackathon exception.** The only live store on the public demo is Kati, the team's store
registered at `/alta`; its connected CoDi account is the one provided by the Hackatón, and the
team's own account (`01**2055`) is the payer in the recorded charge
(`docs/evidence/production-test.md`). Every other store runs in demo mode.

## 2. Does Al Tiro need its own pey account?

Not for merchant sales. Yes for its own revenue, if it collects it in CoDi.

| Purpose | Whose pey account and API key | Notes |
|---|---|---|
| CoDi sales of a merchant's store | **The merchant's** | Mandatory. One account and one key per merchant. During the hackathon the only live store is Kati, whose connected account is the CoDi account provided by the Hackatón. |
| Kati's real CoDi charges | Destination: the CoDi account provided by the Hackatón (`01**5713` in the recorded charge) | In that charge the team's own account (`01**2055`) is the payer and the Hackatón-provided account is the destination. The seeded `demo` store is always simulated. |
| Al Tiro's flat software subscription | **Al Tiro's own** CLABE | Separate account, separate key, separate webhook. Never used for sales. Optional: the subscription can be billed by any other means. |
| Test bank account from pey's tutorial | The team's | `012180015826225713`, activates immediately, money is not refunded. Testing only. |

Two consequences worth stating out loud:

- Al Tiro can operate with **zero** pey credentials of its own and still charge every merchant,
  provided each merchant hands over their own key.
- The moment one deployment-wide key is used for more than one merchant, both merchants'
  sales land in the same account. That is the platform model the rules forbid, so the single
  `PEY_API_KEY` in `apps/api/src/main/config.ts` is a **demo-only** limitation, not the target
  design.

## 3. The only allowed onboarding model

**Merchant-owned account and key (model A).**

1. The merchant owns a pey profile, registers their own CLABE as a `codi` payment account and
   creates the API key linked to it.
2. The merchant configures the webhook on that key to point at Al Tiro.
3. The merchant hands Al Tiro the API key and the `whsec_…` webhook secret once, through a
   secure channel.
4. Al Tiro stores them encrypted behind a `SecretStore` port and charges only into that
   account.

Why not "Al Tiro registers the merchant's CLABE under Al Tiro's key" (model B):

- The `bank.account.updated` webhook reports `ownerType: API_KEY` and `ownerId` = the key that
  registered the account, so the account would be **owned by Al Tiro's key**, not the merchant.
- pey's rule is explicit: "Direct dispersal to third parties is allowed; concentrating payments
  for other businesses is not" (`docs/HACKATHON_CONSTRAINTS.md`). One key holding every
  merchant's CLABE is exactly that concentration, and it breaks §7.3(c).
- The merchant could not revoke Al Tiro's access without asking Al Tiro.
- Hackathon §"Credentials and money": credentials belong to one adult team member who is
  responsible for their use. That person should be the merchant, not the platform.

Model B is only acceptable for the fictional demo store, where the "merchant" and the team are
the same legal person.

## 4. What registering a CLABE in CoDi actually is

At pey (<https://portal.pey.mx> → **Finanzas** → payment account of type `codi`):

| Field | Value | Notes |
|---|---|---|
| `alias` | e.g. `Kati BBVA` | Internal label |
| `name` | Full legal name of the account holder | Use the name printed on the bank statement |
| `clabe` | 18 digits | Check digit must be valid and **the bank must have CoDi enabled** |
| `entity` | `PERSON` or `BUSINESS` | Legal nature of the holder |
| `taxId` | RFC, 13 (person) / 12 (business) | Optional, recommended |

The account starts `PENDING`, then `PROCESSING`, and becomes `ACTIVE` (or `ERROR`) after
registration with Banxico. **Up to 5 business days.** Only `ACTIVE` accounts can receive
payments; `ERROR` carries an `errorMessage`. The ULID `id` returned is the `bankAccountId` used
when creating charges. A `bank.account.updated` webhook fires only on the transition to
`ACTIVE` (pey docs: [Register Bank
Account](https://docs.pey.mx/docs/api/register-bank-account/), [Bank
Account](https://docs.pey.mx/docs/types/bank-account/), [Bank Account
Updated](https://docs.pey.mx/docs/webhooks/bank-account/updated/)).

Eligibility, from the hackathon rules: a legal entity or an individual **with business
activity**, their own CLABE and pey validation. Collecting real money before that approval
lands is not allowed.

## 5. Onboarding lifecycle

```text
draft ──signup──▶ demo ──merchant registers CLABE──▶ account_pending
                                                         │
                                    (up to 5 business days, out of our hands)
                                                         ▼
                                              account_active ──credentials──▶ live
                                                         │                        │
                                                    ERROR (fix data)        suspended
```

| State | Store `paymentMode` | Payment gateway | What the merchant sees (`/alta`, connect at `/alta/pagos/:storeId`) |
|---|---|---|---|
| `demo` | `demo` | Simulated provider | "Tu tienda ya funciona con pagos simulados. Conecta tu cuenta CoDi para cobrar de verdad." (`/alta` stores list leads to step 2) |
| `account_pending` | `demo` | Simulated | "Estamos esperando a tu banco (hasta 5 días hábiles)." |
| `account_active` | `demo` | Simulated | Step 2 (`/alta/pagos/:storeId`): create the key and the webhook, with the one URL to paste and fields to hand over the key and secret. |
| `live` | `live` | The merchant's `PeyCodiGateway` | "Ya cobras con CoDi en tu cuenta." |
| `suspended` | `demo` (the paths that suspend degrade it) | `store-not-connected`: no charge is attempted | "Tu cobro con CoDi está en pausa." with the reason and "Revisar de nuevo" / "Actualizar datos de cobro" / "Dar de baja" |
| `disconnected` | `demo` | Simulated provider | The connect form again, with the webhook URL to paste into pey |

Design decisions behind the table:

- A store is **never** created in `live` state: onboarding starts in `demo`, so a new merchant
  can use the product before their bank approves the account (`Store.register` already does
  this; `/v1/stores` says "collects with the simulated provider").
- No live store exists out of the box: `LIVE_PAYMENT_STORES` is unset by default, so every store
  starts in `demo`. On the public demo the list names Kati's store id: Kati is the team's store,
  registered at `/alta` like any merchant's (#340), and charges real CoDi into the CoDi account
  provided by the Hackatón. The seeded `demo` store stays simulated.
- `account_pending` is a UI state derived from pey's `codiStatus`; we do not invent our own
  banking status.
- **The catalog copy is authorized, never guessed (#296).** A new store may start from a copy
  of an existing catalog, but only from a store the same merchant already owns or from a
  *catalog template* the deployment injects: the fictional `demo` store in `APP_ENV=debug`, none
  in a production tenant deployment (ADR-0021). The source is resolved and authorized **before**
  the store is saved, so a refused copy leaves no orphan store behind and a public entry code
  never lets one tenant read another merchant's catalog. `GET /v1/merchant/stores` reports the
  template as `catalogTemplate: { entryCode } | null`; the PWA sends `copyCatalogFrom` only
  while it is non-null. In production a new store starts with an empty catalog and `/alta` works.
- Going `live` is an explicit, audited action, not a side effect of storing a secret.
- **Suspension** is a flag on the `PaymentAccount` (`suspendedAt` + `suspensionReason` =
  `key-rejected | account-error | merchant`), not a fourth `paymentMode`: the store is degraded
  to `demo` and checkout refuses with `store-not-connected` before calling pey. `key-rejected` (pey answered 401/403 on a charge or a refresh) is fixed by reconnecting a
  new key; `account-error` (pey reports the CoDi account `ERROR`, delivered by
  `bank.account.updated`) is cleared by a later `ACTIVE` or by "Revisar de nuevo" once the bank
  data is fixed; a `live` store only comes back after a refresh proves the key valid and the
  account `ACTIVE`.
- **Offboarding** deletes the three secret refs (`api-key`, `webhook-secret`,
  `webhook-secret.previous`), forgets the account and returns the store to `demo` (idempotent). The admin/merchant process is documented in `docs/OPERATIONS.md`.

## 6. Data and secrets

Store (tenant record) keeps the minimum needed to render and to reconcile:

Implemented as `PaymentAccount` on the `Store` (`packages/domain/src/merchant/payment-account.ts`):

| Field | Example | Why |
|---|---|---|
| `provider` | `pey` | Only CoDi provider wired |
| `apiKeyId` | ULID or `null` | Which key owns the account; routes webhooks (#96). Unique per store |
| `bankAccountId` | ULID or `null` | Sent as `bankAccountId` on every charge when set (#98) |
| `secretRef` | `store/<storeId>/pey` | Prefix in the secret store: `<ref>/api-key`, `<ref>/webhook-secret`. Never the secret itself |
| `webhookUrl` | `https://<host>/v1/webhooks/payments` | What we handed out, for support |
| `codiStatus` | `PENDING` \| `PROCESSING` \| `ACTIVE` \| `ERROR` | Mirrored from pey (#101 keeps it fresh) |
| `suspendedAt` | timestamp or `null` | When the account stopped being able to charge |
| `suspensionReason` | `key-rejected` \| `account-error` \| `merchant` or `null` | Why; the screen explains it, no new payment mode |
| `connectedAt` | timestamp | Audit |

Not stored yet (support/fiscal, not needed for the hackathon build): `alias`, `bankName`, `clabeLast4`,
`holderName`, `entity`, `taxId`.

Do **not** store the full CLABE, the API key or the webhook secret in the store record,
logs, URLs or the client bundle (AGENTS.md §10). The secret store is a port:

- `EncryptedSecretStore` (AES-256-GCM, ciphertext in SQLite, [ADR-0006](adr/0006-secret-store-encryption.md)):
  every merchant's key and secret, production. `ADAPTERS=production` refuses to boot without
  `SECRETS_MASTER_KEY` (#177); fake/sandbox fall back to an in-memory store with a warning.
- `EnvSecretStore` was removed in #340 when the team's store moved to `/alta`; there are no
  deployment-level credentials to fall back to. The wired adapters are `EncryptedSecretStore`
  (production, SQLite) and `InMemorySecretStore` (fake/sandbox).
- Contract tests run the same suite against every adapter, proving they are interchangeable.

Handoff of the key and secret happens once, over a temporary secret link or a password-manager
share, never chat or email, and the merchant can rotate or revoke at any time from their pey
portal. Revoking must degrade the store to a clear error state, not fail silently.

## 7. Runtime wiring

1. `PaymentGatewayResolver.forStore(storeId)` (port in
   `apps/api/src/application/ports/payment-gateway-resolver.ts`) reads the store record and:
   - `demo` → the simulated provider;
   - `live` → a `PeyCodiGateway` built **for that store** from its decrypted key, secret and
     base URL (`PeyGatewayFactory`). There is no deployment-wide gateway: a live store without
     its own usable credentials is `store-not-connected`, never charged through another account.
2. The factory caches gateways per store (they hold in-memory idempotency maps), keyed by a
   hash of the credentials and destination, so a rotated key, secret or bank account builds a
   fresh gateway and the stale one is never used. Requests created with the old key settle by
   their webhook, not by status polling (the new key cannot list the old key's transactions);
   the rotation overlap (ADR-0010, #109) keeps the retired `whsec_…` verifying deliveries for 24 h
   while charging always uses the new key.
   A store may only read credentials under its own namespace (`store/<storeId>/…`):
   `Store.connectPaymentAccount` refuses a foreign ref and the factory re-checks it.
3. Webhooks are routed by `apiKeyId` (#96): the key the delivery claims picks the store, that
   store's own gateway verifies the signature, and the verified event's `apiKeyId` must be the
   store's key, so one merchant's secret can never settle another merchant's checkout. One URL,
   `POST /v1/webhooks/payments`, serves every merchant; `/v1/webhooks/payments/{storeId}` stays
   as a fallback for deliveries without a known key. Both properties are under test
   (`handle-payment-webhook-routing.test.ts`, `webhook-routing.test.ts`).
4. `bank.account.updated` arrives on the same URLs. `HandleProviderWebhook` routes it by its
   claimed `type` (routing only, never trusted), the store is found by `apiKeyId` and then by
   `bankAccountId` (`stores.bank_account_id`, migration 9), and the delivery is authenticated
   with that store's `whsec_…` (`PaymentAccountWebhookParser`). `ERROR` suspends the account,
   `ACTIVE` clears an `account-error` suspension; a verified delivery for an unknown store is
   acknowledged and logged rather than retried. Rotation with the 24 h overlap is implemented
   (#109, ADR-0010).
5. `bankAccountId`: sent on `/codi/qr` and `/codi/pn` when the store's account names one;
   without it pey uses the key's default account (#98).
6. One API key, one webhook per merchant: pey ties the webhook URL and signing secret to the
   key. That is the physical reason onboarding is per merchant and cannot be batched.
7. Nothing in the browser: the key and the secret exist only in the API process.

## 8. What exists today, and what is missing

| Piece | Today | Missing |
|---|---|---|
| `Store` aggregate, `paymentMode: 'demo' \| 'live'`, entry code | Done (`packages/domain/src/merchant/`), with `merchantId` and a `PaymentAccount` (#96, #98, #99) | — |
| Store registration from `/alta` | Done, requires a merchant session, starts `demo` (#99); a catalog is copied only from the merchant's own store or the deployment template (#296) | — |
| Store discovery | `GET /v1/merchant/stores` lists the signed-in merchant's stores with their payment summary (#107); `/alta` and `/panel` read it instead of the device record | — |
| Product catalog by barcode | `GET`/`PUT`/`DELETE /v1/merchant/stores/{storeId}/products/by-barcode/{barcode}` loads a product the store did not have, renames and reprices the one it has (idempotently, keeping its tax data) or removes it from the catalog with a soft delete (#333, #386); the seller scans the shelf and types the name and real price | A bulk import or a write tool in the MCP server |
| Resolver by store | `StoreAwarePaymentGatewayResolver` + `PeyGatewayFactory`: one gateway per store from its own credentials (#98) | — |
| Secret storage | `SecretStore` encrypted at rest (#97); the connect endpoint writes the merchant's key and secret (#100) | — |
| Webhook per store | Routed by `apiKeyId`, verified with the store's own secret (#96, #98) | — |
| Merchant authentication | Email + password (scrypt) and opaque 12 h sessions (#99, [ADR-0008](adr/0008-merchant-auth.md)); sign-in and sign-up are rate limited per identity and per IP (#110); the browser keeps the session in an HttpOnly cookie with CSRF-protected mutations (#116, [ADR-0011](adr/0011-merchant-session-cookie.md)); "Continuar con Google" creates a passwordless account or links a verified email to one (#117, [ADR-0012](adr/0012-google-sign-in.md)); a password account answers `account-requires-password` until email verification (#111, #173) | Email verification (#111) and password reset (#112) for password-only accounts are follow-ups |
| Connect step in `/alta` | Step 2 shows the webhook URL, stores the credentials and follows the CoDi activation (#100) | An automated MXN 0.01 verification charge before going live |
| Account status feedback | `bank.account.updated` webhook moves `codiStatus`; "Revisar de nuevo" re-reads `GET /bank-account/{id}` (#101) | A scheduled poll independent of the webhook |
| Suspension | Key rejection and CoDi `ERROR` suspend the account; checkout refuses before calling pey; the screen shows the reason (#101, [ADR-0009](adr/0009-payment-account-suspension-and-offboarding.md)); `RunMaintenance` logs one `store suspended for too long` error per store after 24 h (#115) | — |
| Offboarding | "Dar de baja" in `/alta/pagos` and `DELETE …/payment-account`: secrets deleted, store back to `demo`, idempotent (#101) | — |
| Rotation | "Cambiar mis llaves" (`POST …/payment-account/rotate`) verifies the new key, replaces the pair, keeps the retired `whsec_…` for a 24 h overlap and shows the deadline; an hourly job deletes it (#109, [ADR-0010](adr/0010-webhook-secret-rotation.md)) | A pre-rotation verification charge for the new key |

The runtime supports several live merchants, each with its own key, secret and account (proved
by `apps/api/test/integration/two-live-stores.test.ts`), and a merchant connects their own
account from `/alta/pagos` (#100, #101). During the hackathon only Kati, the team's store
registered at `/alta`, charges real money; the `demo` store never moves money
(`docs/HACKATHON_CONSTRAINTS.md`). Kati's charges settle into the CoDi account provided by the
Hackatón. Its webhook is the store's own URL shown at `/alta/pagos/:storeId`
(`/v1/webhooks/payments/{storeId}`), and each live store uses the key and webhook secret saved
from the app (#340); the old shared `store-demo` key path is not used to charge.

## 9. Acceptance criteria and tests (#33)

1. A new store can be registered at `/alta` and take simulated payments with no pey credentials.
2. The merchant screen gives the exact webhook URL
   (`https://<host>/v1/webhooks/payments`, the same for every merchant), the fields to fill in pey, and one field
   each for the API key and the `whsec_…` secret, with copy that explains the 5-day wait
   (es-MX, `docs/UX_WRITING.md`).
3. Two `live` stores with different keys send charges to their own accounts; a webhook signed
   with store A's secret is rejected for store B (integration test, fake provider).
4. A store can go `demo → live` without a redeploy, and back to `demo` when the merchant
   revokes the key.
5. Secrets never appear in logs, API responses, the PWA bundle, or the store snapshot.
6. A real MXN 0.01 charge from each newly connected store is recorded in
   `docs/integrations/pey.md` (date, `transactionId`, then expiry/reconciliation observed).
7. `docs/ARCHITECTURE.md` port table and `docs/api/openapi.json` updated in the same PR.

## 10. Offboarding and rotation

- Merchant asks to leave → revoke the API key in their pey portal, then use "Dar de baja mi
  cuenta de cobro" in `/alta/pagos` (or `DELETE /v1/merchant/stores/{storeId}/payment-account`).
  The API deletes the API key, the webhook secret and any retired webhook secret from the secret
  store, forgets the account and
  suspension, returns the store to the simulated provider, and is idempotent. Receipts stay
  verifiable: they are our signature, not pey's.
- A store whose key stops working is suspended automatically (`key-rejected`) or by pey's
  `ERROR` webhook (`account-error`); see the runbook in `docs/OPERATIONS.md`. Reconnecting a new
  key clears the suspension.
- Rotation is **not** the same as offboarding. "Cambiar mis llaves" in `/alta/pagos`
  (`POST /v1/merchant/stores/{storeId}/payment-account/rotate`, #109) verifies the new key with
  pey, copies the current webhook secret to `<secretRef>/webhook-secret.previous`, stores the new
  pair and shows when the retired secret stops being accepted (`WEBHOOK_SECRET_OVERLAP_MS`,
  24 h by default). Delivery for a payment created before the rotation therefore still settles,
  and charging only ever uses the new key. A second rotation inside the window replaces the
  previous slot. The hourly maintenance job deletes the retired ref at the deadline; see
  [ADR-0010](adr/0010-webhook-secret-rotation.md) and the runbook in `docs/OPERATIONS.md`.
  The merchant must paste the **same per-store webhook URL** into pey for the new key, because
  pey configures the URL per key and the retired key id no longer routes to the store.
- Never delete a store that has settled checkouts: `Checkout` and `Receipt` records are the
  merchant's audit trail.

## 11. Open questions for after the hackathon

#31 closed the hackathon side without a consultation: during the hackathon only Kati, the team's
store registered at `/alta`, charges real money (`LIVE_PAYMENT_STORES` is set to its store id on
the public demo), and its charges settle into the CoDi account provided by the Hackatón (see
`docs/BUSINESS_MODEL.md` §"Rules decision"). These questions matter before other merchants charge
real money through Al Tiro, under pey's API terms:

1. May a merchant hand their API key to a third-party POS? Which clause of the pey terms
   governs it?
2. Must the `name` / `taxId` on the bank account match the pey profile, or only the bank
   account holder?
3. Who counts as the "credential holder" of the hackathon rules when the merchant owns the key
   and Al Tiro operates it?
4. Fees for the merchant after the hackathon, and who pays them.
5. Is a delegated / scoped credential planned (so the merchant never hands over a full key)?

## 12. Merchant-facing checklist (what we send the merchant)

Texto para el comercio, en español y sin jerga:

1. Ten a la mano tu CLABE (18 dígitos), tu RFC y tu nombre legal completo tal como aparecen en
   tu estado de cuenta.
2. Entra a <https://portal.pey.mx> → **Finanzas** → crea una cuenta de pago de tipo **CoDi** y
   registra tu CLABE. Tarda hasta 5 días hábiles en quedar activa.
3. Cuando esté activa, en **Desarrollador** crea una API key y vincúlala a esa cuenta.
4. En esa llave, abre la configuración de webhooks y pega esta URL:
   `https://<host>/v1/webhooks/payments`. Copia el secreto que empieza con `whsec_…`
   (solo se muestra una vez).
5. Mándanos la API key y el secreto por el enlace seguro que te compartimos. No los pongas en
   WhatsApp ni en correo.
6. Nosotros hacemos un cobro de prueba de $0.01 a tu cuenta y te confirmamos que todo quedó
   conectado.

## 13. Invoicing setup (CFDI)

Optional and off unless the deployment sets `INVOICING_PROVIDER` (ADR-0016). The API is
implemented against an `InvoicingGateway` port, but only the simulated PAC is wired
(`INVOICING_PROVIDER=fake`); a real PAC adapter is pending (#132) and the console screen is #139.

| Step | Endpoint | Notes |
|---|---|---|
| Read the setup | `GET /v1/merchant/stores/{storeId}/invoicing` | `available` says whether this deployment has a PAC; `state` is `not-configured`, `external`, `needs-certificate`, `active`, `certificate-not-yet-valid` (the CSD's validity starts later) or `certificate-expired` |
| Issuer profile and who invoices | `PATCH /v1/merchant/stores/{storeId}/invoicing` | RFC, name exactly as registered at SAT, régimen, place-of-issue CP, and `mode`: `al-tiro` or `external` (another POS/ERP invoices these sales, so the same sale never lands in two global invoices). Changing the RFC drops the CSD on record. Optional `timeZone` (`America/Mexico_City` by default; `America/Cancun`, `America/Mazatlan`, `America/Hermosillo`, `America/Tijuana`, `America/Ciudad_Juarez`, `America/Ojinaga`, `America/Matamoros`): global invoice periods follow it. **Send it with the first profile:** once the store has any global invoice record (they appear within an hour of choosing `al-tiro`, even for empty periods) the zone is locked (`invoicing-time-zone-locked`, 409) |
| CSD | `POST /v1/merchant/stores/{storeId}/invoicing/certificate` | `.cer`, `.key` (base64) and the key password, handed to the PAC. Al Tiro keeps only the certificate number and validity; the key and password are never stored or logged. We never ask for the e.firma |

Errors: `invoicing-unavailable` (no PAC or unreachable), `invoicing-not-configured` (no profile, or
`external`), `invoicing-issuer-rejected` (the PAC refused the issuer profile, e.g. the name does not
match SAT's registry: fix the profile), `certificate-invalid`, `certificate-rfc-mismatch`,
`certificate-expired`, `certificate-revoked`.

### Choosing the time zone (#146)

Most of Mexico, including cities whose IANA name is not on the list, uses `America/Mexico_City`:

| Where the store is | `timeZone` |
|---|---|
| Most of the country, including Monterrey, Mérida, Chihuahua city and Bahía de Banderas | `America/Mexico_City` |
| Quintana Roo | `America/Cancun` |
| Baja California Sur, Sinaloa, Nayarit (except Bahía de Banderas) | `America/Mazatlan` |
| Sonora | `America/Hermosillo` |
| Baja California | `America/Tijuana` |
| Ciudad Juárez | `America/Ciudad_Juarez` |
| Ojinaga and nearby Chihuahua border municipalities | `America/Ojinaga` |
| Border strip of Coahuila, Nuevo León and Tamaulipas | `America/Matamoros` |

### Product tax data (#135)

A product can be sold without tax data, but it cannot appear on a CFDI until the merchant confirms
its tax data. Al Tiro never fills it in silently: a wrong rate becomes a wrong CFDI under the
merchant's RFC.

| Step | Endpoint | Notes |
|---|---|---|
| Find what blocks invoicing | `GET /v1/merchant/stores/{storeId}/products?missingTax=true` | `missingTax` counts the store's products without tax data, whatever the filter |
| Confirm a product | `PUT /v1/merchant/stores/{storeId}/products/{productId}/tax` | `productKey` (8-digit `c_ClaveProdServ`), `unitKey` (`H87`, `XUN`, `KGM`, `GRM`, `LTR`, `MLT`, `XBX`, `XPK`), `iva` (`rate-16`, `rate-0`, `exempt`, `none`). Records who confirmed and when; repeating it moves the instant ("last confirmed"). Sales already made keep the data they were sold with (#141) |

Errors: `validation-failed` (shape or key), `store-not-found` (not the merchant's store),
`product-not-found` (unknown, or a product of another store). Whether a `productKey` exists in SAT's
catalog is checked by the PAC at stamp time; full catalog validation is still open in #135.

### Loading products by barcode (#333)

The seller loads the store's real catalog from the phone: scan each product's barcode and type its
name and real price. `PUT /v1/merchant/stores/{storeId}/products/by-barcode/{barcode}` with
`{ name, priceCentavos }` answers `201` when it creates the product and `200` when it reprices one
that already exists; `GET` on the same path returns the product, or `404 product-not-found` when
nobody loaded that code yet (the seller screen then opens the create form).

The PUT is idempotent by barcode: a newly loaded product gets the id `<storeId>-bc-<barcode>`, and
a second load with a new name and price updates the same product, keeping its id, its confirmed tax
data (and who/when confirmed it) and its `requiresCheck` flag. Names are 1–80 characters after
trimming; prices are integer
centavos above zero and at most MXN 99,999.99. No tax data is invented, so a new product appears in
the `missingTax` list until the merchant confirms it. An invalid code answers `invalid-barcode`
(422). Carts that already hold the product keep their line prices — cart lines are snapshots —
only new scans use the new price. Only the store's owner can read or write: a reviewer gets 403, an
unauthenticated call 401, and another merchant's store answers exactly like an unknown one.

`DELETE` on the same path removes the product from the catalog (#386): it answers `204`, stamps
`removedAt`, and the product stops appearing in the list and stops resolving by barcode or scale
item code for scanning. It is a soft delete: `findById` still returns it, so past carts, receipts
and metrics keep resolving. Loading the same barcode again reactivates that same product with the
new name and price, keeping its tax data. Unknown codes answer `404 product-not-found` and invalid
ones `422 invalid-barcode`.
