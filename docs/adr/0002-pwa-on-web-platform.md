# ADR-0002: PWA built on the web platform (TypeScript, Web Components, modern CSS)

- Status: accepted
- Date: 2026-11-30
- Issue: #2

## Context

Shoppers use their own phones inside the store, often mid-range Android devices on weak
connections. Installing a native app is a barrier, so the product is a PWA. The UI is a
handful of focused screens (entry, scanner, cart, checkout, exit pass, staff tools).
The team follows Google Chrome's **modern-web-guidance**, whose guides are written for vanilla
HTML, CSS and JavaScript and target Baseline features.

## Decision

- **No UI framework.** Screens are native Custom Elements written in TypeScript, styled with
  modern CSS (custom properties as design tokens, container queries, `:has()`, view transitions)
  following modern-web-guidance.
- **Vite** for development and bundling, with `build.target: 'baseline-widely-available'`.
- **One folder per feature** (`apps/pwa/src/features/<feature>`); features cannot import each
  other (enforced by ESLint). Shared building blocks live in `ui/`, `services/`, `i18n/` and
  `app/`.
- All visible copy lives in `apps/pwa/src/i18n/es-MX.ts`.

## Consequences

- Small bundle and fast start on low-end phones (budget in `AGENTS.md` §4: < 100 KB gzip JS).
- Direct use of platform APIs we need (`BarcodeDetector`, Wake Lock, Web Install, Service
  Worker) without wrappers.
- We write a little more plumbing (router, state helpers). Accepted: it is small, tested and
  lives in `app/`.

## Alternatives considered

- **React / Vue / Svelte**: familiar, but add runtime weight and push patterns that work against
  the platform-first guidance. Rejected.
- **Native iOS/Android apps**: best camera control, but installation friction kills the "walk in
  and scan" flow, and doubles the work. Rejected for the hackathon; the API stays reusable.
