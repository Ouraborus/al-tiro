# ADR-0004: PWA shell — routing, offline behaviour and service worker

- Status: accepted
- Date: 2026-11-30
- Issue: #13

## Context

Every screen (entry, scanner, cart, checkout, receipt, staff) needs the same frame: real
addresses, back gesture, installability and a sensible answer to a weak signal inside a store.
Screens are built in parallel issues and must not touch shared code to be added
(`docs/EXECUTION_PLAN.md`, principle 3). Payment must never be faked by a cache.

## Decision

**Routing.** A small History API router (`apps/pwa/src/app/router.ts`), no framework:

- Each screen exports a `FeatureDefinition` (`id`, `path` like `/s/:storeCode`, journey `order`,
  `title`, lazy `load`). `src/features/index.ts` lists them; adding a screen is one folder and one line.
- Same-origin `<a href>` clicks are intercepted; screens write plain links. Modified clicks,
  `target` and `download` are left to the browser.
- Screen code is loaded on first visit (one chunk per screen) and cached; a failed download
  shows a retry message instead of a blank page.
- Screens swap inside a view transition that slides forward or back along the journey `order`
  (modern-web-guidance *directional-navigation-transitions*). The direction is an attribute on
  `<html>` so it works wherever view transitions exist; no transition otherwise or with reduced
  motion.
- After each navigation focus moves to the screen's `<h1>` and the title changes, so assistive
  technology announces the new screen.

**Client state and offline.**

- Screens talk to the API only through the `ShopperApi` port (`HttpShopperApi` built from the
  shared `ENDPOINTS` registry with runtime validation; `InMemoryShopperApi` on the real domain
  `Cart` for tests and demos). Failures are values, never exceptions.
- The current visit (session id, store, last known cart) is kept in `localStorage` behind a
  `KeyValueStore` port, so a reload or a dead zone does not lose the cart, and the cart can be
  shown offline. The session id never appears in a URL.
- Scans made offline, or whose request failed in transit, go to an ordered on-device queue
  (`ScanQueue`) and are sent when the connection returns. We do not use Background Sync: it is
  Chromium-only, and the shopper has the app open while shopping.
- Payment is not queued. Checkout requires a live connection and the UI says so.

**Service worker** (`src/app/sw/`, built to `/sw.js`):

- Precaches the app shell; the file list and a content hash are injected at build time by a
  small Vite plugin, so every deploy gets a new version without a third-party library.
- Navigations: network first (4 s budget), cached `index.html` as fallback.
- Static files: cache first.
- `/v1/` and `/health` are never handled: live data and payment state never come from a cache.
- A new version waits until all tabs are closed (no automatic `skipWaiting`), so the app is not
  swapped under a shopper who is paying. The shell tells the user an update is ready.

**Install.** A manifest with a stable `id`, any and maskable icons generated from the logo
(`npm run pwa:icons`), and an `InstallController` that uses `navigator.install()` where it
exists and `beforeinstallprompt` otherwise (modern-web-guidance *install-web-app*).

## Consequences

- Screens are independent and testable with in-memory adapters (`app/test-support.ts`).
- The PWA calls the API on its own origin; Vite proxies `/v1` in development and preview, and
  the production host must do the same or set `VITE_API_BASE_URL` (CORS allow-list on the API).
- The E2E suite (`e2e/`, Playwright at 360×780) runs the built PWA against the built API on every
  PR, including the offline reload.
- Lighthouse no longer has a PWA category; installability is verified by the E2E suite instead
  (manifest fields, icons, active service worker, offline start).
