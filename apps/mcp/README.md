# @al-tiro/mcp

Pure, I/O-free building blocks for phase 1 of the Al Tiro MCP server (#34): in-store EAN-13
issuance, printable SVG label sheets and catalog validation for merchant onboarding. The MCP
transport and tool wiring are not part of this package yet, and no module needs or handles
credentials.

## Layout

- `src/barcodes/ean13.ts`: GS1 check digits, EAN-13 validation and issuing sequential codes with
  the prefix 20 reserved for in-store use.
- `src/barcodes/labels.ts`: A4 SVG sheets with printable labels, standard L/G/R barcode patterns,
  guard bars and prices formatted through the shared `Money` value object.
- `src/catalog/validate-catalog.ts`: row-by-row validation of catalog names, integer centavos
  prices, optional EAN-13 barcodes and duplicate barcodes.

## Run

There is no server entry point in phase 1. The modules are imported directly by tests and by the
upcoming MCP tool layer. From the repository root, `npm run typecheck` checks the package and
`npm run build` compiles it with the rest of the workspace.

## Test

```bash
npm test --workspace @al-tiro/mcp   # isolated MCP package tests
npm run test:unit                   # unit suite from the root, includes MCP tests
```
