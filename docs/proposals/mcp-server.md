# Proposal: Al Tiro MCP server for merchant onboarding (#34)

Status: phase 1 is implemented in `apps/mcp`; reference in
[`docs/integrations/mcp.md`](../integrations/mcp.md). Phases 2 and 3 remain planned, not built, and
the README/`docs/EVALUATION_MAP.md` claim only what ships.

## Goal

A person who wants to sell with Al Tiro asks an AI assistant (Claude, ChatGPT, any MCP client) and gets
help to:

- understand what CoDi, pey and Al Tiro require before charging;
- register the store;
- bring an existing inventory, or build one from scratch;
- generate barcodes to print on products that have none.

The first version is about getting started. Sales metrics come later.

## Hard boundaries

- **No pey credential passes through the assistant.** Keys and webhook secrets are pasted only in
  `/alta`, because anything typed in a conversation can be stored by the client or the model
  provider. The assistant explains the step and stops there (`AGENTS.md` §10).
- **No tool creates, requests or reads CoDi charges.** That would make Al Tiro charge infrastructure
  for third parties (hackathon rules §7.4, `docs/BUSINESS_MODEL.md`).
- **No tool returns shopper personal data.**

## Architecture

- `apps/mcp` is its own app and a client of the public API. It never imports `apps/api` internals or
  opens the database.
- Transports: stdio (local clients) and streamable HTTP (hosted clients), with the official MCP
  TypeScript SDK.
- Tool inputs and outputs use the schemas in `packages/contracts`.
- Barcode logic is a pure module with no I/O, so it can be unit-tested and reused by the PWA.

## Phases

### Phase 1: guide, no credentials

Works with no key and changes nothing in any store.

| Piece | Kind | What it does |
|---|---|---|
| Onboarding guide | resource | The steps to register a store, taken from `docs/MERCHANT_ONBOARDING.md` |
| CoDi and pey requirements | resource | What a merchant needs before charging (account, CLABE, validation), taken from `docs/integrations/pey.md` and the hackathon rules |
| `onboarding_checklist` | prompt | Walks a merchant through the steps and asks what is missing |
| `validate_catalog` | tool | Checks a pasted or uploaded list (name, price in centavos, barcode) and reports each row as valid or not, with the reason |
| `generate_barcodes` | tool | Assigns valid EAN-13 codes to products without one and returns printable labels |

Barcode rules:

- A product that already has a barcode keeps it, and the tool checks its check digit.
- For products without one, the tool issues EAN-13 codes with prefix 20 to 29, the range reserved for
  in-store use, so the merchant needs no GS1 membership. These codes are valid only inside that
  store.
- Output is a printable sheet (SVG or PDF) and the code list.
- Money is an integer number of centavos; the tools reject decimals.

### Phase 2: act on the store, with a scoped key

Needs a store-scoped API key, which does not exist today (see below).

| Tool | Scope | Maps to |
|---|---|---|
| `list_products`, `get_product` | `catalog:read` | `GET /v1/merchant/stores/{storeId}/products` and by barcode |
| `upsert_products` | `catalog:write` | `PUT` by barcode, one call per item, per-item result, at most 200 per call |
| `register_store` | to be defined | the store registration flow of #33 |

- A write tool called with a read-only key answers "this key cannot change the catalog", not a generic
  error.
- No delete tool in the first version.

### Phase 3: metrics

`sales_summary`, `top_products` and `audit_stats` over `GET /v1/merchant/metrics`, read-only
(`metrics:read`).

## Gap: scoped API keys

Today the merchant API accepts a signed-in session, not a long-lived key, and an assistant must not
hold the owner's session.

- Scopes: `catalog:read`, `catalog:write`, `metrics:read`. A new key is read-only by default.
- A key belongs to one store, so every call stays scoped by `storeId`.
- The merchant creates and revokes keys in `/alta`. The secret is shown once and only its hash is
  stored.
- Needs an ADR in `docs/adr/` and its own issue before phase 2.

## Open questions

1. Does `GET /v1/merchant/metrics` already return top products and exit checks, or does it need
   extending?
2. Al Tiro has no stock counts today. Should the docs say "catalog and prices" instead of
   "inventory"?
3. Is the first release stdio only, or also hosted on Render?
4. Can store registration (`register_store`) be done without the owner's session, or does the
   assistant only guide the merchant through `/alta`?

## Acceptance

- Phase 1: an assistant explains the requirements, validates a sample catalog, and returns printable
  labels whose check digits are correct. No tool needs a credential.
- Contract tests run against the API with fake adapters.
- `docs/integrations/mcp.md` has a copy-paste client config and an example conversation.
- No tool exposes shopper personal data or pey credentials.
