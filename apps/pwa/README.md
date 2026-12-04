# @al-tiro/pwa

Mobile-first PWA for shoppers and store staff. TypeScript + native Web Components + modern CSS
(see ADR-0002 and ADR-0004). Follows `DESIGN.md`, `docs/UX_WRITING.md` and modern-web-guidance.

```
src/
├─ app/        entry, shell, router, app menu, event bus, composition root, service worker
├─ features/   one folder per screen; features never import each other
├─ ui/         design tokens + primitives (no copy, no features)
├─ services/   ports and adapters: API client, storage, connectivity, offline scan queue
└─ i18n/       es-MX.ts — every visible string (namespaces in es-MX/)
```

## Run

```bash
npm run dev:pwa   # Vite on :5173 (reachable from a phone on the same network), /v1 proxied to :3000
npm run dev       # API + PWA together
```

Test on a real phone first (360×780 is the reference viewport). The component gallery is at
`/dev/ui/` under `npm run dev:pwa` only; it is not part of the production build.

## Add a screen

1. Create `src/features/<name>/` (template in `src/features/README.md`).
2. Export a `FeatureDefinition` from its `index.ts`:

   ```ts
   export const cartFeature: FeatureDefinition = {
     id: 'cart',
     path: '/carrito',
     order: 30, // journey position: decides the slide direction
     title: (strings) => strings.cart.title,
     load: async () => defineView('at-cart-screen', (await import('./cart-view')).CartView),
   };
   ```

3. Add it to `FEATURES` in `src/features/index.ts`. Nothing else in the shell changes.
4. Give its top row the app menu trigger (`createMenuTrigger` from `src/app/app-menu.ts`) so the
   screen is not a navigation dead end (#155).

The view receives a `ViewContext` (`params`, `query`, `strings`, `services`, `navigate`) before it
is connected, renders one `<h1>` (focused after navigation) and uses plain `<a href>` links.

## Offline

- The shell (HTML, JS, CSS, fonts, icons) is precached by the service worker; the app opens
  without a connection after the first visit.
- The current visit and last known cart live on the device (`ShopperSessionStore`).
- Scans made offline wait in `ScanQueue` and are sent, in order, when the connection returns.
- Paying requires a connection. The API is never served from a cache.

The service worker is only registered in production builds (`npm run build`, then
`npm run preview --workspace @al-tiro/pwa`).

## Test

```bash
npm run test:unit            # includes the pwa project (happy-dom)
npm run build && npm run test:e2e   # Playwright, built PWA + API, 360×780
```

## Icons

`npm run pwa:icons` regenerates `public/icons/` from the logo mark in `src/ui/brand/logo-mark.ts`.
