# @al-tiro/contracts

HTTP contracts shared by `apps/api` and `apps/pwa`. Each schema is both a runtime validator
([zod/mini](https://zod.dev), tree-shakable for the PWA bundle) and a TypeScript type.

| Module | Contents |
|---|---|
| `schemas/primitives` | `Centavos` (integer MXN centavos), `Instant` (ISO-8601 UTC), `Id`, `MobilePhone` |
| `schemas/cart` | `CartDto`, `CartLineDto` (unit / weighed), `ScanItemRequest`, `UpdateQuantityRequest` |
| `schemas/session` | `StartSessionRequest`, `SessionDto`, `StoreDto` |
| `schemas/checkout` | `CreateCheckoutRequest` (push / link / QR), `CheckoutDto`, `CheckoutEventDto` (SSE) |
| `schemas/receipt` | `ReceiptDto`, `ReceiptQrDto`, `VerifyReceiptRequest`, `VerificationDto` |
| `schemas/errors` | `ERROR_CODES` (stable, mapped to es-MX copy by the PWA), `ErrorDto` |
| `endpoints` | `ENDPOINTS`: method, path, audience, request/response schemas and possible errors |
| `openapi` | `buildOpenApiDocument()`, `statusForError()` |

## Rules

- Money is always integer centavos; instants are ISO strings; ids are opaque.
- Error `message` is for developers; the PWA shows copy from `es-MX.ts` keyed by `code`.
- Changing a schema or endpoint → run `npm run openapi` and commit `docs/api/openapi.json`.
  A test fails if the committed document is out of sync.
