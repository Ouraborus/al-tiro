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
| axe-core | Accessibility checks in the landing E2E (WCAG 2.2 AA) | MPL-2.0 |
| @resvg/resvg-js | Rendering the PWA icons from the logo (`npm run pwa:icons`) | MPL-2.0 |
| Phosphor Icons (`@phosphor-icons/core`) | Icon set, compiled into CSS tokens | MIT |
| @types/node, @types/express | Type definitions | MIT |
| @types/compression | Type definitions for `compression` | MIT |

### Video

The submission video was produced in December 2026, within the hackathon. The animated acts
(intro, outro, acts 1–2 and act 4) are original: every model, scene and script was made for this
project with Claude (declared below), with no third-party logos or real people. Act 3 is a real
recording of a CoDi charge in production. The video sources are not published in this repository
yet (#206).

| Component | Use | Licence |
|---|---|---|
| ElevenLabs | Voice-over (`eleven_v4`, voice "Jaime – Mexican Spanish Narrator"), sound effects (`eleven_text_to_sound_v3`) and music (`eleven_music_v2_5`) | ElevenLabs terms of service (paid Creator plan) |
| Three.js | 3D scenes of the animated acts (0.170.0) | MIT |
| Playwright + Chromium | Frame-by-frame rendering of the 3D scenes in headless Chromium (`playwright-core` 1.57.0) | Apache-2.0 (Playwright); BSD-3-Clause and other open-source licences (Chromium) |
| HyperFrames | Rendering the intro and outro compositions (0.10.29) | Apache-2.0 |
| GSAP | Animation of the intro and outro (3.15.1) | GSAP Standard License |
| Pillow (PIL) | Composing the intro and outro logo layers | MIT-CMU |
| ffmpeg | Encoding (H.264/AAC), audio mixing and joining the master | FFmpeg licence (LGPL/GPL build) |
| Claude | Generation of the screenplays, 3D scenes and video tooling with Claude skills and the Claude sandbox, under the team's direction and review | Anthropic terms of service |
| DeepSeek | Assistance in code and tooling | DeepSeek terms of use |

The final voice, sound effects and music were generated on the paid Creator plan; the free-plan
takes are not used. ElevenLabs states that paid plans include a commercial licence, provided the
content does not use Beta Services
([help centre](https://elevenlabs.io/docs/help-center/legal/can-i-publish-the-content-i-generate-on-the-platform)).
The intro and outro use the project typefaces listed under Runtime (Bricolage Grotesque and
Instrument Sans, SIL OFL 1.1), the project's own logo and ElevenLabs sound effects; the 3D scenes
use the system UI sans stack. No stock footage, stock images or stock music are used.

### Guidance and design resources

| Resource | Use | Licence |
|---|---|---|
| GoogleChrome/modern-web-guidance | Web platform best practices for the PWA | Apache-2.0 |

_Update these tables in the same PR that adds a dependency._
