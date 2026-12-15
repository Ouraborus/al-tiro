# Performance and accessibility audit

Lab measurements for the screens a judge lands on first, compared against the budget in
`AGENTS.md` §4.6. The first run is from 2026-12-01 against the production build.

**Current verdict: the entry stylesheet is no longer render-blocking (#263), but LCP is still above
the 2.0 s budget.** The 2026-12-07 re-measure inlines the entry CSS into `index.html`: FCP drops by
~200 ms and LCP stays within noise, because the remaining cost is the JS-built shell and the 73 KB
of webfonts, not the stylesheet. The 2026-12-01 and 2026-12-03 rows below are historical; the
2026-12-07 sweep is the current number.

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

### Full audit (2026-12-04/05) — historical, superseded by the 2026-12-07 sweep

The #26 audit measured every reachable screen (17 Lighthouse runs, 3 each) on the built PWA served
by the API, plus axe-core WCAG 2.2 AA on 19 screens (authenticated states included). Full report and
raw artefacts: [`docs/evidence/accessibility-performance-audit.md`](evidence/accessibility-performance-audit.md)
and `docs/evidence/lighthouse*/`.

- **Accessibility:** Lighthouse accessibility **100** on all 17 screens; axe-core **0 violations**
  on all 19 screens; installability checked manually (Lighthouse 12 has no PWA category).
- **Best practices:** 96–100.
- **CLS:** ≤ 0.036 (inside budget). **INP:** lab proxy p98 **112 ms** (inside budget; no field data).
- **Initial JS:** 42.0 KB gzip at the audit build; **44.6 KB gzip** on the 2026-12-07 integrated
  build (inside the 100 KB gate, #190).
- **LCP: above the 2.0 s budget.** The quiet-machine re-measure (medians of 3, load 5–18) gives
  **2.08 s on `/s/demo`** and **2.09 s on `/`**, and 12 of 17 screens are above 2.0 s. The LCP
  element is the `<h1>`; the gap is the render-blocking entry stylesheet plus the JS-built shell,
  not script execution (TBT 17–96 ms). The stylesheet was removed from that path in #263
  (2026-12-07); see the next section for what it actually bought.
- **Scanner:** re-measured on 2026-12-07 after #257: performance **median 94** (runs 94 and 95,
  plus one contended outlier at 66), **TBT median 237 ms** (from 900 ms), LCP 2.12–2.14 s. The
  remaining main-thread time is entry-bundle Script Evaluation (~1.1 s under the 4× throttle), not
  the camera decode; hardware attribution is still pending (#257).
- The audit measured build `31d8751` (2026-12-04). The impact calculator screen (#269) landed after
  the audit and was removed in #361, so it is not part of these numbers.

### Re-measure after inlining the entry CSS (2026-12-07, #263)

The #263 branch inlines the entry stylesheet into `index.html` at build time
(`apps/pwa/vite.config.ts`), drops the emitted `.css` and `.map` from the bundle, and keeps the
per-screen CSS chunks lazy. There is no style nonce: the allowed inline styles come from the
`style-src 'unsafe-inline'` that Google Sign-In's fallback needs ([ADR-0018](adr/0018-google-fallback-inline-styles.md)).

**Matched A/B, same machine, three runs each, landing screen `/`** (raw LHRs:
[`evidence/lighthouse-ab/`](evidence/lighthouse-ab/)). The only difference is the plugin: the first
build links `main-*.css`, the second inlines it.

| Build | FCP (median) | LCP (median) | TBT | Performance |
|---|---|---|---|---|
| entry CSS as a separate request | 1.79 s | 2.19 s | 73–117 ms | 96–98 |
| entry CSS inlined (`<style>`) | 1.59 s | 2.18 s | 75–137 ms | 97–98 |

The render-blocking request was worth **~200 ms of FCP**; LCP is unchanged within noise (an earlier
pair under lighter load measured 2.26 → 2.17 s, so the delta is 0–90 ms). The screen cannot paint
until the entry JS has run and the feature chunk has loaded, and the LCP graph also counts the
webfonts. Ad-hoc probes on the same build (Lighthouse, one run each unless noted):

| Probe | LCP |
|---|---|
| Inlined entry CSS (baseline) | 2.17 s |
| + preload the feature chunk and its stylesheet | 2.00 s (3 runs: 1.998–2.004) |
| + block both woff2 files (no webfonts) | 2.05 s |
| + preload the chunk/styles and block the fonts | 1.83 s |

So the LCP floor under the simulated Slow 4G profile is set by the total critical payload — the
44.6 KB gzip entry JS, the ~73 KB of webfonts and the JS-built shell — not by one stylesheet
request. Even deleting the fonts leaves the landing screen at ~2.0 s.

**Full sweep, 2026-12-07 (build `589f19c` + this branch, initial JS 44.6 KB gzip).** 17 Lighthouse
screens ×3 runs; the machine was contended (1-minute load 4.4–12.6, recorded per run in
[`evidence/lighthouse/summary.json`](evidence/lighthouse/summary.json)), so compare within this
sweep and read cross-day deltas as noise.

| Screen | Route | P | A11y | BP | FCP | LCP | TBT | CLS | load avg (min–max) |
|---|---|--:|--:|--:|--:|--:|--:|--:|--:|
| Inicio (landing) | `/` | 97 | 100 | 100 | 1.61 s | **2.23 s** | 135 ms | 0.005 | 11.2–12.6 |
| Entrada de tienda | `/s/demo` | 97 | 100 | 100 | 1.62 s | **2.16 s** | 116 ms | 0.000 | 9.7–10.5 |
| Entrada · tienda desconocida | `/s/no-existe` | 98 | 100 | 96 | 1.62 s | **2.16 s** | 86 ms | 0.000 | 8.7–9.3 |
| Aviso de privacidad | `/privacidad` | 98 | 100 | 100 | 1.60 s | **1.97 s** | 72 ms | 0.000 | 8.8–9.5 |
| Página no encontrada (404) | `/no-existe` | 99 | 100 | 100 | 1.41 s | **1.69 s** | 121 ms | 0.008 | 7.5–8.9 |
| Alta · entrar a tu cuenta | `/alta/acceso` | 99 | 100 | 100 | 1.66 s | **1.93 s** | 72 ms | 0.000 | 6.8–7.5 |
| Alta · tu tienda | `/alta` | 98 | 100 | 100 | 1.66 s | **2.12 s** | 78 ms | 0.036 | 7.0–7.6 |
| Alta · conectar pey | `/alta/pagos/store-demo` | 98 | 100 | 100 | 1.66 s | **2.13 s** | 73 ms | 0.000 | 6.3–6.5 |
| Panel de métricas | `/panel?tienda=store-demo` | 98 | 100 | 100 | 1.66 s | **2.13 s** | 75 ms | 0.000 | 5.3–5.8 |
| Personal · entrar | `/staff` | 99 | 100 | 100 | 1.66 s | **1.93 s** | 69 ms | 0.000 | 5.1–5.2 |
| Verificar · sesión terminada | `/staff/verificar` | 98 | 100 | 100 | 1.57 s | **1.99 s** | 117 ms | 0.000 | 4.5–5.0 |
| Escáner | `/escanear` | 82 | 100 | 100 | 1.58 s | **2.02 s** | 665 ms | 0.000 | 4.4–4.8 |
| Carrito | `/carrito` | 93 | 100 | 100 | 1.61 s | **2.35 s** | 249 ms | 0.000 | 4.7–5.3 |
| Pagar con CoDi (formulario) | `/pagar` | 97 | 100 | 100 | 1.58 s | **2.18 s** | 121 ms | 0.000 | 5.9–7.3 |
| Pagar con CoDi (esperando) | `/pagar` | 97 | 100 | 100 | 1.60 s | **2.21 s** | 131 ms | 0.000 | 7.0–10.3 |
| Comprobante · aún sin pago | `/comprobante` | 98 | 100 | 100 | 1.66 s | **2.01 s** | 76 ms | 0.000 | 7.0–8.5 |
| Comprobante pagado | `/comprobante` | 97 | 100 | 100 | 1.67 s | **2.27 s** | 94 ms | 0.032 | 6.4–6.7 |

**Verdict.** The stylesheet was a real cost and is gone: FCP is 1.57–1.67 s on every screen (it was
1.65–1.88 s in the quiet sweep) and no screen has a render-blocking request. But **LCP is still
above 2.0 s on 12 of 17 screens**, so #263's acceptance criterion is **not met**. The scanner and
cart rows are CPU-contended in this sweep (TBT 665 ms and 249 ms); the #257 re-measure above
remains the scanner number. Meeting LCP needs a different lever — reduce the webfont payload
(~73 KB, the largest item on the path) and/or paint the first screen without waiting for the entry
bundle. That work is not in this branch.

## Against the budget

Latest measurements from the 2026-12-07 sweep (`docs/evidence/accessibility-performance-audit.md`,
§2.6; build `589f19c` + the inlined entry CSS).

| Budget (`AGENTS.md` §4.6) | Target | Measured |
|---|---|---|
| LCP | < 2.0 s | **Not met**: 2.16 s on `/s/demo`, 2.23 s on `/` (2026-12-07 sweep, entry CSS inlined); 1.69–2.35 s across screens; 12 of 17 above budget. The render-blocking request is gone; the floor is the entry JS + webfonts |
| INP | < 200 ms | **Met as a lab proxy only**: p98 **112 ms** (no field data; TBT 69–135 ms on non-camera screens in the 2026-12-07 sweep) |
| CLS | < 0.05 | **Met**: ≤ 0.036 |
| Initial JS | < 100 KB gzip | **Met**: **44.6 KB gzip** entry on the 2026-12-07 build (42.0 KB at the audit build; build gate #190); scanner decoder (~15 KB gzip) and each screen load on demand |
| Accessibility score | ≥ 95 | **Met**: 100 on all 17 Lighthouse screens; 0 axe violations on 19 |
| Best practices score | ≥ 95 | **Met**: 96–100 |
| PWA score | ≥ 95 | **not scored**: Lighthouse 12 removed the PWA category. Installability is covered by the app-shell tests and the E2E suite (manifest, service worker, offline shell) |

## Compression and the initial-JS budget gate (#190)

- **Compression.** The API compresses the built PWA's static assets and JSON responses with
  Express `compression` (negotiated gzip/brotli, 1 KB threshold). At the 2026-12-03 build the
  entry bundle travelled as **130.5 KB raw → 39.9 KB gzip**; the 2026-12-05 audit measures the
  same gate at **42.0 KB gzip** and the 2026-12-07 integrated build at **44.6 KB gzip**. Fonts are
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
