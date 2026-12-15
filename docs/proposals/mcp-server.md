# Proposal: merchant MCP server (#34)

Status: draft for review. Nothing here is built. The README and `docs/EVALUATION_MAP.md` keep saying
"not built" until `apps/mcp` ships.

## Goal

A merchant connects an AI assistant (Claude, ChatGPT, any MCP client) to its own Al Tiro store and asks
things like "how much did I sell today?" or loads a price list from a spreadsheet, without writing an
integration.

## Hard boundary

The server exposes **catalog, inventory and metrics only**. No tool creates, requests, refunds or
reads CoDi charges. Doing so would make Al Tiro charge infrastructure for third parties, which the
hackathon rules forbid (§7.4) and `docs/BUSINESS_MODEL.md` already rules out. No tool returns shopper
personal data.

## Architecture

- `apps/mcp` is its own app and a port client: it calls the public merchant HTTP API and never imports
  `apps/api` internals or opens the database.
- Transports: stdio (local clients) and streamable HTTP (hosted clients), using the official MCP
  TypeScript SDK.
- Tool inputs and outputs are validated with the schemas in `packages/contracts`, reused from the
  endpoints below.
- The API base URL and the key come from environment variables. The key is never logged or echoed.

## Merchant API it wraps today

| Need | Existing endpoint (`packages/contracts/src/endpoints.ts`) |
|---|---|
| List products | `GET /v1/merchant/stores/{storeId}/products` |
| One product | `GET` by barcode (`getMerchantProductByBarcode`) |
| Create or update one product | `PUT` by barcode (`saveMerchantProductByBarcode`) |
| Remove one product | `DELETE` by barcode (`removeMerchantProductByBarcode`) |
| Sales, peak hours, exit checks | `GET /v1/merchant/metrics` |

## Gap: scoped API keys

Today the merchant API accepts a signed-in session, not a long-lived key. The MCP server needs a
**merchant API key with scopes**, so an assistant never holds the owner's session.

- Scopes: `catalog:read`, `catalog:write`, `metrics:read`. A new key is read-only by default.
- A key belongs to one store (`storeId`), so every call stays scoped by store.
- The merchant creates and revokes keys from `/alta`. The secret is shown once and only its hash is
  stored.
- Needs an ADR (`docs/adr/`) and its own issue before `apps/mcp`. This proposal does not widen #34.

## Tools

| Tool | Scope | Maps to |
|---|---|---|
| `list_products` | `catalog:read` | list products |
| `get_product` | `catalog:read` | product by barcode |
| `upsert_products` | `catalog:write` | bulk save, one `PUT` per item, per-item result |
| `sales_summary` | `metrics:read` | metrics for `today`, `week` or `month` |
| `top_products` | `metrics:read` | best sellers from the same metrics window |
| `audit_stats` | `metrics:read` | exit-check results |

Rules:

- `upsert_products` takes at most 200 items per call and reports each item as `saved` or `failed`
  with the reason. Money is an integer in centavos; the tool rejects decimals.
- No delete tool in the first version.
- A write tool called with a read-only key answers with a clear "this key cannot change the catalog"
  message, not a generic error.

## Open questions

1. `top_products` and `audit_stats`: does `GET /v1/merchant/metrics` already return them, or does the
   endpoint need extending?
2. Stock: Al Tiro has no inventory counts today, so "inventory" in #34 means catalog and prices only.
   Say so in the docs instead of promising stock sync.
3. Hosting: a single hosted instance on Render, or only stdio for the hackathon?

## Acceptance (from #34)

- A merchant imports the demo catalog and asks for today's sales from an MCP client.
- No tool exposes shopper personal data.
- Contract tests run against the API with fake adapters.
- `docs/integrations/mcp.md` has a copy-paste client config and an example conversation.
