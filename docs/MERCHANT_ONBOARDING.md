# Merchant onboarding: connecting a merchant's own CoDi account

Status: **design, not implemented.** Depends on #33 (per-store credentials) and on the legal
answer in #31. Everything here is either quoted from pey's documentation (links inline) or
explicitly marked as an assumption.

Owner: the team representative. Read together with `docs/BUSINESS_MODEL.md` (money flow),
`docs/ARCHITECTURE.md` (ports and multi-tenancy) and `docs/integrations/pey.md` (pey API
details).

## 1. The rule that decides everything

A merchant's sales are paid **into the merchant's own bank account**, with the merchant's own
pey account and the merchant's own API key. Al Tiro creates the CoDi Payment Request, reacts to
the webhook and issues the receipt; it never receives, holds, routes or splits the money.

That is what `docs/BUSINESS_MODEL.md` promises, and it is what keeps the product inside the
hackathon rules §7.1 and §7.3(c) ("no charges to accounts other than the credential holder's",
no concentration of other businesses' payments). Onboarding is therefore **not** "Al Tiro adds a
CLABE to Al Tiro's pey account"; it is "the merchant connects their own account and delegates
the *charging* to Al Tiro".

## 2. Does Al Tiro need its own pey account?

Not for merchant sales. Yes for its own revenue, if it collects it in CoDi.

| Purpose | Whose pey account and API key | Notes |
|---|---|---|
| CoDi sales of a merchant's store | **The merchant's** | Mandatory. One account and one key per merchant. |
| The seeded `katia` store's MXN 0.01 charges | The team member who owns the store | Keeps the hackathon demo honest; the money is hers, never a customer's. The seeded `demo` store is always simulated. |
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
| `alias` | e.g. `Katia BBVA` | Internal label |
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

| State | Store `paymentMode` | Payment gateway | What the merchant sees (`/alta`) |
|---|---|---|---|
| `demo` | `demo` | Simulated provider | "Tu tienda ya funciona con pagos simulados. Conecta tu cuenta CoDi para cobrar de verdad." |
| `account_pending` | `demo` | Simulated | "Estamos esperando a tu banco (hasta 5 días hábiles)." |
| `account_active` | `demo` | Simulated | The three steps to create the key and the webhook, with the URL to paste and a field to hand over the key and secret. |
| `live` | `live` | The merchant's `PeyCodiGateway` | "Ya cobras con CoDi en tu cuenta." |
| `suspended` | `demo` or blocked | Simulated or `store-not-connected` | "Tu cobro con CoDi está en pausa." |

Design decisions behind the table:

- A store is **never** created in `live` state: onboarding starts in `demo`, so a new merchant
  can use the product before their bank approves the account (`Store.register` already does
  this; `/v1/stores` says "collects with the simulated provider").
- The only `live` store a deployment has out of the box is the seeded `katia` fixture, and only
  when `PEY_API_KEY` is configured. It is the team's own demonstration store, not a merchant
  onboarded through this flow, and it is what makes the public demo charge real CoDi.
- `account_pending` is a UI state derived from pey's `codiStatus`; we do not invent our own
  banking status.
- Going `live` is an explicit, audited action, not a side effect of storing a secret.

## 6. Data and secrets

Store (tenant record) keeps the minimum needed to render and to reconcile:

| Field | Example | Why |
|---|---|---|
| `pey.bankAccountId` | ULID | Sent as `bankAccountId`, used for reconciliation |
| `pey.keyId` | ULID | Which key owns the account (from `bank.account.updated`) |
| `pey.codiStatus` | `PENDING` \| `PROCESSING` \| `ACTIVE` \| `ERROR` | Mirrored from pey |
| `pey.alias`, `pey.bankName`, `pey.clabeLast4` | `Katia BBVA`, `BBVA`, `4567` | Support without storing the full CLABE |
| `pey.holderName`, `pey.entity`, `pey.taxId` | | Fiscal/legal traceability |
| `pey.secretRef` | handle into the secret store | Never the secret itself |
| `pey.connectedAt` | timestamp | Audit |

Do **not** store the full CLABE, the API key or the webhook secret in the store record,
logs, URLs or the client bundle (AGENTS.md §10). The secret store is a port:

- `EnvSecretStore`: one deployment-wide secret, today's behaviour, `ADAPTERS=fake` and local dev.
- `EncryptedDbSecretStore` / KMS: per-store entries, production. Chosen in #33.
- Contract tests run the same suite against both, proving they are interchangeable.

Handoff of the key and secret happens once, over a temporary secret link or a password-manager
share, never chat or email, and the merchant can rotate or revoke at any time from their pey
portal. Revoking must degrade the store to a clear error state, not fail silently.

## 7. Runtime wiring

1. `PaymentGatewayResolver.forStore(storeId)` (port in
   `apps/api/src/application/ports/payment-gateway-resolver.ts`) reads the store record and:
   - `demo` → the simulated provider;
   - `live` → a `PeyCodiGateway` built **for that store** from its decrypted key, secret and
     base URL.
2. The resolver caches gateways per store (they hold in-memory idempotency maps) and rebuilds
   them when credentials change.
3. Webhooks are routed by `apiKeyId` (#96): the key the delivery claims picks the store, that
   store's own gateway verifies the signature, and the verified event's `apiKeyId` must be the
   store's key, so one merchant's secret can never settle another merchant's checkout. One URL,
   `POST /v1/webhooks/payments`, serves every merchant; `/v1/webhooks/payments/{storeId}` stays
   as a fallback for deliveries without a known key. Both properties are under test
   (`handle-payment-webhook-routing.test.ts`, `webhook-routing.test.ts`).
4. `bankAccountId`: the adapter does not send it today, which is only correct while one key is
   linked to exactly one account. Once a merchant may have several accounts, send it
   explicitly from the store record: pey accepts it on `/codi/qr` and `/codi/pn`.
5. One API key, one webhook per merchant: pey ties the webhook URL and signing secret to the
   key. That is the physical reason onboarding is per merchant and cannot be batched.
6. Nothing in the browser: the key and the secret exist only in the API process.

## 8. What exists today, and what is missing

| Piece | Today | Missing |
|---|---|---|
| `Store` aggregate, `paymentMode: 'demo' \| 'live'`, entry code | Done (`packages/domain/src/merchant/`), with a `PaymentAccount` reference (`apiKeyId`, `bankAccountId`; #96) | Secret ref, `codiStatus`, onboarding status (#98) |
| Store registration from `/alta` | Done, always `demo` (`POST /v1/stores`) | Exposing the "connect your CoDi account" step |
| Resolver by store | `StoreAwarePaymentGatewayResolver` | Per-store credentials (it resolves to one deployment-wide `live` gateway) |
| Secret storage | Environment variables | `SecretStore` port + encrypted adapter |
| Webhook per store | Routed by `apiKeyId` to the owning store (#96) | Per-store secrets (#98) |
| Merchant authentication | Staff tokens/PIN only | Merchant accounts (#33) own their store |
| Account status feedback | Manual (`GET /bank-account/{id}`) | Scheduled check + UI state |
| Rotation / offboarding | None | Rotate key, revoke, suspend store |

Because of the single `PEY_API_KEY`, today "onboarding" a second live merchant means editing
environment variables and redeploying, and it would send both merchants' sales to the same
account. **Until §7 lands, only the seeded `katia` store may be `live`**, together with the
`demo` store that never moves money (matches `docs/HACKATHON_CONSTRAINTS.md`). The key's webhook
stays pointed at `store-demo`; with `PEY_API_KEY_ID` set, routing by `apiKeyId` still settles
`katia` through the webhook (`docs/OPERATIONS.md`).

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

- Merchant asks to leave → revoke the API key in their pey portal first, then mark the store
  `suspended`; receipts stay verifiable (they are our signature, not pey's).
- Rotate on a schedule and after any suspected leak: create a new key in pey, update the secret
  store, keep the old webhook secret for the overlap window, then delete it.
- Never delete a store that has settled checkouts: `Checkout` and `Receipt` records are the
  merchant's audit trail.

## 11. Open questions (legal@pey.mx, #31)

Recorded as questions, not answers:

1. May a merchant hand their API key to a third-party POS? Which clause of the pey terms
   governs it?
2. Must the `name` / `taxId` on the bank account match the pey profile, or only the bank
   account holder?
3. Who counts as the "credential holder" of the hackathon rules when the merchant owns the key
   and Al Tiro operates it?
4. May the seeded `katia` store, during the hackathon, settle into its owner's account with her
   written consent, and does that keep us inside §7.3(c)?
5. Fees for the merchant after the hackathon, and who pays them.
6. Is a delegated / scoped credential planned (so the merchant never hands over a full key)?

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
