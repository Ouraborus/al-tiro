# Features

One folder per screen. A feature never imports another feature (enforced by ESLint).
It may use `src/app` (router, event bus, `defineView`), `src/ui`, `src/services`, `src/i18n`,
`@al-tiro/contracts` and `@al-tiro/domain`.

**Dependency direction (#185).** The shell never knows the screens: `src/app/**` must not import
`src/features/**`. The PWA entry point (`src/main.ts`) imports this registry
(`src/features/index.ts`), which imports every feature definition, and passes the list to
`startShell({ features })`. Features import the shell (allowed); the shell does not import a
feature. `tests/architecture/import-boundaries.test.ts` enforces both directions.

```
features/<feature>/
├─ index.ts              FeatureDefinition (the only public export)
├─ <feature>-view.ts     web component: rendering and events only
├─ <feature>-state.ts    state + transitions, no DOM
├─ <feature>.css         styles using design tokens only
├─ <feature>.service.ts  calls to services/ (API, scanner, storage)
└─ <feature>.test.ts
```

The state and service modules are optional: `home/` is view + service and `privacy/` is a single
view, because they have no transitions to model.

Registration: add the definition to `src/features/index.ts` (one line). The contract is
`FeatureDefinition` in `src/app/feature.ts` (example in `apps/pwa/README.md`, "Add a screen").

Screens talk to each other through the router (`context.navigate`, links) and the event bus
(`cart-changed`, `scan-rejected`, `connectivity-changed`, `install-availability-changed`).
Tests mount screens with in-memory adapters from `src/app/test-support.ts`.
