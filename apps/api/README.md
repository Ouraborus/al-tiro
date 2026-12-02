# @al-tiro/api

HTTP API for shopping sessions, checkout and CoDi payments through pey. Hexagonal layout:

```
src/
├─ application/   use cases and ports (interfaces) — no adapters allowed
├─ adapters/      http, payments (pey, fake), persistence, realtime, system
└─ main/          config, composition root (the only wiring point), server entry
test/contracts/   contract suites every adapter of a port must pass
test/application/ use-case and service tests with in-memory adapters
test/integration/ HTTP-level tests through the composition root
```

## Ports

| Port | Adapters | Contract suite |
|---|---|---|
| `PaymentGateway` — create CoDi Payment Requests, authenticate webhooks, query status | `FakePaymentGateway` (in-memory, signed webhooks, scriptable); `PeyCodiGateway` (#8) | `test/contracts/payment-gateway.contract.ts` |
| `PaymentGatewayResolver` — the gateway for a store's own pey account | `StaticPaymentGatewayResolver` | unit tests |
| `ReceiptSigner` — sign/verify receipt QR tokens with key ids | `Ed25519ReceiptSigner` (production); `HmacReceiptSigner` (dev/tests) | `test/contracts/receipt-signer.contract.ts` |
| Repositories — `CatalogRepository`, `SessionRepository`, `CartRepository`, `CheckoutRepository`, `ReceiptRepository` | In-memory; SQLite (`node:sqlite`, JSON snapshots, versioned migrations — ADR-0003) | `test/contracts/repositories.contract.ts` |
| `SecretStore` / `SecretReader` — merchant secrets by opaque ref (`src/application/ports/secret-store.ts`) | `EncryptedSecretStore` (AES-256-GCM over `SecretRecords`: in-memory or SQLite); `EnvSecretStore` (read-only); `InMemorySecretStore` | `test/contracts/secret-store.contract.ts` |
| `EventPublisher` | `RecordingEventPublisher` (SSE in #10) | — |
| `Clock` | `SystemClock`; `FixedClock` in tests | — |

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
| `STAFF_TOKENS` | `store-demo:demo-staff-token` | `store:token` pairs for staff endpoints until staff sign-in (#19) |
| `FAKE_WEBHOOK_SECRET` | dev secret | Secret of the simulated provider |
| `SECRETS_MASTER_KEY` | — | 32 bytes, base64. Encrypts stored secrets; boot fails if malformed |
| `SECRETS_MASTER_KEY_ID` | `k1` | Id stored with each encrypted value |
| `SECRETS_PREVIOUS_MASTER_KEYS` | — | `kid=base64;kid=base64` still accepted for decryption after rotating |

In fake mode, `POST /v1/dev/payments/{paymentRequestId}/settle` with
`{"outcome":"paid"}` plays the shopper's bank (development and demos only).

## Endpoints

See `docs/api/openapi.json` (generated from `packages/contracts`). Shopper endpoints live under
`/v1/sessions/{sessionId}`; the unguessable session id is the shopper's credential for the visit.

## Test

```bash
npm run test:unit          # unit tests next to the code
npm run test:integration   # the whole shopping flow over HTTP with fake adapters
```
