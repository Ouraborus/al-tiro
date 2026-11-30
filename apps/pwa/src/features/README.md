# Features

One folder per screen. A feature never imports another feature (enforced by ESLint).
It may use `src/app` (router, event bus), `src/ui`, `src/services`, `src/i18n`,
`@al-tiro/contracts` and `@al-tiro/domain`.

```
features/<feature>/
├─ index.ts              route + element registration (the only public export)
├─ <feature>-view.ts     web component: rendering and events only
├─ <feature>-state.ts    state + transitions, no DOM
├─ <feature>.css         styles using design tokens only
├─ <feature>.service.ts  calls to services/ (API, scanner, storage)
└─ <feature>.test.ts
```
