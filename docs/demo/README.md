# Demo store — test data only

Everything in this folder is **test data**, loaded at boot into the seeded demonstration store:
"Súper Al Tiro Demo" (entry code `demo`, always simulated). Kati (entry code `kati`) is the team's
store, registered at `/alta` like any merchant's; it charges real CoDi into the CoDi account
provided by the Hackatón and is not seeded from this folder. The demo store exists so the shopping
flow can be tried end to end before a real store connects; it is not any real retailer's
inventory. Real stores load **their own inventory** — the products that can be scanned,
each linked to the store's price — through onboarding (#33) and the MCP server's onboarding and catalog-validation tools (phase 1, #34).

| File | Purpose |
|---|---|
| `apps/api/src/main/seed/demo-catalog.json` | 55 packaged products + 7 weighed produce items. Loaded into the seeded `demo` store when `SEED_DEMO_CATALOG=true` (`ADAPTERS=fake` sets it; the public demo sets it explicitly). A store registered at `/alta` starts with an empty catalog; on a debug deployment the PWA can copy the `demo` template at creation (#296); the boot seed never writes into it. |
| `docs/demo/barcodes.html` | Printable sheet with every barcode, including scale labels for 500 g and 1 kg of each produce item. Print it, or open it on a second screen and scan it with the PWA. |
| `apps/api/src/main/seed/demo-sales.ts` | A deterministic rolling week of demonstration sales, receipts and exit checks for the fictional `demo` store, loaded when `SEED_DEMO_SALES=true` (#108, rolling in #293). It goes through the repositories so `/panel` reconciles, inserts only missing date-keyed rows (at boot and hourly), never dates a sale in the future, never touches a merchant's store, and is labelled "Datos de demostración" in the dashboard. It is demo data, never impact evidence. |

## Regenerate

```bash
node scripts/import-open-food-facts.mjs   # refresh products from Open Food Facts
node scripts/generate-barcode-sheet.mjs   # rebuild the printable sheet
```

## Data sources and rules

- **Products and barcodes**: [Open Food Facts](https://world.openfoodfacts.org), © Open Food
  Facts contributors, Open Database License (ODbL) 1.0; contents under DbCL 1.0. Only valid
  EAN-13 codes registered in Mexico (GS1 prefix 750).
- **Excluded**: alcohol, tobacco, pharmacy items (hackathon rules) and retailers' private labels
  (a demonstration store must not look like a real retailer).
- **Prices**: demo assumptions per category with a small deterministic variation. They are not
  the prices of any real store.
- **Weighed produce**: item codes (PLU) `00042`–`00048`, priced per kg; scale labels use the
  layout `20 IIIII WWWWW C` with the weight in grams.
- The EAN-13 encoder in `generate-barcode-sheet.mjs` was checked module-by-module against the
  `python-barcode` library.
