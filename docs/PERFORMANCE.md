# Performance and accessibility audit

Lab measurements for the screens a judge lands on first, compared against the budget in
`AGENTS.md` §4.6. The first run is from 2026-12-01 against the production build.

**Current verdict: LCP is above the 2.0 s budget (#263).** The 2026-12-01 and 2026-12-03 rows
below are historical; the 2026-12-05 full audit is the number to quote.

## Method

| | |
|---|---|
| Tool | Lighthouse 12.8.2, Chrome for Testing (the build Playwright ships) |
| Device | Mobile emulation (Lighthouse's mobile preset: Moto G Power viewport, 4× CPU slowdown) |
| Network | Simulated Slow 4G (1.6 Mbps down, 750 kbps up, 150 ms RTT) |
| Target | `vite preview` of `apps/pwa/dist` on `http://localhost:4173`, API in `ADAPTERS=fake` |
| Pages | `/s/demo` (store entry), `/staff` (sign in), `/staff/verificar` (camera) |

No remote API latency is involved on these three screens: the shell, the sign-in form and the
camera all render before any call. The checkout screen, which does call the API, is not part of
this run.

## Results

| Page | Performance | Accessibility | Best practices | FCP | LCP | TBT | CLS | Speed Index | Weight |
|---|---|---|---|---|---|---|---|---|---|
| `/s/demo` | **99** | **100** | **100** | 1.5 s | **1.9 s** | 10 ms | **0** | 1.5 s | 113 KiB |
| `/staff` | **99** | **100** | **100** | 1.6 s | **1.8 s** | 20 ms | **0** | 1.6 s | 111 KiB |
| `/staff/verificar` | **99** | **100** | **100** | 1.6 s | **1.8 s** | 10 ms | **0** | 1.6 s | 112 KiB |

### Production re-measure (2026-12-03)

Re-measured after the PWA redesign (#204), against the live demo rather than `vite preview`:
`https://al-tiro.onrender.com` served the `main` build `8a048da` at measurement time. Same
Lighthouse mobile profile as above (Moto G Power viewport, 4× CPU slowdown, simulated Slow 4G);
the real CDN/Render hop is on top. Command and flags are in [Reproduce](#reproduce); the numbers
are from one run per page, so treat small deltas as noise.

| Page | Performance | Accessibility | Best practices | FCP | LCP | TBT | CLS | Speed Index | Weight |
|---|---|---|---|---|---|---|---|---|---|
| `/s/demo` | **99** | **100** | **100** | 1.4 s | **1.8 s** | 60 ms | **0** | 2.0 s | 134 KiB |
| `/staff` | **100** | **100** | **100** | 1.4 s | **1.5 s** | 30 ms | **0** | 1.4 s | 133 KiB |
| `/staff/verificar` | **100** | **100** | **100** | 1.2 s | **1.4 s** | 30 ms | **0** | 1.7 s | 132 KiB |

Those 2026-12-03 numbers were inside the AGENTS.md §4.6 targets **at that build**; the full audit
below superseded the LCP verdict. The lab run against the API-served build with compression (#190)
measured the same profile locally: `/s/demo` 98/100/100 (median of three runs; one cold run scored
81 with 320 ms TBT), `/staff` and `/staff/verificar` 99/100/100.

### Full audit (2026-12-04/05) — current verdict

The #26 audit measured every reachable screen (17 Lighthouse runs, 3 each) on the built PWA served
by the API, plus axe-core WCAG 2.2 AA on 19 screens (authenticated states included). Full report and
raw artefacts: [`docs/evidence/accessibility-performance-audit.md`](evidence/accessibility-performance-audit.md)
and `docs/evidence/lighthouse*/`.

- **Accessibility:** Lighthouse accessibility **100** on all 17 screens; axe-core **0 violations**
  on all 19 screens; installability checked manually (Lighthouse 12 has no PWA category).
- **Best practices:** 96–100.
- **CLS:** ≤ 0.036 (inside budget). **INP:** lab proxy p98 **112 ms** (inside budget; no field data).
- **Initial JS:** 42.0 KB gzip at the audit build; **44.5 KB gzip** on the 2026-12-07 integrated
  build (inside the 100 KB gate, #190).
- **LCP: above the 2.0 s budget.** The quiet-machine re-measure (medians of 3, load 5–18) gives
  **2.08 s on `/s/demo`** and **2.09 s on `/`**, and 12 of 17 screens are above 2.0 s. The LCP
  element is the `<h1>`; the gap is the render-blocking entry stylesheet plus the JS-built shell,
  not script execution (TBT 17–96 ms). Fix tracked in #263 (CSP nonce for the inlined entry CSS).
- **Scanner:** re-measured on 2026-12-07 after #257: performance **median 94** (runs 94 and 95,
  plus one contended outlier at 66), **TBT median 237 ms** (from 900 ms), LCP 2.12–2.14 s. The
  remaining main-thread time is entry-bundle Script Evaluation (~1.1 s under the 4× throttle), not
  the camera decode; hardware attribution is still pending (#257).
- The audit measured build `31d8751` (2026-12-04). The impact calculator screen (#269) landed after
  it and is not part of these numbers.

## Against the budget

Latest measurements from the 2026-12-05 audit (`docs/evidence/accessibility-performance-audit.md`,
build `31d8751`).

| Budget (`AGENTS.md` §4.6) | Target | Measured |
|---|---|---|
| LCP | < 2.0 s | **Not met**: 2.08 s on `/s/demo`, 2.09 s on `/` (quiet re-measure); 1.76–2.28 s across screens; 12 of 17 above budget. Fix in #263 |
| INP | < 200 ms | **Met as a lab proxy only**: p98 **112 ms** (no field data; TBT 17–96 ms on non-camera screens) |
| CLS | < 0.05 | **Met**: ≤ 0.036 |
| Initial JS | < 100 KB gzip | **Met**: **44.5 KB gzip** entry on the 2026-12-07 build (42.0 KB at the audit build; build gate #190); scanner decoder (~15 KB gzip) and each screen load on demand |
| Accessibility score | ≥ 95 | **Met**: 100 on all 17 Lighthouse screens; 0 axe violations on 19 |
| Best practices score | ≥ 95 | **Met**: 96–100 |
| PWA score | ≥ 95 | **not scored**: Lighthouse 12 removed the PWA category. Installability is covered by the app-shell tests and the E2E suite (manifest, service worker, offline shell) |

## Compression and the initial-JS budget gate (#190)

- **Compression.** The API compresses the built PWA's static assets and JSON responses with
  Express `compression` (negotiated gzip/brotli, 1 KB threshold). At the 2026-12-03 build the
  entry bundle travelled as **130.5 KB raw → 39.9 KB gzip**; the 2026-12-05 audit measures the
  same gate at **42.0 KB gzip** and the 2026-12-07 integrated build at **44.5 KB gzip**. Fonts are
  already woff2 and images are icons, so the win is on
  JS/CSS/HTML and the JSON routes. Server-Sent Events are never compressed: zlib buffers, and the
  live checkout updates would stall until the stream ended. The middleware filters
  `text/event-stream` explicitly and the SSE route also sends `Cache-Control: no-transform`; both
  are covered by tests in `apps/api/src/adapters/http/create-http-app.test.ts`.
- **Budget gate.** `scripts/check-initial-js-budget.mjs` reads the built `index.html`, sums the
  gzip size of the module entry and the chunks Vite preloads for it, and exits non-zero above
  **100 KB gzip**. It runs inside `npm run build` (so a production deploy cannot ship an
  oversized first screen) and its output is appended to the CI build summary. Lazy screen chunks
  and the scanner's WebAssembly decoder are not part of the initial download and are not counted.
  Run it alone with `node scripts/check-initial-js-budget.mjs`.

## What Lighthouse does not check, and where we cover it

| Concern | Where it lives |
|---|---|
| Focus moves to the new heading after navigation, so screen readers announce the screen | `apps/pwa/src/app/router.ts`; asserted in screen tests (`toBeFocused()`) and E2E |
| Errors are announced, not just coloured | `role="status"` on the sign-in error, focus moved to it (`staff-shell-view.ts`); `at-toast-region` for cross-screen events |
| Reduced motion | `prefers-reduced-motion` guards in `scanner.css`, `verify-pass.css`, `exit-pass.css` |
| Touch targets ≥ 44 px | `--tap-min` / `--tap-primary` tokens applied to every pressable primitive |
| Text at 200% zoom and OS text scale | Relative type scale in `tokens.css`; no fixed-height text containers |
| Camera screens | Cannot run headless: covered by the camera E2E project with a fake video device |

## Verification loop (tests and coverage)

The full local gate and the commands are in the README's *Local verification loop*: `npm test`
for the fast suite, `npm run test:coverage` for the per-layer floors (domain 90 %; API
application, API adapters and contracts 85 % statements / 80 % branches, a documented ratchet),
and Playwright in CI as the UI merge gate. Two-writer races are exercised with the shared helpers
in `apps/api/test/support/concurrency.ts` (`together`, `gate`, `rendezvous`), so a concurrency
test forces its interleaving instead of relying on timing.

## Not measured here

- **Horizontal scale.** The API runs as a single instance by design (SQLite on one disk,
  in-process SSE bus); the phased path to more instances is [ADR-0017](adr/0017-multi-instance-scale-out.md).
  Any multi-instance throughput or latency figure would be a projection, not a measurement.

- **Physical devices.** This is emulation. A pass on a low-end Android and on an iPhone (Safari)
  is still pending and is tracked in #26.
- **Field data.** No INP/CLS from real shoppers; there is no traffic yet.
- **Cold start.** The service runs on Render Starter, which does not sleep, so there is no
  idle cold start. A deploy restarts the process, and the first request after it pays normal
  startup (migrations and the demo seed), not a bundle problem.

## Reproduce

```bash
npm run build                                    # includes the initial-JS budget gate
node scripts/check-initial-js-budget.mjs         # or run the gate alone

# Same-origin, compressed layout like production (API serves the built PWA):
PORT=3000 ADAPTERS=fake PWA_DIST_PATH=apps/pwa/dist node apps/api/dist/main/server.js &
npx lighthouse@12 http://localhost:3000/s/demo \
  --chrome-path="<your Chrome>" \
  --chrome-flags="--headless=new" \
  --only-categories=performance,accessibility,best-practices \
  --output=json --output-path=/tmp/lh.json

# Or the Vite preview used by the original 2026-12-01 run:
npm run preview --workspace @al-tiro/pwa -- --port 4173 --strictPort &
npx lighthouse@12 http://localhost:4173/s/demo ...
```
