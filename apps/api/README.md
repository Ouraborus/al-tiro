# @al-tiro/api

HTTP API for shopping sessions, CoDi payments through pey, merchant accounts, exit checks
and CFDI invoicing (simulated PAC). Hexagonal layout:

```
src/
├─ application/   use cases and ports (interfaces) — no adapters allowed
├─ adapters/      http, payments (pey, fake), persistence, realtime, system
└─ main/          config, composition root (the only wiring point), wiring/ (one typed
                 module per area), server entry
test/contracts/   contract suites every adapter of a port must pass
test/application/ use-case and service tests with in-memory adapters
test/integration/ HTTP-level tests through the composition root
```

## Ports

| Port | Adapters | Contract suite |
|---|---|---|
| `PaymentGateway` — create CoDi Payment Requests, authenticate webhooks, query status | `FakePaymentGateway` (in-memory, signed webhooks, scriptable); `PeyCodiGateway` (#8) | `test/contracts/payment-gateway.contract.ts` |
| `PaymentGatewayResolver` — the gateway for a store's own pey account | `StoreAwarePaymentGatewayResolver`: `demo` → simulated provider, `live` → `PeyGatewayFactory` building a `PeyCodiGateway` for that store | unit tests |
| `ReceiptSigner` — sign/verify receipt QR tokens with key ids | `Ed25519ReceiptSigner` when `RECEIPT_ED25519_PRIVATE_KEY` is set; `HmacReceiptSigner` otherwise (the public Render blueprint uses HMAC) | `test/contracts/receipt-signer.contract.ts` |
| Repositories — `CatalogRepository`, `SessionRepository`, `CartRepository`, `CheckoutRepository`, `ReceiptRepository` | In-memory; SQLite (`node:sqlite`, JSON snapshots, versioned migrations — ADR-0003) | `test/contracts/repositories.contract.ts` |
| `SecretStore` / `SecretReader` — merchant secrets by opaque ref (`src/application/ports/secret-store.ts`) | `EncryptedSecretStore` (AES-256-GCM over `SecretRecords`: in-memory or SQLite); `EnvSecretStore` (read-only); `InMemorySecretStore` | `test/contracts/secret-store.contract.ts` |
| `MerchantAuthenticator` — merchant bearer session → merchant (`src/application/ports/merchant-authenticator.ts`) | `SessionMerchantAuthenticator` (SHA-256 digest lookup, 12 h expiry); deterministic double in unit tests | unit tests |
| `PasswordHasher` — scrypt password hashes (`src/application/ports/password-hasher.ts`) | `ScryptPasswordHasher` (per-account salt, constant-time compare) | `test/adapters/crypto/password-hasher.test.ts` |
| `MerchantTokens` — issue opaque sessions, digest presented tokens (`src/application/ports/merchant-tokens.ts`) | `HashedMerchantTokens` (32 random bytes, SHA-256 at rest) | unit tests |
| `PaymentAccountVerifier` — check the merchant's pey key and CoDi status (`src/application/ports/payment-account-verifier.ts`) | `PeyPaymentAccountVerifier` (`GET /transaction/api-key`, `GET /bank-account/{id}`); `FakePaymentAccountVerifier` (ADAPTERS=fake, PENDING by default, scriptable) | `test/contracts/payment-account-verifier.test.ts` |
| Repositories — `MerchantRepository`, `MerchantSessionRepository` | In-memory; SQLite (migration 7) | `test/contracts/repositories.contract.ts` |
| `EventPublisher` / `EventSubscriber` | `InMemoryEventBus`, fanned out to open Server-Sent Events streams | in-memory recorder |
| `Clock` | `SystemClock`; `FixedClock` in tests | — |

The complete port list (repositories, invoicing, auth, clock) is in `docs/ARCHITECTURE.md`.

The `PaymentGateway` contract (see the doc comment in
`src/application/ports/payment-gateway.ts`): adapters validate input (amount > 0, concept 1–40
characters, expiry 60–3600 s, 10-digit phone for push) and answer `invalid-request`;
`createRequest` is idempotent per `idempotencyKey`; webhooks are authenticated before parsing and
carry a stable `eventId` for de-duplication; provider failures are returned as
`provider-unavailable` / `timeout`, never thrown.

## Run

```bash
npm run dev:api            # from the root; reads ../../.env if present
curl localhost:3000/health
```

| Variable | Default (`ADAPTERS=fake`) | Purpose |
|---|---|---|
| `PORT` | `3000` | HTTP port |
| `ADAPTERS` | `fake` | `fake` \| `sandbox` \| `production` adapter family (pey adapters: #8) |
| `DATABASE_PATH` | `:memory:` | SQLite file (on the Render disk in production: `/var/data/al-tiro.db`); in-memory repositories when `:memory:` |
| `ALLOWED_ORIGINS` | `http://localhost:5173` | PWA origins allowed by CORS (comma separated) |
| `RECEIPT_ED25519_PRIVATE_KEY` | — | PKCS#8 PEM (`\n` escaped). Production receipt signing |
| `RECEIPT_ED25519_PREVIOUS_PUBLIC_KEYS` | — | `kid=PEM;kid=PEM` still accepted after rotating |
| `RECEIPT_KEY_ID` | `k1` | Key id embedded in receipt QRs |
| `RECEIPT_HMAC_SECRET` | dev secret | Used when no Ed25519 key is set (≥ 32 chars; required outside fake mode) |
| `STAFF_TOKENS` | `store-demo:demo-staff-token,store-katia:demo-staff-token-katia` | Bootstrap `store:token` pairs; the PWA signs staff in with the store code + PIN and then sends the token |
| `FAKE_WEBHOOK_SECRET` | dev secret | Secret of the simulated provider |
| `SECRETS_MASTER_KEY` | — | 32 bytes, base64. Encrypts stored secrets; required when `ADAPTERS=production` (#177), boot fails if missing there or malformed |
| `SECRETS_MASTER_KEY_ID` | `k1` | Id stored with each encrypted value |
| `SECRETS_PREVIOUS_MASTER_KEYS` | — | `kid=base64;kid=base64` still accepted for decryption after rotating |

In fake mode, `POST /v1/dev/payments/{paymentRequestId}/settle` with
`{"outcome":"paid"}` plays the shopper's bank (development and demos only).

## Merchant accounts and payment accounts

Merchants authenticate with email + password and an opaque bearer session
(`Authorization: Bearer <token>`, 12 h TTL, only its SHA-256 digest is stored). See
[ADR-0008](../../docs/adr/0008-merchant-auth.md).

- `POST /v1/merchant/accounts` / `POST /v1/merchant/sessions` → `MerchantSessionDto`.
- `GET /v1/merchant/me` → the signed-in merchant.
- `GET /v1/merchant/stores` → every store the signed-in merchant owns, oldest first, with its
  payment-account summary (`connected`, `codiStatus`, suspension); another merchant's stores are
  never included and no credential is ever returned.
- `POST /v1/stores` **requires** a merchant session and stamps the store's `merchantId`; a
  merchant only ever sees their own stores (another merchant's store is `store-not-found`).
- `GET|PATCH /v1/merchant/stores/{storeId}/payment-account` and
  `POST .../refresh` read and connect the merchant's own pey account. `PATCH` verifies the key
  against pey, writes the API key and `whsec_…` secret to the `SecretStore` (never to the store
  record, logs or responses) and returns identifiers plus the `webhookUrl` to paste into pey (one URL for every merchant:
  `/v1/webhooks/payments`; `/v1/webhooks/payments/{storeId}` remains as a legacy fallback). The store stays `demo` until the CoDi account
  is `ACTIVE`; `/refresh` re-reads the status and flips it `live`, or degrades it to `demo` when
  the key was revoked. That is the path for a store in `LIVE_PAYMENT_STORES` (`*` after the
  hackathon). <!-- HACKATHON(#31): remove after Hackatón México 2026 --> Under the hackathon default (only `store-katia`) every
  other store connects, refreshes and rotates in **demo mode**: no call to pey, no secret
  written, a simulated `ACTIVE` account that stays `demo`, and `livePaymentsAllowed: false` in
  the DTOs so the PWA says so first.
- `POST .../payment-account/rotate` replaces the key and webhook secret and keeps the retired
  secret verifying deliveries for the overlap window (`WEBHOOK_SECRET_OVERLAP_MS`, 24 h default),
  so a payment created before the rotation still settles; charging only uses the new key. The DTO
  reports `webhookSecretRotatedAt` and `previousWebhookSecretExpiresAt`.
- `DELETE .../payment-account` offboards: all credentials are deleted and the store returns to the
  simulated provider (idempotent).

## Endpoints

See `docs/api/openapi.json` (generated from `packages/contracts`). Shopper endpoints live under
`/v1/sessions/{sessionId}`; the unguessable session id is the shopper's credential for the visit.

## Test

```bash
npm run test:unit          # unit tests next to the code, including port contract suites
npm run test:integration   # HTTP flows through the composition root (fake adapters), including merchant onboarding
```
