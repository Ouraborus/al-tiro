# Merchant MCP server (`apps/mcp`)

Status: **phase 1 implemented** (#34) over **stdio** with the official
`@modelcontextprotocol/sdk`. It works with no API key and changes nothing in any store. Phases 2
and 3 (acting on a store and sales metrics) are **planned, not implemented**; they need the
store-scoped API keys described below.

The proposal is in [`docs/proposals/mcp-server.md`](../proposals/mcp-server.md).

## What it is

`apps/mcp` is its own workspace app and a pure MCP server. It does not import `apps/api`
internals, open the database or call the network. Server construction lives in
`createServer(deps)` (`apps/mcp/src/server.ts`) and the stdio composition lives only in
`apps/mcp/src/main.ts`, so the same server is tested in memory with the SDK's
`InMemoryTransport`.

## Tools

Exactly two tools are exposed. Every input is validated with zod and expected failures return a
structured MCP tool error (`isError: true`, JSON payload with `error` and `message`), never a
thrown exception.

| Tool | Input | Output |
|---|---|---|
| `validate_catalog` | `{ rows: CatalogRow[] }` as JSON; each row has `name`, `priceCentavos` (positive integer centavos) and optional `barcode` (EAN-13). Invalid rows are reported, not thrown. | `{ validRows: [{ row, name, priceCentavos, barcode? }], errors: [{ row, reasons }], total, validCount, invalidCount }` with **1-based** row numbers |
| `generate_barcodes` | `{ products: [{ name, priceCentavos, barcode? }] }`; prices are positive integer centavos, `barcode` is an optional existing EAN-13 code. | `{ products: [{ row, name, priceCentavos, code, assigned }], codes, assignedCodes, labelSheetSvg }`; the SVG label sheet is returned as text |

`validate_catalog` wraps `validateCatalog` (`apps/mcp/src/catalog/validate-catalog.ts`), so it
reports every reason a row failed: missing name, non-integer or non-positive price, malformed
barcode or wrong check digit, and duplicate barcodes.

`generate_barcodes` wraps `issueInStoreCodes` and `renderLabelSheetSvg`
(`apps/mcp/src/barcodes/`). A product with a valid existing EAN-13 keeps it (the check digit is
verified); products without one get sequential EAN-13 codes with prefix 20, the range reserved
for in-store use, continuing after the highest existing in-store code and skipping every existing
code. Existing or newly assigned codes are never repeated. Prices are printed through the shared
`Money` value object from integer centavos; the tools never accept decimals.

## Resources

All resources are read-only static markdown, bundled with the package and summarized in es-MX
from the repository docs:

| URI | Name | Source |
|---|---|---|
| `al-tiro://docs/merchant-onboarding` | `merchant-onboarding` | `docs/MERCHANT_ONBOARDING.md` |
| `al-tiro://docs/codi-pey-requirements` | `codi-pey-requirements` | `docs/integrations/pey.md` |
| `al-tiro://docs/al-tiro-model` | `al-tiro-model` | `docs/BUSINESS_MODEL.md` |

The model resource states only the flat monthly fee per store and that Al Tiro takes no
commission on sales; no per-charge fee is claimed anywhere.

## Prompt

`onboarding_checklist` returns a Spanish (es-MX, "tú") guide that walks an assistant through:

1. registering a store at `/alta` (starting in demo mode);
2. understanding CoDi, pey and Al Tiro requirements, including the 5-business-day account
   validation and that sales go to the merchant's own account;
3. connecting an existing catalog with `validate_catalog` or building one from scratch, then
   generating in-store barcodes and labels with `generate_barcodes` when codes are missing.

The prompt instructs the assistant never to ask for, accept, store or repeat credentials.

## Boundaries (phase 1 hard rules)

- **No credentials.** The server never accepts, asks for, stores or logs pey API keys, webhook
  secrets, passwords, CLABE or any other credential. Credential-like fields in tool arguments are
  rejected with a structured `credentials_not_accepted` error before validation, and credential
  values are never echoed. Resources and the prompt tell merchants to capture keys and secrets
  only in `/alta` (never chat).
- **No network access.** The MCP app makes no HTTP calls and uses no network transport in phase
  1; transport is stdio only.
- **No CoDi charge tools.** There is no tool that creates, requests, reads, cancels or reconciles
  CoDi charges. That would make Al Tiro charge infrastructure for third parties (hackathon rules
  §7.4).
- **No shopper personal data.** No tool exposes shopper, receipt, checkout or personal data;
  unknown row fields are dropped from `validate_catalog` output and strict tool schemas reject
  extra arguments.
- **Money is integer centavos.** Prices are positive integer centavos; decimals are rejected and
  formatting goes through `Money` (the no-float-money source scan includes `apps/mcp/src`).

The boundaries are pinned by tests in `apps/mcp/src/server.test.ts` and
`apps/mcp/src/boundaries.test.ts`.

## Running and client configuration

```bash
npm run build
node apps/mcp/dist/main.js
```

```json
{
  "mcpServers": {
    "al-tiro": {
      "command": "node",
      "args": ["/absolute/path/to/al-tiro/apps/mcp/dist/main.js"]
    }
  }
}
```

Example conversation (phase 1):

- **Merchant:** "Quiero vender con Al Tiro, ¿qué necesito?"
- **Assistant:** reads the onboarding, CoDi/pey and model resources and the `onboarding_checklist`
  prompt, explains the requirements (persona física con actividad empresarial o moral, own CLABE
  with CoDi, RFC, pey account, up to 5 business days), says to register at `/alta` and that keys
  are pasted only in `/alta/pagos/:storeId`.
- **Merchant:** sends a catalog list.
- **Assistant:** calls `validate_catalog`, reports the row numbers with errors, fixes them with
  the merchant, then calls `generate_barcodes` for products without a barcode and prints the SVG
  label sheet.

## Phases 2 and 3 (planned, NOT implemented)

Phase 1 has no store connection and no read/write tool that touches a store. Later phases need a
credential the assistant can hold safely:

- **Store-scoped API keys**, one key per store, read-only by default, with scopes
  `catalog:read`, `catalog:write` and `metrics:read`. The merchant creates and revokes the key in
  `/alta`; the secret is shown once and only its hash is stored. **An ADR in `docs/adr/` is
  required before implementing it, and it is NOT implemented today.** The current merchant API
  accepts a signed-in session, not a scoped key.
- **Phase 2 (catalog actions, with a scoped key):** `list_products` / `get_product`
  (`catalog:read`), `upsert_products` (`catalog:write`, at most 200 per call) and store
  registration guidance. No delete tool in the first version. A write tool called with a
  read-only key should answer that the key cannot change the catalog.
- **Phase 3 (metrics, with a scoped key):** `sales_summary`, `top_products` and `audit_stats`
  over the merchant metrics API (`metrics:read`).

None of these tools, scopes or API-key changes exist in this phase; the server exposes exactly
`validate_catalog` and `generate_barcodes`.
