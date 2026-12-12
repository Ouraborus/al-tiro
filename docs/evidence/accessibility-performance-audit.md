# Accessibility and performance audit — issue #26

Evidence for the **Experience and design** and **Technical execution** evaluation criteria: a
Lighthouse mobile run for every screen, the Core Web Vitals against the `AGENTS.md` §4.6 budget,
an axe-core WCAG 2.2 AA audit of every screen (including the authenticated ones) with
accessibility-tree, keyboard, touch-target and reflow checks, and a manual screen-reader script
for the pass that still needs a physical phone.

**Note (2026-12-08):** the staff sign-in and `/staff/verificar` screens were measured with the
counter PIN form, retired by ADR-0022. The reviewer account at `/entrar` replaces it; the staff
home and verification results below are otherwise unchanged.

| | |
|---|---|
| Date | 2026-12-04 (America/Mexico_City); **§2.6 addendum re-measured 2026-12-07** |
| Branch | `docs/258-lcp-quiet-remeasure`, on `origin/main` at **`31d8751`**; the primary sweep measured `a37bacf`, the quiet re-measure (§2.4) measured `31d8751`, and the §2.6 addendum measured `perf/263-inline-entry-css` at `589f19c` + the inline-CSS change |
| Builds measured | `a37bacf` (primary sweep, morning), `31d8751` (quiet re-measure, evening) and `589f19c`+`#263` (§2.6); `/health` reported the matching `build` in each |
| Target | single origin: the built PWA served by the API (`apps/api` `ADAPTERS=fake`), `http://localhost:3000` |
| Lighthouse | 12.8.2, mobile form factor, 4× CPU slowdown, simulated Slow 4G |
| Chrome | Chrome for Testing 159.0.8154.6 (the build Playwright 1.65.2 ships) |
| axe-core | 4.14.1, tags `wcag2a wcag2aa wcag21a wcag21aa wcag22a wcag22aa best-practice` |
| Machine | macOS 26.5.2 (x86_64), Node 26.5.0 — a **shared, busy desktop**; see [Limitations](#limitations) |

**Headline.** Automated accessibility is clean: **axe-core reports 0 violations on all 19 screens**
(and Lighthouse Accessibility scored **100** on all 17 screens it could audit), Lighthouse Best
Practices is **96–100** everywhere, and the installability checks pass. The **LCP budget is not
met**, and a quiet re-measure on a restarted machine (§2.4, load 5–18 instead of the primary
sweep's contended 8–150) confirms it is not environment noise: **2.08 s** on `/s/demo` and
**2.09 s** on `/` against the 2.0 s budget, with 12 of 17 screens above it. CLS is **≤ 0.036** and
the INP lab proxy is **112 ms p98**, both inside budget. The cause is the JS-built shell plus the
~73 KB of webfonts, not script execution (TBT 17–96 ms). The render-blocking entry stylesheet was
the other suspected cost; it was inlined in #263 (§2.6, 2026-12-07): FCP fell by ~200 ms while
LCP stayed within noise, so **the budget is still not met** and #263 needs a different lever
(webfont payload or a prerendered first paint), not a CSP nonce.

## 1. What was measured, and how

### 1.1 One origin, like production

```bash
npm run build        # tsc --build, vite build, initial-JS budget gate (42.0 KB gzip / 100 KB)
PORT=3000 ADAPTERS=fake PWA_DIST_PATH=apps/pwa/dist BUILD_SHA=$(git rev-parse --short HEAD) \
  SEED_DEMO_SALES=true node apps/api/dist/main/server.js
```

The API serves the built PWA, compresses text responses (brotli here) and answers the SPA routes
with `index.html`, so cookies, CSP, cache headers and compression behave as in the single-origin
Render deployment. `SEED_DEMO_SALES=true` loads the labelled demonstration week so `/panel` has
data to show (the same flag the E2E suite uses). Auth throttles were raised like in
`playwright.config.ts` so the repeated sign-ins of the harness do not hit the production limits.

### 1.2 Screens

Every route in `apps/pwa/src/features/` plus the shell messages is covered. "LH" says whether a
Lighthouse run of that state is possible; the two staff-authenticated states are axe-only because
the staff token lives in `sessionStorage`, which never survives the new process Lighthouse needs.

| Screen | Route | State reached by | LH | axe |
|---|---|---|:--:|:--:|
| Home | `/` | direct | 3 runs | yes |
| Store entry | `/s/demo` | direct | 3 | yes |
| Store entry · unknown store | `/s/no-existe` | direct | 3 | yes |
| Privacy notice | `/privacidad` | direct | 3 | yes |
| Not found (404) | `/no-existe` | direct | 3 | yes |
| Merchant sign-in | `/alta/acceso` | direct | 3 | yes |
| Merchant onboarding | `/alta` | demo merchant session | 3 | yes |
| Merchant payments | `/alta/pagos/store-demo` | demo merchant session | 3 | yes |
| Merchant metrics | `/panel?tienda=store-demo` | demo merchant session | 3 | yes |
| Staff sign-in | `/staff` | direct | 3 | yes |
| Staff verify · session ended | `/staff/verificar` | direct | 3 | yes |
| Scanner | `/escanear` | door QR → start | 3 | yes |
| Cart | `/carrito` | store → two products → cart | 3 | yes |
| Checkout form | `/pagar` | cart → pay | 3 | yes |
| Checkout waiting | `/pagar` | cart → phone → send CoDi | 3 | yes |
| Receipt · before payment | `/comprobante` | store → receipt | 3 | yes |
| Receipt · paid, live QR | `/comprobante` | full journey → demo approve | 3 | yes |
| Staff home (signed in) | `/staff` | reviewer account (PIN form at measurement time, ADR-0022) | — | yes |
| Staff verify with camera (signed in) | `/staff/verificar` | reviewer account → verify | — | yes |

### 1.3 Lighthouse method

Same profile as [`docs/PERFORMANCE.md`](../PERFORMANCE.md) — Lighthouse 12.8.2, the Chrome for
Testing binary Playwright installs, Lighthouse's **mobile** preset (Moto G Power emulation, 4×
CPU slowdown, simulated Slow 4G: 150 ms RTT / 1.638 Mbps down / 750 kbps up), categories
`performance, accessibility, best-practices`, `output=json`. **Each screen was run 3 times** and
the table reports the median (min/max are in the artefacts and §2.2). The raw reduced LHR per run
is in [`lighthouse/`](lighthouse/); [`lighthouse/summary.json`](lighthouse/summary.json) holds the
per-run metrics, medians, ranges and the 1-minute load average observed when each run started.

Authenticated states need real credentials, so the harness seeds a browser profile with the real
journeys (shopper session in `localStorage`, merchant cookie, demo seed data from the published
demo merchant `demo@al-tiro.mx` / `al-tiro-demo`), then for **each run** copies that profile,
deletes the HTTP cache, code cache and service worker, and cold-loads the audited URL in a fresh
Chrome with Lighthouse's storage reset disabled (otherwise Lighthouse would erase the session it
needs). Two implementation notes that the artefacts make checkable:

- The merchant credential is an **HttpOnly cookie**. Chrome ties the cookie store to the launch
  profile, and a copied profile cannot decrypt it, so the harness carries the cookie value and
  sends it with Lighthouse `extraHeaders`; without that, every merchant screen silently measures
  the sign-in gate.
