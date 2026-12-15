# @al-tiro/mcp

Merchant **MCP server** for phase 1 of Al Tiro (#34). It runs over **stdio** with the official
`@modelcontextprotocol/sdk` and helps a merchant's AI assistant with onboarding, catalog
validation and printable in-store barcodes. It is read-only and needs **no credentials**, makes
**no network calls**, never creates or reads CoDi charges and never returns shopper personal data.

See [docs/integrations/mcp.md](../../docs/integrations/mcp.md) for the full tool, resource and
prompt reference, boundaries and the phase 2/3 plan (scoped API keys are **not implemented**).

## What ships in phase 1

- **Resources** (static markdown, es-MX):
  - `al-tiro://docs/merchant-onboarding` — store onboarding requirements.
  - `al-tiro://docs/codi-pey-requirements` — CoDi and pey requirements.
  - `al-tiro://docs/al-tiro-model` — flat monthly fee per store, no commission on sales.
- **Prompt**: `onboarding_checklist` — es-MX ("tú") walkthrough for registering a store,
  understanding CoDi/pey/Al Tiro requirements and connecting or building a catalog.
- **Tools**:
  - `validate_catalog` — validates rows with `validateCatalog`; returns valid rows and errors
    with 1-based row numbers.
  - `generate_barcodes` — assigns in-store EAN-13 codes (prefix 20) with `issueInStoreCodes`,
    keeps valid existing codes and returns an SVG label sheet from `renderLabelSheetSvg`.

All tool inputs are validated with zod and expected failures come back as structured MCP tool
errors (`isError: true`), never as thrown protocol errors.

## Layout

- `src/main.ts`: stdio entry point (the `al-tiro-mcp` bin).
- `src/server.ts`: pure `createServer(deps)`; composition happens only in `main.ts`.
- `src/tools.ts`: zod schemas, tool definitions and handlers.
- `src/resources/content.ts`: bundled static markdown resources, summarized from the repository
  docs.
- `src/prompts.ts`: the `onboarding_checklist` prompt.
- `src/barcodes/`: EAN-13 check digits, in-store issuance and SVG label sheets (Money formatting).
- `src/catalog/`: catalog row validation.

## Run with stdio

Build the workspace from the repository root, then start the built entry point:

```bash
npm run build
node apps/mcp/dist/main.js
```

Or run the TypeScript entry point directly during development:

```bash
npx tsx --conditions=source apps/mcp/src/main.ts
```

After `npm run build`, the workspace also exposes the `al-tiro-mcp` bin. The server speaks MCP
JSON-RPC on stdin/stdout; it prints nothing else on stdout (fatal boot errors go to stderr).

### Example MCP client config

Claude Desktop, Cursor and other stdio MCP clients use a config like this (use the absolute path
to your checkout of this repository):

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

Phase 1 has no hosted/HTTP transport and no credential or environment variable to configure.

## Test

```bash
npm test --workspace @al-tiro/mcp   # isolated MCP package tests, in-memory client/server
npx vitest run apps/mcp             # same tests via the root Vitest projects
npm run test:unit                   # unit suite from the root, includes MCP tests
```

The suite covers listing/reading resources, getting the prompt, both tools (happy path, invalid
input, never-repeating codes) and the hard boundaries (no credentials, no network, no charge or
shopper data, no logging of inputs).
