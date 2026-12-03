# ADR-0013 — App navigation: one shell-owned menu on every screen

- Status: accepted
- Date: 2026-12-03
- Issue: #155. Extends [ADR-0004](0004-pwa-shell-routing-and-offline.md) (PWA shell).

## Context

The PWA grew screen by screen, and each screen only links to the next step of its own journey:
`/alta` to its stores, `/alta/pagos` back to `/alta`, `/panel` back to `/alta`, the scanner to the
cart, the cart to the scanner. Nothing owns the app's destinations as a whole, so several screens
are dead ends:

- Right after sign-up a merchant is on `/alta` with no link to the shopper home (`/`) where the
  store directory lives, and no link to the panel until the first store exists.
- `/s/:entryCode` (the store door) links only to the merchant path; `/alta/acceso`, `/staff` and
  `/staff/verificar` have no link home.
- The scanner has no exit other than scanning, and `/panel` only goes back to `/alta`.
- The 404 and load-failed shell messages had a home action but no way to the merchant side.

A review of every route with Playwright confirmed no console errors but, on those screens, zero
global navigation. The fix is a navigation feature, not one more link per screen: the next screen
added would otherwise be a new dead end and reviewers would find the app hard to explore.

## Decision

**The shell owns one app menu.** `app/app-menu.ts` builds a single `<at-bottom-sheet>` with a
`<dialog>` (native modal: focus trap, Esc, light dismiss), appended to `<body>` next to the toast
region by `startShell`. Screens render only a trigger (`createMenuTrigger`) in the top row of
their band; they never build destinations, so navigation stays in one place and no feature
imports another.

**Destinations are role-aware and computed when the sheet opens.** The entries are Inicio (`/`),
Mis tiendas (`/alta`) or Para comercios (`/alta/acceso`) when there is no merchant session, Panel
de ventas (`/panel`, merchant session only), Personal de apoyo (`/staff`) and Cerrar sesión
(merchant session only; it revokes the cookie through the API and clears the session hint, keeping
the last-created-store view preference, which is not a credential). The session read is the display hint from ADR-0011, so the menu never gates access: the
API still decides.

**Links are plain `<a href>` and go through the existing router.** The router intercepts the
click, swaps the screen with its directional transition and moves focus to the new `<h1>`; the
sheet closes on the click so it never covers the next screen. It also closes on its close button,
Escape/light dismiss, and `popstate`, so browser back/forward cannot leave it over a new screen.
The current destination is marked with `aria-current="page"`.

**Every screen's top row gets the trigger**, including the scanner's own camera header, the staff
verification header and the shell messages. The public `/privacidad` notice is the one exception:
it is a legal leaf opened from the app and its wordmark links home, so it adds no destination row. The trigger is an icon button with an accessible name
("Abrir el menú") and `aria-haspopup="dialog"`; the band styling gives it the contrast of the
other band actions (`DESIGN.md`).

## Alternatives considered

- **Persistent bottom tab bar.** Rejected: it competes with the cart's thumb-zone dock and the
  scanner's full-height camera, and it adds destinations to shopper screens whose whole design is
  "one next step". A sheet is opened on purpose and dismissed.
- **A global top app bar above each screen.** Rejected: every screen already opens with the monte
  band, so a second bar duplicates the wordmark and costs vertical space on a 360×780 phone.
- **One link per screen to home.** This is the current state, and it does not scale: a new screen
  needs a new link, and the merchant destinations still have no owner.

## Consequences

- New screens include the trigger in their top row (`createMenuTrigger`), like they include the
  band today; the app-menu unit tests and the navigation E2E spec cover the screens they exercise.
- Menu copy lives in `shell.menu` in `es-MX.ts`; no destination labels are hard-coded.
- The sheet is not routed: there is no `/menu` address, so a reload or a shared link never opens
  over a screen.
- With enlarged OS text the band top row wraps to a second line instead of pushing the trigger
  off-screen, and the menu rows drop the decorative caret and shrink the decorative lead (a
  container query on the row's own font size) so labels and hints keep a readable measure at 200%.
  Touch targets stay ≥ 44 px: the row, not the lead, is the target.
- Merchant sign-out moved conceptually to navigation but the existing "Cerrar sesión" buttons
  stay on `/alta` and `/staff`: removing them is a separate UX decision.
- Staff sessions still live in `sessionStorage`; the menu does not show "Cerrar sesión" for staff
  because that button belongs to `/staff`, where the session exists.
