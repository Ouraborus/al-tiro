# @al-tiro/pwa

Mobile-first PWA for shoppers and store staff. TypeScript + native Web Components + modern CSS
(see ADR-0002). Follows `DESIGN.md`, `docs/UX_WRITING.md` and modern-web-guidance.

```
src/
├─ app/        entry, shell, router, event bus, composition root
├─ features/   one folder per screen; features never import each other
├─ ui/         design tokens + primitives (no copy, no features)
├─ services/   API client, scanner, storage, realtime
└─ i18n/       es-MX.ts — every visible string
```

## Run

```bash
npm run dev:pwa   # Vite on :5173, reachable from a phone on the same network
```

Test on a real phone first (360×780 is the reference viewport).
