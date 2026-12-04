# Manual screen-reader pass (VoiceOver + TalkBack) — issue #26

The audit on 2026-12-04 ran in a headless-Chromium environment with no physical iOS or Android
device. **This physical-device pass has NOT been done.** It is the one acceptance item of #26 that
needs hardware: a human with a phone, VoiceOver on iOS/Safari and TalkBack on Android/Chrome.

The automated evidence that supports (but does not replace) this script is in
[`accessibility-performance-audit.md`](accessibility-performance-audit.md) §5: axe-core WCAG 2.2 AA
(0 violations on 19 screens), the accessibility tree per screen
([`a11y/`](a11y/)), focus/keyboard behaviour ([`checks/`](checks/)) and touch-target/reflow
measurements.

## Before you start (2 minutes)

1. Build and serve the app locally exactly like the audit (see the report's **Reproduce**
   section), or open the public demo. Local is better: it is the same build the artefact was
   measured on.
2. iPhone: Settings → Accessibility → VoiceOver → on (or triple-click the side button). Set
   **Speaking rate** to your comfortable speed. Use **Safari**, not a WebView app.
3. Android: Settings → Accessibility → TalkBack → on (or the accessibility shortcut). Use
   **Chrome**.
4. Demo data you need: store entry code `demo`; staff store code `demo` with PIN `4821`; demo
   merchant `demo@al-tiro.mx` / `al-tiro-demo`.
5. Have a second screen (or the desktop browser) open the same local server, signed in as staff,
   so you can verify the shopper's receipt QR at the end: `/staff`, code `demo`, PIN `4821`.
6. Keep a log. A row per step: **what was announced / what should have been announced / pass or
   fail**. Any failure goes in the issue with the phone model, OS version and screen-reader
   version.

Target time: 12–15 minutes. Do the whole journey once per screen reader; you do **not** need to
redo the checkout twice.

## Script

### Part A — Door and first impression (2 min)

| # | Step | What should happen | Pass/fail |
| - | ---- | ------------------ | --------- |
| A1 | VoiceOver/TalkBack on. Open `/s/demo`. | The page title/first announcement names the store (`Súper Al Tiro Demo`) and the screen heading `Compra sin hacer fila`; the three "Así funciona" steps are read as a list; the primary button `Empezar a escanear` is reachable and its description mentions the camera permission. Swipe order follows the visual order. | |
| A2 | Open the menu (button `Abrir el menú`). | Focus moves into the menu; each destination is announced with its name and hint; `Cerrar el menú` is present; nothing behind the menu is reachable; dismissing returns focus to the trigger. | |
| A3 | Reload while offline: enable Airplane mode and open `/s/demo`. | The screen explains there is no connection and what to do; it is not a blank page and the error is announced automatically, not only when focused. Entering the store works again once the signal returns. | |

### Part B — Scanning (3 min)

| # | Step | What should happen | Pass/fail |
| - | ---- | ------------------ | --------- |
| B1 | Tap `Empezar a escanear`; allow the camera. | The scanner heading (`Escanea tus productos`) is announced on arrival; the camera state ("Buscando…") is announced once and not repeated endlessly; you can reach the manual entry control without the camera stealing focus. | |
| B2 | Use `Escribir código`, type `7501055901425`, tap `Agregar producto`. | The dialog announces its title and the field label/hint; after adding, the item name and price are announced, the cart count changes and the change is announced (`role="status"`), and focus returns somewhere sensible (not lost to the page body). | |
| B3 | Open `Escribir código` again and enter an invalid code, e.g. `123`. | The error says what happened and what to do, is announced, and focus moves to the field or the error (not silently coloured red). | |
| B4 | Add a second real product (e.g. `7501295600157`) and go to `Ver carrito`. | Heading `Tu carrito` announced; each item's quantity controls have accessible names that include the product name (`Cantidad de …`, `Agregar uno`, `Quitar …`); the total is announced as money (`$59.50`), not digit by digit. | |

### Part C — Cart and paying (4 min)

| # | Step | What should happen | Pass/fail |
| - | ---- | ------------------ | --------- |
| C1 | Change the quantity with `Agregar uno`; remove an item; use `Deshacer`. | Every change is announced (total/product count), including the undo. No announcement is duplicated three times; the total update is not noisy. | |
| C2 | Tap `Pagar $…`. On the checkout screen, focus the phone field and send an invalid number, e.g. `123`. | The field has a label and a hint; the invalid state is announced with the fix, and the error is linked to the field. | |
| C3 | Enter a valid phone, tap `Pagar $… con CoDi`, then `Aprobar pago` (demo). | The waiting screen heading (`Acepta el cobro en tu banco`) is announced; the countdown timer is announced at most once per meaningful change and does not interrupt every second; the bank-approved state and then the receipt are announced. | |
| C4 | On the waiting screen, open `¿No te llegó el cobro?` and dismiss it. | Focus moves into the sheet, its content is read in order, only the sheet is reachable, and dismissing returns focus to the trigger. | |

### Part D — Receipt and exit (2 min)

| # | Step | What should happen | Pass/fail |
| - | ---- | ------------------ | --------- |
| D1 | Arrive at `/comprobante`. | Heading `¡Listo, al tiro!` announced; the receipt QR is announced as an image with its amount (`Código QR de tu comprobante de compra por $…`); the live QR rotation does **not** spam announcements; the total and the paid state are announced. | |
| D2 | With the second phone signed in as staff (`/staff`, demo, 4821), scan the shopper's QR from `/staff/verificar`. | The staff screen announces the camera state and the verdict (`válido` / `ya verificado`), with the amount and a way out. Verify once; verify again: the second verdict is announced too. | |
| D3 | Back on the shopper phone, reload `/comprobante`. | The receipt is still readable (offline queue/session) or the screen says clearly why not; nothing is announced as an English leftover or as raw data. | |

### Part E — Staff and merchant screens (3 min)

| # | Step | What should happen | Pass/fail |
| - | ---- | ------------------ | --------- |
| E1 | Sign out. Open `/staff`, enter code `demo` and PIN `4821` with the screen reader only. | Fields have labels and `inputmode` hints; the wrong-PIN error is announced; after sign-in the staff heading is announced and **the document title/announcement matches the new screen** (automatic evidence found the title staying `Entrar como personal`; confirm whether the screen reader still announces the new heading). | |
| E2 | Open `/panel?tienda=store-demo` as the demo merchant (sign in at `/alta` with the published credentials). | The `Datos de demostración` banner is announced as a labelled region; the metrics are read in a sensible order (period, store, amount, then the detail lists), not as an unstructured blob; the period/store controls are operable and announce selection. | |

## Pass/fail criteria

The physical pass fails if any of the following happens:

- A control has no accessible name, or a state/error is shown only visually.
- Focus is lost to the top of the page/body after an in-app navigation, after a dialog, or after a
  payment state change; or a modal lets you reach content behind it.
- A repeated update (timer, live QR, cart total) interrupts the screen reader continuously, or an
  important change is silent.
- Content is clipped, overlaps or needs horizontal scrolling at 200 % text size or with the
  system font scaled up.
- Any Spanish copy is announced with raw English, symbols, or unformatted data (e.g. money read
  digit by digit).
- An error or offline state is not announced automatically.

## Result log

| Date | Device / OS | Screen reader | Tester | Failures | Screenshot/log |
| ---- | ----------- | ------------- | ------ | -------- | -------------- |
| _pending: needs hardware_ | | | | | |
