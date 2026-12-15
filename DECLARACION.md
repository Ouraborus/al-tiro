# Declaración de componentes previos y de terceros

Required by the Hackatón México 2026 rules (deliverable 5).

## Prior work

None. All code in this repository was created from November 30, 2026 onwards.

## Third-party components

### Runtime

| Component | Use | Licence |
|---|---|---|
| pey API | CoDi Payment Requests and webhooks | pey terms of service |
| Express | API HTTP server | MIT |
| compression | HTTP response compression in the API | MIT |
| Zod (`zod/mini`) | Shared runtime validation of API contracts | MIT |
| Zod | Runtime validation of MCP tool inputs | MIT |
| `@modelcontextprotocol/sdk` | Official Model Context Protocol SDK used by the stdio MCP server (`apps/mcp`) | MIT |
| decimal.js | Exact decimal arithmetic inside `Money` (ADR-0014) | MIT |
| Bricolage Grotesque (`@fontsource-variable/bricolage-grotesque`) | Display typeface of the PWA | SIL OFL 1.1 |
| Instrument Sans (`@fontsource-variable/instrument-sans`) | Text typeface of the PWA | SIL OFL 1.1 |
| Node.js built-in `node:sqlite` (SQLite) | API persistence | MIT (Node.js) / public domain (SQLite) |
| barcode-detector | Barcode Detection API for browsers without a native one (iPhone, Firefox) | MIT |
| zxing-wasm (ZXing C++ compiled to WebAssembly) | Barcode reading engine behind `barcode-detector`, self-hosted | MIT (zxing-wasm) / Apache-2.0 (ZXing C++) |
| uqr | Drawing the rotating QR of the purchase receipt as SVG, in the browser | MIT |

### Data

| Source | Use | Licence |
|---|---|---|
| Open Food Facts | Names and barcodes of the **test** catalog of the fictional demo store (`docs/demo/`) | ODbL 1.0 (database), DbCL 1.0 (contents) |

### Development tooling

| Component | Use | Licence |
|---|---|---|
| TypeScript | Language and type checking | Apache-2.0 |
| Vite | PWA dev server and bundler | MIT |
| Vitest, @vitest/coverage-v8 | Test runner and coverage | MIT |
| happy-dom | DOM environment for PWA unit tests | MIT |
| ESLint, @eslint/js, typescript-eslint, globals | Linting | MIT |
| eslint-plugin-boundaries | Architecture boundary enforcement | MIT |
| eslint-import-resolver-typescript | Import resolution for linting | ISC |
| Prettier, eslint-config-prettier | Formatting | MIT |
| tsx | Running TypeScript in development | MIT |
| concurrently | Running API and PWA together in development | MIT |
| Playwright (`@playwright/test`) | End-to-end tests on a phone-sized Chromium | Apache-2.0 |
| @resvg/resvg-js | Rendering the PWA icons from the logo (`npm run pwa:icons`) | MPL-2.0 |
| Phosphor Icons (`@phosphor-icons/core`) | Icon set, compiled into CSS tokens | MIT |
| @types/node, @types/express | Type definitions | MIT |
| @types/compression | Type definitions for `compression` | MIT |

### Guidance and design resources

| Resource | Use | Licence |
|---|---|---|
| GoogleChrome/modern-web-guidance | Web platform best practices for the PWA | Apache-2.0 |

_Update these tables in the same PR that adds a dependency._