- A **staff** session cannot be seeded at all (sessionStorage dies with the process), so
  `/staff` and `/staff/verificar` are measured **signed out** and the signed-in states are covered
  by axe (§5) — not by Lighthouse. This is stated again in the table (—).

Lighthouse 12 removed the **PWA category**, so installability is checked directly (§4).

### 1.4 axe, accessibility tree, keyboard and reflow method

- A real 360×780 mobile Chromium session drives the same journeys as a user (typing the barcode
  through "Escribir código" because headless camera decoding is not the subject), then injects
  **axe-core 4.14.1** with the WCAG 2.2 AA + best-practice tags. The injection runs through the
  page context, so the app's strict CSP (`script-src 'self'`, no `unsafe-inline`) does not block
  it. Results: [`axe/`](axe/), summary in [`axe/summary.json`](axe/summary.json).
- For each screen the harness also records the **ARIA snapshot** (accessibility tree), heading
  order, landmarks, live regions, accessible names of controls, **touch-target sizes** at 360 px,
  **320 px reflow** (WCAG 1.4.10) and **200 % root text size** (WCAG 1.4.4), and where focus sits
  after the screen renders. Results: [`a11y/`](a11y/), one JSON per screen (with the ARIA snapshot
  inline).
- The **200 % text** check (fixed in #268) runs in its own **forced 360 px layout viewport**
  (`isMobile: false`) with the root `font-size` set to `32px` through the CSSOM. It records the
  layout width per screen and **fails (non-zero exit) when `max(document.scrollWidth,
  body.scrollWidth)` exceeds `min(360, innerWidth, visualViewport.width)`**. `scrollWidth ===
  innerWidth` stays a separate regression signal, measured at 360 px and after a 320 px resize,
  because in Chrome's mobile emulation both widen together and a widened layout used to pass.
- Keyboard-only checks (tab order, visible focus ring, app menu and checkout help sheet
  open/close/trap, focus after navigation) and the installability checks: [`checks/`](checks/).
- One helper script, [`audit-harness.mjs`](audit-harness.mjs), reproduces all of it; it imports
  tooling that is **not** a project dependency, installed without touching the lockfile:

```bash
npm i --no-save --package-lock=false axe-core@4.14.1 lighthouse@12.8.2
CHROME_PATH=".../ms-playwright/chromium-1255/chrome-mac-x64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing" \
  node docs/evidence/audit-harness.mjs axe        # → docs/evidence/axe/, docs/evidence/a11y/
  node docs/evidence/audit-harness.mjs checks     # → docs/evidence/checks/
  node docs/evidence/audit-harness.mjs cwv        # → docs/evidence/cwv/
  node docs/evidence/audit-harness.mjs lighthouse # → docs/evidence/lighthouse/
```

## 2. Lighthouse results

### 2.1 Every screen (median of 3 runs)

`P`/`A11y`/`BP` are the 0–100 Lighthouse category scores; timings are the median of three runs.
Weight is Lighthouse's `total-byte-weight`.

| Screen | Route | P | A11y | BP | FCP | LCP | TBT | CLS | Speed Index | Weight |
|---|---|---|:--:|:--:|---|---|---|---|---|---|
| Home | `/` | 98 | **100** | **100** | 1.75 s | 2.17 s | 69 ms | 0.006 | 1.75 s | 140 KiB |
| Store entry | `/s/demo` | 98 | **100** | **100** | 1.80 s | 2.11 s | 27 ms | 0.000 | 1.80 s | 141 KiB |
| Store entry · unknown | `/s/no-existe` | 98 | **100** | 96 | 1.79 s | 2.11 s | 39 ms | 0.000 | 1.79 s | 141 KiB |
| Privacy notice | `/privacidad` | 98 | **100** | **100** | 1.78 s | 1.95 s | 80 ms | 0.000 | 1.78 s | 138 KiB |
| Not found (404) | `/no-existe` | 98 | **100** | **100** | 1.51 s | 1.70 s | 131 ms | 0.008 | 1.51 s | 133 KiB |
| Merchant sign-in | `/alta/acceso` | 99 | **100** | **100** | 1.78 s | 1.93 s | 18 ms | 0.000 | 1.78 s | 142 KiB |
| Merchant onboarding | `/alta` | 98 | **100** | **100** | 1.86 s | 2.14 s | 40 ms | 0.036 | 1.86 s | 149 KiB |
| Merchant payments | `/alta/pagos/store-demo` | 96 | **100** | **100** | 1.87 s | 2.32 s | 146 ms | 0.000 | 1.87 s | 145 KiB |
| Merchant metrics | `/panel?tienda=store-demo` | 96 | **100** | **100** | 1.81 s | 2.30 s | 113 ms | 0.000 | 1.82 s | 145 KiB |
| Staff sign-in | `/staff` | 98 | **100** | **100** | 1.80 s | 1.95 s | 70 ms | 0.000 | 1.80 s | 144 KiB |
| Staff verify · session ended | `/staff/verificar` | 93 | **100** | **100** | 1.83 s | 2.17 s | 250 ms | 0.000 | 1.83 s | 141 KiB |
| Scanner (re-measured 2026-12-07) | `/escanear` | **94** | **100** | **100** | 1.76 s | 2.13 s | **237 ms** | 0.000 | **1.99 s** | 149 KiB |
| Cart | `/carrito` | 90 | **100** | **100** | 1.71 s | 2.51 s | 306 ms | 0.000 | 1.71 s | 142 KiB |
| Checkout form | `/pagar` | 96 | **100** | **100** (#259) | 1.82 s | 2.30 s | 140 ms | 0.000 | 1.85 s | 145 KiB |
| Checkout waiting | `/pagar` | 95 | **100** | **100** | 1.79 s | 2.20 s | 150 ms | 0.000 | 1.79 s | 145 KiB |
| Receipt · before payment | `/comprobante` | 98 | **100** | **100** (#259) | 1.78 s | 2.12 s | 26 ms | 0.032 | 1.78 s | 147 KiB |
| Receipt · paid, live QR | `/comprobante` | 97 | **100** | **100** | 1.70 s | 2.24 s | 95 ms | 0.032 | 1.71 s | 149 KiB |
| Staff home (signed in) | `/staff` | — | — | — | — | — | — | — | — | axe only |
| Staff verify, camera (signed in) | `/staff/verificar` | — | — | — | — | — | — | — | — | axe only |

> **Scanner re-measure (2026-12-07, integrated build `8d9ad0e`, after #257).** Three Lighthouse runs:
> performance **66 / 94 / 95** (median **94**), TBT **1604 / 237 / 205 ms** (median **237**), LCP
> 2.12–2.14 s. The 66 run is a contended outlier (TBT 1.6 s); the two clean runs are 94 and 95.
> The remaining main-thread time is **Script Evaluation of the entry bundle (~1.1 s under the 4×
> throttle)**, not the camera decode: `mainthread-work-breakdown` attributes ~1.1 s to scripting,
> 0.27 s to style/layout and ~0.05 s to rendering. Raw runs preserved as
> `lighthouse/scanner-257-run*.json` (the 2026-12-07 full sweep's `scanner-run*.json` are
> CPU-contended, §2.6). Hardware attribution still pending in #257.

**Against the acceptance criteria** (Lighthouse PWA/Accessibility/Best Practices ≥ 95): Accessibility
is 100 on every audited screen and Best Practices is 96–100 on every screen — **met**. The PWA
category no longer exists in Lighthouse 12; installability is verified manually in §4 — **met**.

Performance scores are not part of the acceptance criteria but are reported for honesty: the
scanner was the one screen clearly below 95 in the original audit (77, TBT 900 ms); after the #257
decode-loop change it re-measured at median **94** (two clean runs at 94 and 95) with TBT
**237 ms**, and the remaining cost is entry-bundle script evaluation, not the camera path. The
cart (90) and staff-verify-signed-out (93) scores were taken while the machine was under load above
30 and are the least reliable numbers; their TBT (306/250 ms) is the metric affected most by
contention.

### 2.2 LCP against the 2.0 s budget, with ranges

The budget is **not met** on the landing screens and most of the journey in this run. Ranges are
min–max of the 3 runs; the medians are the table above.

| Screen | LCP median | min | max | Perf median (range) |
|---|---|---|---|---|
| Home | 2.17 s | 2.10 s | 2.48 s | 98 (91–98) |
| Store entry | 2.11 s | 2.08 s | 2.31 s | 98 (95–98) |
| Store entry · unknown | 2.11 s | 2.08 s | 2.13 s | 98 (98–98) |
| Privacy notice | 1.95 s | 0.98 s | 2.18 s | 98 (88–100) |
| Not found | 1.70 s | 1.69 s | 1.72 s | 98 (97–99) |
| Merchant sign-in | 1.93 s | 1.92 s | 1.94 s | 99 (98–99) |
| Merchant onboarding | 2.14 s | 2.12 s | 2.24 s | 98 (97–98) |
| Merchant payments | 2.32 s | 2.30 s | 2.40 s | 96 (95–96) |
| Merchant metrics | 2.30 s | 2.23 s | 2.59 s | 96 (88–97) |
| Staff sign-in | 1.95 s | 1.93 s | 2.20 s | 98 (95–98) |
| Staff verify · ended | 2.17 s | 2.17 s | 2.19 s | 93 (89–93) |
| Scanner (re-measured) | 2.13 s | 2.12 s | 2.14 s | 94 (66–95) |
| Cart | 2.51 s | 2.33 s | 2.54 s | 90 (84–94) |
| Checkout form | 2.30 s | 2.24 s | 2.51 s | 96 (89–96) |
| Checkout waiting | 2.20 s | 2.19 s | 2.34 s | 95 (93–97) |
| Receipt · before payment | 2.12 s | 2.11 s | 2.12 s | 98 (98–98) |
| Receipt · paid | 2.24 s | 2.22 s | 2.29 s | 97 (96–97) |

Reading the raw runs (saved next to this report) the landing screens' LCP element is the screen
`<h1>` text, and the gap after FCP comes from the SPA having to boot before it can paint: the
render-blocking entry stylesheet costs **153 ms** (`render-blocking-resources`), the entry bundle
is 42 KB gzip and the two woff2 families are 71 KB. Lighthouse flags `render-blocking-resources`
with an estimated 480 ms saving opportunity on `/`; the first run after the build is also 300–500 ms
slower than the steady state.

> **Honest status:** 13 of 17 screens have a median LCP above 2.0 s in this run. Because the
> machine was contended (load average 8–150 during the sweep; a contested machine only makes
> timings worse), these numbers are upper bounds, not proof of a production regression. The
> previous lab run in `docs/PERFORMANCE.md` measured 1.8–1.9 s for `/s/demo` on the 2026-12-01
> build. **Re-measure on an idle machine before filing the LCP finding as a regression** (§8 has
> the command and the measured load).

### 2.3 First contentful paint, blocking time, layout shift

- **FCP** is 1.51–1.87 s on every screen (median), stable: the API-served shell is fully
  compressed and the initial JS is 42 KB gzip.
- **TBT** is 18–150 ms on all non-camera screens; the scanner's original 900 ms outlier dropped to
  **237 ms median** after #257 (re-measured 2026-12-07; see §6, F4).
- **CLS** is 0.000–0.036, all inside the 0.05 budget. The largest shifts are on merchant
  onboarding (0.036, the store list/live region arriving after first paint) and the receipt
  (0.032, the QR/clock area growing into place). Both are worth keeping an eye on but pass.
- **Transferred weight** is 133–149 KiB per screen, inside the 100 KB gzip **initial JS** budget
  (the gate reports 42.0 KB for the entry; bytes here include CSS, fonts and icons).

### 2.4 Quiet re-measure (2026-12-04, evening)

The primary sweep ran while other sessions' Playwright/vitest jobs were competing for the CPU
(1-minute load average 8–150). To separate environment noise from a real regression, the machine
was restarted and the same harness and Lighthouse profile re-run at load **5–18** (median ~7),
each screen 3 times, after `npm run build` on `31d8751`. Every run's load average is in
[`lighthouse-quiet/summary.json`](lighthouse-quiet/summary.json), with the reduced LHRs for the
two landing screens beside it.

**The LCP breach is real, not noise.** `/` measured **2.09 s** and `/s/demo` **2.08 s** (medians of
3), and 12 of the 17 auditable screens are above 2.0 s. Accessibility stayed at 100 and Best
Practices at 96–100, so the accessibility conclusions above are unaffected.

| Screen | Route | P | A11y | BP | FCP | LCP | TBT | CLS | load avg (min–max) |
|---|---|--:|--:|--:|--:|--:|--:|--:|--:|
| Inicio (landing) | `/` | 98 | 100 | 100 | 1777 ms | **2092 ms** | 17 ms | 0.006 | 6.3–7.0 |
| Entrada de tienda | `/s/demo` | 98 | 100 | 100 | 1777 ms | **2079 ms** | 19 ms | 0.000 | 5.8–6.8 |
| Entrada · tienda desconocida | `/s/no-existe` | 98 | 100 | 96 | 1777 ms | **2078 ms** | 17 ms | 0.000 | 6.1–6.8 |
| Aviso de privacidad | `/privacidad` | 99 | 100 | 100 | 1774 ms | **1914 ms** | 18 ms | 0.000 | 5.9–6.5 |
| Página no encontrada (404) | `/no-existe` | 99 | 100 | 100 | 1654 ms | **1761 ms** | 57 ms | 0.008 | 5.9–6.0 |
| Alta · entrar a tu cuenta | `/alta/acceso` | 98 | 100 | 100 | 1803 ms | **1966 ms** | 36 ms | 0.000 | 6.7–7.3 |
| Alta · tu tienda (sesión de comerciante) | `/alta` | 98 | 100 | 100 | 1875 ms | **2155 ms** | 42 ms | 0.036 | 8.1–9.1 |
| Alta · conectar pey (sesión de comerciante) | `/alta/pagos/store-demo` | 97 | 100 | 100 | 1869 ms | **2169 ms** | 85 ms | 0.000 | 7.1–7.7 |
| Panel de métricas (sesión de comerciante) | `/panel?tienda=store-demo` | 98 | 100 | 100 | 1805 ms | **2172 ms** | 39 ms | 0.000 | 7.1–12.0 |
| Personal · entrar (sin sesión) | `/staff` | 98 | 100 | 100 | 1807 ms | **1986 ms** | 56 ms | 0.000 | 10.5–18.6 |
| Verificar · sesión terminada | `/staff/verificar` | 98 | 100 | 100 | 1796 ms | **1964 ms** | 45 ms | 0.000 | 13.3–16.4 |
| Escáner | `/escanear` | 92 | 100 | 100 | 1792 ms | **2051 ms** | 286 ms | 0.000 | 11.6–14.1 |
| Carrito | `/carrito` | 96 | 100 | 100 | 1790 ms | **2269 ms** | 149 ms | 0.000 | 9.1–10.7 |
| Pagar con CoDi (formulario) | `/pagar` | 97 | 100 | 96 | 1793 ms | **2214 ms** | 90 ms | 0.000 | 8.3–8.8 |
| Pagar con CoDi (esperando al banco) | `/pagar` | 97 | 100 | 100 | 1795 ms | **2220 ms** | 91 ms | 0.000 | 8.7–9.8 |
| Comprobante · aún sin pago | `/comprobante` | 98 | 100 | 96 | 1799 ms | **2158 ms** | 54 ms | 0.032 | 7.6–8.1 |
| Comprobante pagado (QR en vivo) | `/comprobante` | 97 | 100 | 100 | 1794 ms | **2275 ms** | 96 ms | 0.032 | 7.5–11.3 |

Reading the numbers: FCP is stable at ~1.7–1.9 s and TBT is low (17–96 ms; the scanner's 286 ms in
this quiet sweep was re-measured after #257 at 237 ms median, §6 F4), so the LCP gap is the paint
pipeline, not script execution. The LCP element is
the store-entry `<h1>`, which cannot paint until the entry JS has built the screen **and** the
render-blocking entry stylesheet has been fetched — one extra round trip on Slow 4G, which
Lighthouse prices at 153 ms wasted and ~551 ms opportunity. Removing that request means inlining
the sheet; the API's CSP currently blocks an inline `<style>`, and the experiment to inline it was
reverted rather than shipping unstyled pages (F5, #263). **Updated 2026-12-07:** the sheet was
inlined under ADR-0018's `'unsafe-inline'` allowance; it removed the request and cut FCP by ~200 ms,
while LCP did not move within noise (§2.6).

### 2.5 Probe re-measure (#259, 2026-12-07)

After removing the expected 404/409 probes, the affected screens were re-measured with the same
Lighthouse profile on the integrated build with the #259 changes:

| Screen | Route | Best Practices before | after | Console errors |
|---|---|---:|---:|---|
| Checkout form | `/pagar` | 96 | **100** | none |
| Receipt · before payment | `/comprobante` | 96 | **100** | none |
| Merchant metrics | `/panel?tienda=store-demo` | 96 | **100** | none |
| Merchant payments | `/alta/pagos/store-demo` | 96 | **100** | none |
| Unknown store | `/s/no-existe` | 96 | 96 | `404 POST /v1/sessions` — **unavoidable** without a public store-lookup contract: the entry screen must ask the API whether the code exists |

All five pass the ≥95 criterion; the four that can avoid the probe are at 100. Raw runs:
`lighthouse/{checkout,exit-pass-empty,store-unknown,merchant-metrics,merchant-payments}-run*.json`;
the 2026-12-07 full sweep re-measured the same screens and reports the same values (§2.6).

### 2.6 Re-measure after inlining the entry CSS (#263, 2026-12-07)

Addendum to this audit, on the build from the `perf/263-inline-entry-css` branch. The entry
stylesheet is now inlined into `index.html` by a Vite plugin (`apps/pwa/vite.config.ts`); the
emitted `.css`/`.map` are dropped and every per-screen CSS chunk stays lazy. No CSP nonce is used:
the inline `<style>` is allowed by the `style-src 'unsafe-inline'` that Google's fallback needs
(ADR-0018), and the E2E security-header journey asserts zero violations with it. Initial JS is
**44.6 KB gzip** (gate: 100 KB). The sweep ran on a contended machine (load 4.4–12.6, recorded per
run in [`lighthouse/summary.json`](lighthouse/summary.json)), so compare within the sweep.

| Screen | Route | P | A11y | BP | FCP | LCP | TBT | CLS | load avg (min–max) |
|---|---|--:|--:|--:|--:|--:|--:|--:|--:|
| Inicio (landing) | `/` | 97 | 100 | 100 | 1611 ms | **2228 ms** | 135 ms | 0.005 | 11.2–12.6 |
| Entrada de tienda | `/s/demo` | 97 | 100 | 100 | 1621 ms | **2158 ms** | 116 ms | 0.000 | 9.7–10.5 |
| Entrada · tienda desconocida | `/s/no-existe` | 98 | 100 | 96 | 1617 ms | **2156 ms** | 86 ms | 0.000 | 8.7–9.3 |
| Aviso de privacidad | `/privacidad` | 98 | 100 | 100 | 1598 ms | **1974 ms** | 72 ms | 0.000 | 8.8–9.5 |
| Página no encontrada (404) | `/no-existe` | 99 | 100 | 100 | 1406 ms | **1690 ms** | 121 ms | 0.008 | 7.5–8.9 |
| Alta · entrar a tu cuenta | `/alta/acceso` | 99 | 100 | 100 | 1655 ms | **1933 ms** | 72 ms | 0.000 | 6.8–7.5 |
| Alta · tu tienda (sesión de comerciante) | `/alta` | 98 | 100 | 100 | 1661 ms | **2122 ms** | 78 ms | 0.036 | 7.0–7.6 |
| Alta · conectar pey (sesión de comerciante) | `/alta/pagos/store-demo` | 98 | 100 | 100 | 1657 ms | **2134 ms** | 73 ms | 0.000 | 6.3–6.5 |
| Panel de métricas (sesión de comerciante) | `/panel?tienda=store-demo` | 98 | 100 | 100 | 1657 ms | **2126 ms** | 75 ms | 0.000 | 5.3–5.8 |
| Personal · entrar (sin sesión) | `/staff` | 99 | 100 | 100 | 1655 ms | **1925 ms** | 69 ms | 0.000 | 5.1–5.2 |
| Verificar · sesión terminada | `/staff/verificar` | 98 | 100 | 100 | 1573 ms | **1992 ms** | 117 ms | 0.000 | 4.5–5.0 |
| Escáner | `/escanear` | 82 | 100 | 100 | 1578 ms | **2017 ms** | 665 ms | 0.000 | 4.4–4.8 |
| Carrito | `/carrito` | 93 | 100 | 100 | 1612 ms | **2346 ms** | 249 ms | 0.000 | 4.7–5.3 |
| Pagar con CoDi (formulario) | `/pagar` | 97 | 100 | 100 | 1582 ms | **2182 ms** | 121 ms | 0.000 | 5.9–7.3 |
| Pagar con CoDi (esperando al banco) | `/pagar` | 97 | 100 | 100 | 1596 ms | **2209 ms** | 131 ms | 0.000 | 7.0–10.3 |
| Comprobante · aún sin pago | `/comprobante` | 98 | 100 | 100 | 1661 ms | **2014 ms** | 76 ms | 0.000 | 7.0–8.5 |
| Comprobante pagado (QR en vivo) | `/comprobante` | 97 | 100 | 100 | 1668 ms | **2269 ms** | 94 ms | 0.032 | 6.4–6.7 |

What the inlining bought, measured as a matched A/B on `/` (three runs each, only the plugin
differs; raw trimmed LHRs and per-run load in [`lighthouse-ab/`](lighthouse-ab/)):

| Build | FCP (median) | LCP (median) | TBT | Performance |
|---|---|---|---|---|
| entry CSS as a separate request | 1785 ms | 2189 ms | 73–117 ms | 96–98 |
| entry CSS inlined | 1592 ms | 2175 ms | 75–137 ms | 97–98 |

The A/B ran while the machine was busier (load 46–94), so its absolute times are upper bounds;
the FCP gap between the two builds is the consistent signal. The render-blocking request is gone:
FCP drops **~200 ms** and every screen now reports no `render-blocking-resources`. LCP is
**unchanged within noise** (2.19 → 2.18 s in this pair; an earlier pair under lighter load measured
2.26 → 2.17 s). The screen still cannot paint until the entry JS has run and the feature chunk has
loaded, and the LCP graph also counts the webfonts. On the same build, three ad-hoc probes isolate
the remaining tail (Lighthouse, `/`, one run each unless noted):

| Probe | LCP |
|---|---|
| Inlined entry CSS (baseline) | 2.17 s |
| + preload the feature chunk and its stylesheet (removes one round trip) | 2.00 s (runs 1.998, 2.002, 2.004 s) |
| + block both `woff2` files (no webfonts) | 2.05 s |
| + preload the chunk/styles and block the fonts | 1.83 s |

The LCP element on `/` is `p.home__section-lede` (text) and on `/s/demo` the store `<h1>`; both
paint with the JS-built shell. The floor is the total critical payload — 44.6 KB gzip of entry JS,
~73 KB of webfonts and the shell — not one stylesheet request, so **#263's LCP acceptance is not
met by this change**. The scanner (TBT 665 ms) and cart (249 ms) rows are CPU-contended in this
sweep; the #257 re-measure (§6 F4) remains the scanner number.

## 3. Core Web Vitals vs the `AGENTS.md` §4.6 budget

| Budget | Target | Measured (lab) | Verdict |
|---|---|---|---|
| LCP | < 2.0 s | **2.16 s** on `/s/demo`, **2.23 s** on `/` (2026-12-07 sweep, §2.6, entry CSS inlined); 1.69–2.35 s across screens | **Not met** — 12 of 17 screens above budget; the stylesheet was not the limiting request |
| INP | < 200 ms | **112 ms p98** interaction-latency proxy (p75 48 ms, max 112 ms) | **Met** (lab proxy — see below) |
| CLS | < 0.05 | ≤ 0.036 (Lighthouse medians); 0 in the journey | **Met** |
| Initial JS | < 100 KB gzip | 44.6 KB gzip (build gate, §2.6) | **Met** |
| Accessibility | ≥ 95 | 100 on all 17 Lighthouse screens (axe: 0 violations on 19) | **Met** |
| Best Practices | ≥ 95 | 96–100 on all screens | **Met** |
| PWA | ≥ 95 | Lighthouse 12 has no PWA category; manual installability checks pass | **Met** (manual) |

### 3.1 LCP and CLS on the real shopper journey

The journey is: door QR → "Empezar a escanear" → manual barcode entry → two products → cart →
change quantity → pay → CoDi request → demo bank approves → receipt. The same
`PerformanceObserver`s that collect interaction latency also record the document's LCP and layout
shifts; the journey was run **3 times** with CDP CPU throttling 4× and Slow 4G.

| Run | load avg at start | LCP (document load) | CLS (whole journey) |
|---|---|---|---|
| 1 | 8.54 | 1420 ms | 0 |
| 2 | 11.51 | 1444 ms | 0 |
| 3 | 11.63 | 1316 ms | 0 |

LCP element: the store-entry `<h1>` ("Compra sin hacer fila"). CLS is 0 for the whole journey — no
cart, dialog, toast or receipt state produces a layout shift that counts.

### 3.2 INP lab proxy (not field data)

INP cannot be measured by one Lighthouse run, and there is no field traffic, so this is a **lab
proxy**: Playwright drives the real journey and `PerformanceObserver({type: 'event'})` records the
event timing entries (`durationThreshold: 16`). The interaction latency is the maximum event
duration per `interactionId`; the proxy INP is the p98 of those, per the INP definition.

- Runs: 3, median reported; 8 interactions per journey (the two `fill()` calls are scripted and
  do not produce interaction entries).
- Interaction latencies (run 3, ms): 24, 24, 24, 32, 32, 48, 104, 112.
- **p75 48 ms · p98 112 ms · max 112 ms** (ranges over the 3 runs: p98 104–176 ms).
- Interactions exercised: tap "Empezar a escanear", open "Escribir código", tap "Agregar
  producto", tap "Ver carrito", tap "Agregar uno", tap "Pagar", tap "Pagar con CoDi", tap
  "Aprobar pago".
- The runs started at load average 8.5–11.6 on a shared desktop; contention only inflates these
  timings, so **112 ms is the conservative side** of the budget. Raw data:
  [`cwv/shopper-journey.json`](cwv/shopper-journey.json).

**This is lab proxy evidence, not field data.** Real INP from shoppers does not exist yet (no
traffic); the same is true of field LCP/CLS.

## 4. Installability (Lighthouse 12 has no PWA category)

Checked directly in [`checks/keyboard-installability.json`](checks/keyboard-installability.json):
the manifest is served with HTTP 200 and declares `name`/`short_name` "Al Tiro", `start_url: /`,
`scope: /`, `display: standalone`, `theme_color`, `background_color`, `lang: es-MX`, a description
and 5 icons. Every icon is served 200 with the right content type, including a 192/512 `any` pair
and a 192/512 `maskable` pair. A service worker registers on the app origin and activates; with the
network **offline** the app shell still renders `/privacidad` (heading "Aviso de privacidad",
4,179 characters of content) — the offline shell works.

## 5. Accessibility

### 5.1 axe-core (WCAG 2.2 AA + best practice)

Tags: `wcag2a wcag2aa wcag21a wcag21aa wcag22a wcag22aa best-practice`. **0 violations on all 19
screens**, including all authenticated states. The default screenshot-free run is in
[`axe/`](axe/); every rule that passed is counted in the summary.

| Screen | violations | WCAG | best-practice | colour-contrast *incomplete* | rules passed |
|---|---|---|---|---|---|
| home | 0 | 0 | 0 | 1 | 35 |
| store-entry | 0 | 0 | 0 | 1 | 35 |
| store-unknown | 0 | 0 | 0 | 1 | 33 |
| privacy | 0 | 0 | 0 | 1 | 34 |
| not-found | 0 | 0 | 0 | 1 | 33 |
| merchant-auth | 0 | 0 | 0 | 1 | 37 |
| merchant-onboarding | 0 | 0 | 0 | 1 | 39 |
| merchant-payments | 0 | 0 | 0 | 1 | 37 |
| merchant-metrics | 0 | 0 | 0 | 1 | 36 |
| staff-auth | 0 | 0 | 0 | 1 | 35 |
| staff-verify-signedout | 0 | 0 | 0 | 0 | 33 |
| scanner | 0 | 0 | 0 | 1 | 33 |
| cart | 0 | 0 | 0 | 1 | 36 |
| checkout | 0 | 0 | 0 | 1 | 37 |
| checkout-waiting | 0 | 0 | 0 | 1 | 33 |
| exit-pass-empty | 0 | 0 | 0 | 1 | 33 |
| exit-pass | 0 | 0 | 0 | 1 | 39 |
| staff-home | 0 | 0 | 0 | 1 | 35 |
| staff-verify | 0 | 0 | 0 | 1 | 33 |

**The one incomplete result is colour contrast and it is not a failure.** axe could not determine
the painted background for **63 element instances** across 18 screens because the background comes
from a gradient or a pseudo-element (`.at-chip`, `h1.at-display`, `.at-price`, `.at-badge`,
`.at-dock__count`, `.at-band__lede`, the ghost button on the checkout band, `time`, the wordmark,
links in the band). Lighthouse's own colour-contrast audit (same axe engine) reported **no
failures**, and the design tokens every one of those elements uses are WCAG AA as computed from
`apps/pwa/src/ui/tokens.css`:

| Text / background pair | ratio | AA |
|---|---|---|
| `--color-ink` on `--color-canvas` | 15.31:1 | ✅ |
| `--color-ink` on `--color-surface` | 16.48:1 | ✅ |
| `--color-ink-muted` on canvas | 6.91:1 | ✅ |
| `--color-ink-subtle` on canvas | 5.07:1 | ✅ |
| `--color-on-band` on `--color-band` | 11.17:1 | ✅ |
| `--color-on-band-muted` on band | 7.04:1 | ✅ |
| `--color-on-brand` on `--color-brand` | 5.40:1 | ✅ |
| `--color-ink` on `--color-brand-soft` | 14.10:1 | ✅ |
| `--color-brand-text` on canvas | 5.98:1 | ✅ |
| `--color-accent-text` on accent-soft | 6.25:1 | ✅ |
| `--color-danger-text` on danger-soft | 4.52:1 | ✅ (thin margin) |
| `--color-on-accent` on accent | 8.87:1 | ✅ |

A human contrast spot-check of those gradient-backed elements remains a **nice-to-have** manual
step (see §6 F8), not an open WCAG failure.

### 5.2 Accessibility tree

Per-screen ARIA snapshots are in [`a11y/`](a11y/); the table summarises the structural checks.

| Check | Result on all 19 screens |
|---|---|
| One `<h1>` per screen, no heading-level skips | ✅ every screen (`headingSkips: []`) |
| `<main>` landmark | ✅ every screen |
| `<html lang>` | ✅ `es-MX` everywhere |
| Navigation landmark on shopper screens | ✅ scanner and cart have a `<nav>`; the top-level menu is a modal dialog trigger on every screen except `/privacidad` |
| Live regions (`role="status"`/`aria-live`) | ✅ each screen has the toast region + its own offscreen announcer; checkout has `#checkout-phone-error` live; scanner has its manual-entry error live |
| Accessible names for icon-only controls | ✅ axe `button-name`/`link-name`/`label` rules all pass; the menu trigger is `Abrir el menú`, the close control `Cerrar el menú` |
| Focus after render | ✅ on the screen `<h1>` on 16 of 19 screens; **body** on checkout, merchant metrics and merchant payments (F2) |
| `document.title` matches the screen | ✅ except the staff home after in-place sign-in (F3) |

### 5.3 Keyboard-only

Evidence: [`checks/keyboard-installability.json`](checks/keyboard-installability.json).

- **Focus is visible**: a focused control shows `outline: 3px solid rgb(18, 120, 74)` plus a
  shadow — not colour-only and not removed.
- **App menu (modal `<dialog>`)**: opens from the keyboard (Enter on `Abrir el menú`), focus moves
  to `Cerrar el menú` *inside* the dialog, Tab cycles through the 4 in-dialog controls; the only
  stop outside the dialog is the **browser chrome** (`document.activeElement === body`, i.e. the
  page is inert and no page content is reachable behind the sheet); **Escape closes it and focus
  returns to the trigger**. No keyboard trap.
- **Checkout help sheet** (`¿No te llegó el cobro?`): opening moves focus to `Entendido` inside
  the sheet; Escape closes it and focus returns to the trigger; no page content is reachable
  outside the modal (the sheet has one control, so Tab visits browser chrome between wraps).
- **Navigation**: activating a menu link moves focus to the new screen's `<h1>` and updates the
  document title (from "Escanea el QR de la entrada · Al Tiro" to "Entrar como personal · Al
  Tiro"), so screen readers announce the new screen.
- **Tab order**: the landing page focuses the `<h1>` on load, so the first Tab reaches the content
  links, then wraps to the menu trigger in the header. There is **no skip link** (F6), but the
  landmark + heading structure makes WCAG 2.4.1 pass (axe `bypass` passes).

### 5.4 Touch targets, reflow and text zoom

Re-measured for #268 (2026-12-07) at 360×780, filtering to visible interactive elements and
excluding inline links (WCAG 2.2 §2.5.8 exempts inline text links; the project budget in
`AGENTS.md` §4.1 is 44×44 px for pressables). The 200 % figures below are **re-measured with the
fixed harness**, not carried over from #26.

- **200 % root text size** (WCAG 1.4.4), forced 360 px layout viewport, root `font-size: 32px`:
  **19 of the 19 screens keep `layoutWidth = 360` with `innerWidth = 360` and
  `visualViewport.width = 360`** (`scrollWidth === innerWidth` holds on all of them at the same
  time). This includes the **scanner**, fixed in #257 (530 px → 360 px), so
  `text200.failingScreens` is empty and the harness exits 0. Representative screenshots:
  [`../screenshots/a11y-text-200/`](../screenshots/a11y-text-200/) (scanner, merchant metrics,
  staff home, checkout, cart, exit pass, onboarding, store entry). Per-screen numbers:
  [`a11y/`](a11y/) (`reflow.text200`), aggregate in
  [`axe/summary.json`](axe/summary.json) (`text200`).
- **320 px reflow** (WCAG 1.4.10): no horizontal overflow on any of the 19 screens; the
  `scrollWidth === innerWidth` signal is kept separately from the 200 % check and still passes on
  every screen (`reflow.at360`, `reflow.at320`).
- **No clipped interactive control** at 200 %: the text that cannot fit reflows or wraps (long store
  names, headings, receipt lines, the demo notice) instead of being cut. The demo notice is no
  longer a capped overlay: it is part of the band's flow (#398), so it grows with its text and the
  page scrolls instead of hiding the copy in an internal scroll area.
- **All pressables are ≥ 44×44 px** on every screen. `--tap-min` / `--tap-primary` are now pinned
  to 44/56 CSS px (unchanged at the default size): the user's 200 % text is spent on text, not on
  doubling every hit area, which is what pushed rows and the dock past the viewport. With one
  exception: the native `<input type="checkbox">` on the checkout ("Recordar en este teléfono") is
  20×20 px; its wrapping `<label>` is the clickable target with `min-block-size: var(--tap-min)`,
  so the effective target passes.
- **Method change**: the #26 check compared `scrollWidth` to `innerWidth`; in Chrome's mobile
  emulation both widen together (the #26 data recorded `scrollWidth = innerWidth = 530` on the
  scanner), so a widened layout passed. The new check forces the layout viewport to 360 px and
  compares against 360 / `visualViewport.width`; `scrollWidth === innerWidth` remains its own
  signal.
- Full numbers per screen: [`a11y/`](a11y/) (`targetSummary`, `reflow`).

## 6. Findings

Findings F1–F3 (focus/title after in-place re-renders) were fixed in #255, F4's decode-loop change
landed in #257 (scanner TBT 900 → 237 ms median in the lab; hardware attribution pending) and F7's
avoidable probes were removed in #259. The remaining findings are still tracked by their issues:

| Finding | Issue |
|---|---|
| F1, F2, F3 — focus and title after in-place re-renders | #255 |
| F4 — scanner main-thread cost | #257 |
| F5 — LCP budget and the quiet re-measure | #258 |
| F6, F9 — skip link and the privacy screen menu | #256 |
| F7 — expected 4xx probes logged as console errors | #259 |
| §7 — physical VoiceOver/TalkBack pass | #260 |

F8 (gradient-backed contrast) needs a human spot-check, not code; no evidence of a failure.

| # | Severity | Screen(s) | What fails | Criterion / metric | Evidence | Suggested fix (not applied) |
|---|---|---|---|---|---|---|
| F1 | Medium | `/pagar` (checkout) | Focus is lost to `document.body` after the loading state is replaced by the review form: the router focused the `<h1>`, then `render()` replaced the focused node and `setState` deliberately skips refocusing on `loading → review`. Screen-reader/keyboard users lose their place. | Focus management / WCAG 2.4.3 in spirit; not an axe violation | [`a11y/checkout.json`](a11y/checkout.json) (`focusAfterLoad: body`), [`axe/checkout.json`](axe/checkout.json) | **code**: in `apps/pwa/src/features/checkout/checkout-view.ts` `setState`, focus the new `<h1>` (or the form heading with `tabindex="-1"`) when the review render completes. |
| F2 | Medium | `/panel`, `/alta/pagos/:id` | Same focus loss after the async load: `focusAfterLoad` is `body` although the router focused the heading before the data arrived. | Focus management | [`a11y/merchant-metrics.json`](a11y/merchant-metrics.json), [`a11y/merchant-payments.json`](a11y/merchant-payments.json) | **code**: `apps/pwa/src/features/merchant-metrics/merchant-metrics-view.ts` (`focusTitle` lands after a re-render or on a non-focusable node) and `apps/pwa/src/features/merchant-payments/merchant-payments-focus.ts` (`status-title` must exist and be `tabindex="-1"` before focusing; re-check after each phase render). |
| F3 | Low | `/staff` (signed-in staff home) | The document title stays **"Entrar como personal · Al Tiro"** while the `<h1>` is "Personal de apoyo · Súper Al Tiro Demo": signing in replaces the screen without a navigation, so the title is never updated. | WCAG 2.4.2 Page Titled in spirit | [`a11y/staff-home.json`](a11y/staff-home.json) (`title` vs `h1`) | **code**: update `document.title` in `apps/pwa/src/features/staff/shell/staff-shell-view.ts` when the staff session changes (same for sign-out). |
| F4 | Medium | `/escanear` | Original audit: Performance 77, **TBT 900 ms**, Speed Index 2.59 s. Re-measured on 2026-12-07 after #257: performance **median 94** (runs 94 and 95, plus one contended outlier at 66), **TBT median 237 ms**; the remaining main-thread time is entry-bundle **Script Evaluation (~1.1 s under the 4× throttle)**, not the camera decode. | Performance budget / TBT (INP risk on the scanner) | [`lighthouse/scanner-257-run1.json`](lighthouse/scanner-257-run1.json), [`lighthouse/scanner-257-run2.json`](lighthouse/scanner-257-run2.json), [`lighthouse/scanner-257-run3.json`](lighthouse/scanner-257-run3.json), `mainthread-work-breakdown` in the LHRs | **Decode loop fixed (#257)**: `requestVideoFrameCallback` at a 120 ms bound, pause when hidden/covered/rotating. **Pending #257**: DevTools trace on a real Android and either entry-script reduction or a documented fallback if the camera stream/compositing dominates. |
| F5 | Medium | `/`, `/s/demo` and 10 more | **LCP above the 2.0 s budget.** The original finding (§2.4, quiet re-measure) was 2.08 s (`/s/demo`) and 2.09 s (`/`) with the render-blocking entry stylesheet on the path. **#263 removed that request** (§2.6, 2026-12-07): FCP fell ~200 ms while LCP did not move within noise, leaving **2.16 s (`/s/demo`) and 2.23 s (`/`)**; 12 of 17 screens remain above 2.0 s. Probes show the remaining floor is the 44.6 KB gzip entry JS plus ~73 KB of webfonts and the JS-built shell (preloading the feature chunk → 2.00 s; blocking the fonts → 2.05 s; both → 1.83 s; the original ~1.79 s experiment rendered unstyled, i.e. without the fonts). | Budget LCP < 2.0 s | [`lighthouse/summary.json`](lighthouse/summary.json) (`measuredAt` 2026-12-07), [`lighthouse/home-run1.json`](lighthouse/home-run1.json), [`lighthouse/store-entry-run1.json`](lighthouse/store-entry-run1.json) | **The stylesheet fix shipped (#263)**. Still open: meet the budget by cutting the webfont payload or painting the first screen before the entry bundle; both are outside the #263 files-in-scope and need their own issue. |
| F6 | Low | `/privacidad`, landing | **No skip link.** The router focuses the `<h1>` on load, so keyboard users start inside the content; on pages without a menu trigger (`/privacidad`) the only way back is the "Ir al inicio" link at the end. Landmarks + headings keep WCAG 2.4.1 satisfied (axe `bypass` passes), but a skip link is the expected affordance. | WCAG 2.4.1 — passes via landmarks; improvement | [`checks/keyboard-installability.json`](checks/keyboard-installability.json) (`skipLinks: []`) | **code**: add a visually-hidden skip link as the first focusable element in `apps/pwa/src/app/shell.ts`, targeting the outlet `<main>`. |
| F7 | Low | checkout, empty receipt, merchant screens, unknown store | Expected API probes were logged as console errors. **Fixed in #259**: the checkout reads the cart first and only asks for a checkout when the cart is locked (no more 404), and the receipt screen asks only when the visit started a payment (no more 409); the merchant screens already guard on the session hint and show no 401 in the current runs. The unknown-store 404 remains **unavoidable** without a public store-lookup contract. | Lighthouse Best Practices / `errors-in-console` | [`lighthouse/checkout-run1.json`](lighthouse/checkout-run1.json), [`lighthouse/exit-pass-empty-run1.json`](lighthouse/exit-pass-empty-run1.json), [`lighthouse/store-unknown-run1.json`](lighthouse/store-unknown-run1.json), [`lighthouse/summary.json`](lighthouse/summary.json) (2026-12-07 sweep) | **Done for the avoidable probes**; the unknown-store 404 is documented as unavoidable. |
| F8 | Info | all content screens | **63 colour-contrast checks were "incomplete"** in axe because the background is a gradient/pseudo-element (`.at-chip`, `h1.at-display`, prices, badges, band text, links). Lighthouse's colour-contrast audit reported no failures and every design-token pair in §5.1 is AA (worst 4.52:1). | WCAG 1.4.3 — automation limitation | [`axe/*.json`](axe/) | Manual spot-check of those gradient-backed elements on a device is recommended; no evidence of a failure. |
| F9 | Info | `/privacidad` | The privacy screen has no app-menu trigger (the other screens do); its only way out is the "Ir al inicio" link. Navigation consistency, not an axe/WCAG failure. | UX consistency | [`a11y/privacy.json`](a11y/privacy.json) (`menuButton: null`) | **code (optional)**: mount the same menu trigger on `/privacidad`. |

## 6.1 Where this leaves issue #26

- Lighthouse mobile for every reachable screen: **done** (17 states, 3 runs each); Accessibility
  100 and Best Practices 96–100 everywhere, so the ≥95 acceptance criterion is **met**.
- Core Web Vitals: **CLS and the INP lab proxy are inside budget** (CLS ≤ 0.036, INP proxy p98
  112 ms). **LCP is above budget**: 2.16 s (`/s/demo`) and 2.23 s (`/`) after the entry CSS was
  inlined in §2.6, with 12 of 17 screens above 2.0 s. The stylesheet request is gone; the
  remaining cost is the entry JS, the ~73 KB of webfonts and the JS-built shell, so #263's
  acceptance criterion is **not met** by that change.
- Findings: **filed**, see the table above. None was fixed here (files in scope).
- Real-device screen-reader pass: **pending hardware**, tracked in #260 with the human script.
- Reports published under `docs/evidence/`: **done**.

So #26's lab work is complete and its automated accessibility acceptance criteria are met. The
open items are the LCP budget (the #263 stylesheet fix shipped in §2.6, the remaining gap needs a
webfont/prerender change), the hardware-bound screen-reader pass (#260) and the scanner's hardware
attribution (#257; the decode-loop fix is merged and the lab re-measure is 94/237 ms).

## 7. Limitations

- **No physical devices. The VoiceOver/TalkBack pass has NOT been done.** This environment has no
  iPhone or Android device; claiming it would be false. The pass is tracked in #260 and the script
  to run it is [`screen-reader-script.md`](screen-reader-script.md). The copy-pasteable 12–15 minute human
  script covering the critical journey and the important states is in
  [`screen-reader-script.md`](screen-reader-script.md). The automated accessibility-tree,
  live-region, keyboard and reflow evidence in §5 is the substitute until that pass happens.
- **Shared, contended machine.** The primary Lighthouse sweep ran on a busy desktop (1-minute
  load average 8–150 during the runs; other sessions' Playwright/Chromium suites competed for the
  CPU). Contention only inflates lab timings, so those medians are conservative upper bounds. The
  **quiet re-measure** (§2.4) ran on the restarted machine at load 5–18 and is the number the LCP
  verdict uses; each run's load is recorded in
  [`lighthouse-quiet/summary.json`](lighthouse-quiet/summary.json) and in
  [`lighthouse/summary.json`](lighthouse/summary.json) for the primary sweep.
- **The inline-CSS change shipped; it is not the LCP fix it was expected to be.** The entry sheet
  is now inlined at build time (§2.6) under the `style-src 'unsafe-inline'` allowance from
  ADR-0018, with zero CSP violations in the E2E journey. It removed the only render-blocking
  request and cut FCP by ~200 ms, but LCP did not move within noise: the original ~1.79 s experiment had
  rendered **without** the stylesheet, so its webfonts (73 KB) never loaded. With styles applied,
  the LCP floor is the JS-built shell plus the webfont payload, not the stylesheet.
- **Lab, not field.** No field LCP/INP/CLS: there is no shopper traffic. The INP figure is a proxy
  measured on a scripted journey, not real user interactions.
- **Camera is fake.** Headless Chromium uses Playwright's fake media device; the scanner state is
  the real UI and the real decoder, but the frame content is a test pattern. Camera performance on
  a physical phone must be confirmed (F4).
- **Staff-authenticated screens were not Lighthouse-audited** (sessionStorage does not survive a
  new process); they were audited with axe and the accessibility tree while genuinely signed in.
  The signed-in Lighthouse numbers are missing, not passing by assumption.
- **Installability is manual.** Lighthouse 12 has no PWA score; the manifest, icons, service
  worker and offline shell were checked directly (§4). The real browser install prompt was not
  exercised.
- **Not run / not covered:** no Safari/iOS or Firefox engine run (the automated pass is
  Chromium-only); no axe on the staff "receipt verified" result state; no Lighthouse on
  `/staff`/`/staff/verificar` signed in; no production URL re-measure (local fake-adapters build
  only); no INP/CLS field data; no physical screen-reader pass.

## 8. Reproduce

```bash
# 1. Build and serve one origin (fake adapters, built PWA, demo dashboard seeded).
npm run build
PORT=3000 ADAPTERS=fake PWA_DIST_PATH=apps/pwa/dist BUILD_SHA=$(git rev-parse --short HEAD) \
  SEED_DEMO_SALES=true node apps/api/dist/main/server.js &

# 2. Tooling not in the lockfile (git status stays clean).
npm i --no-save --package-lock=false axe-core@4.14.1 lighthouse@12.8.2
export CHROME_PATH="$HOME/Library/Caches/ms-playwright/chromium-1255/chrome-mac-x64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing"

# 3. The four evidence modes (sequential; Lighthouse last and alone).
node docs/evidence/audit-harness.mjs axe
node docs/evidence/audit-harness.mjs checks
node docs/evidence/audit-harness.mjs cwv
node docs/evidence/audit-harness.mjs lighthouse

# Kill the server; the profiles and run caches live under /tmp/al-tiro-audit and are disposable.
```

Re-measuring the LCP finding on an idle machine: run the same `lighthouse` mode when `uptime`
shows a low 1-minute load and no other Playwright/vitest jobs are running, then compare the
medians. The quiet re-measure in §2.4 was produced this way and kept in
`lighthouse-quiet/summary.json` (the primary, contended sweep stays in `lighthouse/`). A plain CLI run of one screen works too and is
what `docs/PERFORMANCE.md` used:

```bash
npx lighthouse http://localhost:3000/s/demo \
  --chrome-path="$CHROME_PATH" --chrome-flags="--headless=new" \
  --only-categories=performance,accessibility,best-practices \
  --output=json --output-path=/tmp/lh-demo.json
```

The initial-JS gate is part of `npm run build` (`node scripts/check-initial-js-budget.mjs`):
42.0 KB gzip against the 100 KB budget.

## 9. Artefact index

| Path | Contents |
|---|---|
| [`lighthouse/`](lighthouse/) | primary (contended) sweep: one reduced LHR per run (`<screen>-runN.json`) + `summary.json` (per-run metrics, medians, min/max, load average) |
| [`lighthouse-quiet/`](lighthouse-quiet/) | quiet re-measure (§2.4): `summary.json` with all 17 screens × 3 runs (metrics + load average per run) and the landing screens' reduced LHRs |
| [`axe/`](axe/) | axe-core JSON per screen + `summary.json` (violations, incomplete, passes, rule ids) |
| [`a11y/`](a11y/) | per-screen accessibility tree (ARIA snapshot inline), headings, landmarks, live regions, targets, reflow/zoom, focus after render |
| [`checks/keyboard-installability.json`](checks/keyboard-installability.json) | keyboard-only checks (tab order, focus ring, menu, help sheet, focus after navigation) + manifest/icons/service-worker/offline shell |
| [`cwv/shopper-journey.json`](cwv/shopper-journey.json) | 3 runs of the shopper journey: interaction latencies (INP proxy), LCP, CLS, load average |
| [`screen-reader-script.md`](screen-reader-script.md) | the pending VoiceOver/TalkBack manual pass, with pass/fail criteria |
| [`audit-harness.mjs`](audit-harness.mjs) | the whole harness (modes `recon`, `axe`, `checks`, `cwv`, `lighthouse`) |
