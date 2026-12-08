# Manual screen-reader pass (VoiceOver + TalkBack) — script for issue #260

The audit on 2026-12-04 ran in a headless-Chromium environment with no physical iOS or Android
device. **This physical-device pass has NOT been done.** It is the one acceptance item that needs
hardware: a human with a phone, VoiceOver on iOS/Safari and TalkBack on Android/Chrome.

- The last automated evidence that supports (but does not replace) this script is in
  [`accessibility-performance-audit.md`](accessibility-performance-audit.md) §5: axe-core WCAG 2.2 AA
  (0 violations on 19 screens), the accessibility tree per screen ([`a11y/`](a11y/)), focus/keyboard
  behaviour ([`checks/`](checks/)) and touch-target/reflow measurements.
- The source-level review that grounds every "expected announcement" below, the per-device record
  table and the current findings are in [`screen-reader-pass.md`](screen-reader-pass.md).
- This script is written against `origin/main` @ `58edf23`. If the app changed, re-check the cited
  source before blaming the device.

**Result to fill in:** the per-step `Result` columns here plus the per-device table in
[`screen-reader-pass.md`](screen-reader-pass.md) §4.

## Before you start (3 minutes)

1. **Choose the origin, and know what each one can test.** The offline steps (A3, D3) need the
   production service worker, which only registers in a production build served over **HTTPS** (or
   from `localhost`). A phone opening `http://<laptop-LAN-IP>:…` gets no service worker, so a reload
   with airplane mode on shows the browser's error, not Al Tiro's offline screen.

   - **Easiest full run (recommended):** the public demo <https://al-tiro.onrender.com> (HTTPS,
     production build, `demo` is the simulated store). Record the URL and, if the deployment shows
     it, the build SHA; note the date.
   - **Local, exact build:** build and serve one origin from the repository root, then expose it
     over HTTPS (a tunnel) or run the whole script from `localhost` through desktop-browser device
     emulation for the non-speech steps. Plain `http://<LAN-IP>:3000` is fine for A1–E2 except
     A3/D3.

   ```bash
   npm ci
   npm run build
   PORT=3000 ADAPTERS=fake PWA_DIST_PATH=apps/pwa/dist BUILD_SHA=$(git rev-parse --short HEAD) \
     SEED_DEMO_SALES=true node apps/api/dist/main/server.js
   ```

   Record the URL and SHA in the result table. `npm run dev` is also usable for the online steps
   (API in `ADAPTERS=fake` on :3000, PWA on :5173), but it has no service worker, so it cannot test
   A3/D3.
2. **iPhone:** Settings → Accessibility → VoiceOver → on (or triple-click the side button). Use
   **Safari** for the whole run, not a WebView app. Keep **Speaking rate** at your normal speed
   (do not slow it down to make a step pass).
3. **Android:** Settings → Accessibility → TalkBack → on (or the accessibility shortcut). Use
   **Chrome**. Keep **speech rate** at your normal speed.
4. **Demo data:** store entry code `demo`; staff sign in with the reviewer account
   `revisor@al-tiro.mx` / `al-tiro-demo` (ADR-0020); demo merchant `demo@al-tiro.mx` /
   `al-tiro-demo`. The demo store (`Súper Al Tiro Demo`) simulates the bank, so
   the CoDi waiting screen has "Aprobar pago", "Rechazar" and "Dejar vencer" buttons.
5. **Second screen:** keep a desktop browser (or a second phone) signed in with the reviewer
   account at `/entrar` so you can scan the shopper's receipt QR in D2.
6. **Record, don't infer.** A step passes only if you *heard* it. Write what the screen reader
   actually said next to the expected text; "it looks fine" is not a result. Any failure needs the
   phone model, OS/browser version, screen-reader version, step number and what was heard instead.

Target time: **15–20 minutes for the first phone**, then ~10 for the second once you know the
flow. Do the whole journey once per screen reader; you do not need to redo it on the second phone
if you swap phones for the same steps.

### How to read a row

- **Gesture** uses the gesture both screen readers share: **swipe right** = next element, **swipe
  left** = previous element, **double-tap** = activate the focused element, **two-finger swipe**
  = scroll. VoiceOver also has the rotor (two-finger twist) and TalkBack has "read from top".
- **Expected announcement** is what the screen reader should say, written as
  `role · accessible name · state` where it matters (heading level, link, button, pressed,
  disabled, dialog, alert, live status). The strings are the real es-MX copy from
  `apps/pwa/src/i18n/es-MX/`, and the role/state comes from the source anchors in [`screen-reader-pass.md`](screen-reader-pass.md) §5.1.
- **Pass / fail criterion** is the only thing that makes the step pass. If the screen reader says
  something reasonable but not exactly the quoted text, the step still passes: the quotes are the
  expected meaning and role, not a transcription contest. What must match is the *information*:
  role, name, state and next step.
- **Result:** write `PASS`, `FAIL` (with what was heard and where), `N/A` (with why) or
  `NOT RUN` (with why). Do not leave a row empty: an empty row is an unexecuted step and cannot
  close #260.

### Known from the static review (expected failures, do not re-file)

These are already known from source and are tracked in other issues; write them down as `FAIL`
with "known, tracked in #…" instead of opening a new issue.

| Where in the script | Known source limitation | Tracked in |
|---|---|---|
| C2 first half | After the checkout loading state, focus is deliberately **not** moved to the review `<h1>`, so VoiceOver/TalkBack announce nothing after the spinner. | #255 |
| E2 initial load | The merchant metrics screen moves focus to its `<h1>` before the data arrives and never restores it, so the announced heading can end at `document.body`. | #255 |
| E1 success | After a successful staff sign-in the `<h1>` is announced but `document.title` stays "Entrar como personal · Al Tiro". | #255 |
| B1 | The camera "starting" state has no announcement in source (only camera *errors* are announced as alerts). Expected behaviour: silence while the camera warms up. | not filed (see SR-1 in [`screen-reader-pass.md`](screen-reader-pass.md) §5) |

## Script

### Part A — Door, menu and offline (2 min)

| # | Step | Gesture | Expected announcement (role · name · state) | Pass / fail criterion | Result |
|---|------|---------|---------------------------------------------|-----------------------|--------|
| A1 | Turn the screen reader on. Open `/s/demo` and wait for "Abriendo la tienda" to be replaced. | Open the URL; wait 3 s; then **swipe right** through the screen. | Document title `Entrada · Al Tiro`. Focus lands on heading level 1 `Compra sin hacer fila` (router focuses it). Swiping up first: store chip text `Súper Al Tiro Demo`, then the h1, then paragraph `Tu teléfono es la caja: escaneas, pagas con CoDi y te vas.` Then heading level 2 `Así funciona` followed by a **list of 3 items**: `Escanea cada producto…`, `Paga con CoDi…`, `Muestra tu comprobante…`. Then link `Da de alta tu tienda en Al Tiro`. On the **first run only** (camera permission still in `prompt`): paragraph `Te pediremos permiso para usar la cámara. Solo la usamos para leer códigos de barras.` and `Empezar a escanear` is a button with that paragraph as its description. | **PASS** if: the h1 is announced on arrival (name + level), the store name is reachable, the three steps read as an ordered list of 3, and `Empezar a escanear` is a named button (with the camera description on a first run). **FAIL** if the first announcement is missing/unnamed, the h1 is skipped, the list is read as unstructured text, or the button has no name. If you already answered the camera prompt on this phone, the note/description is absent **by design** — record `N/A` for that part (or reset the site's camera permission to retest). | |
| A2 | Double-tap `Abrir el menú` (top-right of the band), then close it. | **Double-tap** the menu button. Inside the sheet: **swipe right** through each row. Close with **double-tap** on `Cerrar el menú` (or the Escape gesture / back button). | Button `Abrir el menú`, dialog trigger (`aria-haspopup="dialog"`). After opening: dialog named `Menú`; focus inside on button `Cerrar el menú`. Rows are links named `Inicio Ver las tiendas y empezar una compra`, `Impacto Calcula el ahorro de tu tienda`, `Para comercios Da de alta tu tienda y cobra con CoDi`, `Personal de apoyo Entra para verificar comprobantes`. Nothing behind the sheet is reachable. Close returns focus to `Abrir el menú`. The state `current page` is only announced on the rows that match a menu destination: none during the shopper journey (the store, scanner, cart and receipt screens are not menu destinations). To hear it, repeat the step later from `/` or from `/staff` (E1) and hear e.g. `Inicio …, current page`. | **PASS** if: dialog name is spoken, focus is trapped in the sheet, each destination is a link with a name and a hint, and closing restores focus to the button. On `/` or `/staff`, the matching row must announce `current page`. **FAIL** if focus stays behind the sheet, a row is unnamed, or focus is lost after closing. | |
| A3 | **(HTTPS origin only — see Before you start.)** Airplane mode **on**. Reload `/s/demo`. Wait, then turn airplane mode **off**. | Reload. **Swipe right** once from the focused heading; wait 5 s for the offline error. Then turn airplane mode off and wait. | The shell announces a **status** toast `Sin conexión. Puedes seguir escaneando; para pagar necesitas internet.` The screen is a full-screen error announced as an **alert**: heading level 1 `Necesitas conexión para entrar`, body `Conéctate al wifi de la tienda o busca mejor señal. Entramos en cuanto vuelva la conexión.`, button `Intentar de nuevo`, plus the support reference line. When the connection returns: a status toast `Conexión recuperada` and the store opens by itself. | **PASS** if: the offline state is announced automatically (not only when explored), it is a readable page (not blank), and reconnecting retries without a tap. **FAIL** if the error is silent, duplicated endlessly, or the screen stays blank until reload. | |

### Part B — Scanning (3 min)

| # | Step | Gesture | Expected announcement (role · name · state) | Pass / fail criterion | Result |
|---|------|---------|---------------------------------------------|-----------------------|--------|
| B1 | Tap `Empezar a escanear` (allow the camera if prompted). Land on `/escanear`. | **Double-tap** the button. On arrival **swipe right** through the screen. Optionally deny the camera once to check the error state. | Heading level 1 `Escanea tus productos` (focused on arrival), then paragraph `Apunta al código de barras`. Camera warming up: **nothing announced** (known, see SR-1; expected) — the video is hidden from assistive tech. Button `Linterna` appears when live (toggle, state `not pressed`). Button `Escribir código`. Button `¿Llevas fruta o verdura?`. Dock labelled `Ver carrito` with a status text `Carrito vacío` and the running total. If the camera is denied: an **alert** `No tenemos acceso a la cámara` / `Actívala en los ajustes del navegador o escribe el código de cada producto.` with button `Escribir código`. | **PASS** if: the scanner heading is announced on arrival, the camera never steals focus, the manual-entry control is reachable by swiping, and a denied camera is announced as an alert without a modal trap. **FAIL** if the scanner heading is silent, the camera starts a loop of announcements, or focus cannot reach `Escribir código`. | |
| B2 | Double-tap `Escribir código`. Type `7501055901425` and double-tap `Agregar producto`. | **Double-tap** `Escribir código`; type; **double-tap** `Agregar producto`. Then **swipe right** once to hear the confirmation and **swipe left** to find the trigger again. | Dialog named `Escribe el código`; focus lands in the field `Número del código de barras` (text field) with description `Son los números debajo de las barras: de 8 a 13 dígitos.` Button `Agregar producto`. After adding, a **status** announcement: `<nombre del producto escaneado>, <precio>. Agregado a tu carrito.` (the demo catalogue's name and price, e.g. `Leche deslactosada alpura 1 L, $28.50. Agregado a tu carrito.`), the sheet closes, focus returns to the `Escribir código` button, and the dock status changes to `1 producto`. | **PASS** if: the dialog name and field name/description are announced, the add is announced once with name **and** price, the sheet closes, focus returns to the trigger, and the cart count is announced/updated. **FAIL** if the dialog is unnamed, the add is silent or announced three times, focus goes to the page body, or the price is read as raw digits. | |
| B3 | Open `Escribir código` again and enter an invalid code, e.g. `123`. Submit. | **Double-tap** `Escribir código`; type `123`; **double-tap** `Agregar producto`; then **swipe right** from the field. | The field is in the state **invalid** and an inline error is announced politely: `Escribe de 8 a 13 dígitos, sin espacios.` Focus returns to the field `Número del código de barras` (the error is linked to it with `aria-describedby`). The dialog stays open. | **PASS** if the error text is announced without exploring and focus is on the field (or the error); the dialog stays open. **FAIL** if the error is only visual (colour/border), silent, or focus is lost. | |
| B4 | Add a second real product (e.g. `7501295600157`), close the sheet, then double-tap `Ver carrito`. | Repeat B2 with the second barcode. **Double-tap** the dock link `Ver carrito`. On the cart, **swipe right** through one line and the dock. | Heading level 1 `Tu carrito` focused on arrival. Each line: product name, unit price `$X c/u`, a group named `Cantidad de <producto>` containing output `<n>`, button `Quitar uno` (state: disabled at 1) and button `Agregar uno`, plus button `Quitar <producto>`. The at-price total is announced once as money, e.g. `$59.50`, not digit by digit. The dock is labelled `Tu carrito` and the primary button is `Pagar $59.50`. | **PASS** if: each quantity control's name includes the product through its group, the total is announced as an amount once, and the pay button's name includes the amount. **FAIL** if any control is unnamed, the group name does not identify the product, or the total is read as separate digits. | |

### Part C — Cart edit, checkout and paying (5 min)

| # | Step | Gesture | Expected announcement (role · name · state) | Pass / fail criterion | Result |
|---|------|---------|---------------------------------------------|-----------------------|--------|
| C1 | On the cart, tap `Agregar uno` once, then remove a line with `Quitar <producto>`, then use `Deshacer`. | **Double-tap** `Agregar uno`. **Swipe right** to the remove button for the line and **double-tap** it. Then **swipe** to `Deshacer` in the undo card and **double-tap** it. | Quantity change: a **status** announcement `<producto>: <n>. Total de tu carrito: $<total>.` Removal: status `Quitamos <producto>`, focus moves into the list (`Tu carrito`, list). Undo: status `Regresamos <producto> a tu carrito`, focus returns to the line's `Quitar <producto>` button. | **PASS** if each of the three changes is announced exactly once (no triple repetition), the total is money, and focus stays inside the cart. **FAIL** if a change is silent, announced repeatedly, or focus jumps to the page start/body. | |
| C2 | Double-tap `Pagar $…`. On checkout, focus the phone field, send an invalid number `123`. | **Double-tap** the pay button; **swipe** to the field; type `123`; **double-tap** `Pagar $… con CoDi`; **swipe right** from the field. | On arrival (known limitation, #255): the review form appears without a new heading announcement. Ticket region named `Total a pagar` with the amount, field `Tu número celular` described by `El que tienes registrado en CoDi en la app de tu banco. 10 dígitos.`, button `Pagar $<total> con CoDi`, link `Volver al carrito`. After an invalid number: field state **invalid** and inline error `Escribe los 10 dígitos de tu celular, sin espacios.` announced politely; focus on the field. | **PASS** if: the phone field has a name, a hint and an announced invalid state linked to the field; the button name includes the amount. **FAIL** if the field/error is unnamed or silent, or the screen is unreachable after the pay tap (record the known #255 focus loss as a separate note, not as this step's failure). | |
| C2b | With the review form on screen, turn **airplane mode on**. Then try to pay. | Turn airplane mode on; **swipe** to the pay button; try **double-tap**. Then turn airplane mode off. | A **status** toast `Sin conexión. Puedes seguir escaneando; para pagar necesitas internet.` The pay button is in the state **disabled/atenuado** (`aria-disabled`) and its description is `Para pagar necesitas conexión. Tu carrito está guardado.` The note is visible next to it. Nothing happens on double-tap. On reconnect the button becomes enabled again. | **PASS** if the disabled state **and** the reason are announced, and the control is not silently inert. **FAIL** if the button looks/taps enabled with no effect, or the offline reason is only visual. | |
| C3 | Turn airplane mode off (back online). Enter a valid 10-digit phone, e.g. `5512345678`, and double-tap `Pagar $… con CoDi`. On the waiting screen, use the demo bank to approve. | **Double-tap** pay; on the waiting screen **swipe** through the ticket and steps; **double-tap** `Aprobar pago`. Wait for the receipt. | Waiting: heading level 1 `Acepta el cobro en tu banco` focused; badge `Esperando tu pago`; ticket `Total a pagar` + amount + store name; ordered list of 3 steps (`Abre la app de tu banco…`, `Busca el cobro CoDi…`, `Acéptalo…`); timer text `El cobro vence en M:SS` (state **timer**, not live — must NOT interrupt every second); section `Banco simulado` with buttons `Aprobar pago`, `Rechazar`, `Dejar vencer`; button `¿No te llegó el cobro?`; link `Abrir app del banco`. After approving: heading level 1 `¡Listo, pagado!` announced, then the receipt opens by itself with heading level 1 `¡Listo, al tiro!`. | **PASS** if: the waiting heading is announced, the countdown never interrupts the reading (read it once with a swipe), the paid state is announced, and the receipt is announced without a blank gap. **FAIL** if the timer talks every second, the paid/receipt transition is silent, or focus is lost on any transition. | |
| C4 | On the waiting screen, double-tap `¿No te llegó el cobro?`. Read the sheet and close it. | **Double-tap** the help button; **swipe right** through the sheet; **double-tap** `Cerrar la ayuda`. | Dialog named `¿No te llegó el cobro?`; focus on button `Cerrar la ayuda`; a list of 3 tips is reachable and read in order; nothing behind the sheet is reachable; closing returns focus to `¿No te llegó el cobro?`. | **PASS** if the sheet name is announced, content is read in order, focus is trapped and restored. **FAIL** if focus escapes behind the sheet or is lost after closing. | |
| C5 | With the demo bank, repeat the payment and choose `Rechazar` (or `Dejar vencer`) to reach a non-paid result. | **Double-tap** `Rechazar` (or `Dejar vencer`); **swipe right** once the screen changes. | Full-screen result heading level 1 `El pago no se completó` (rejected) or `El cobro venció` (expired), body explaining nothing was charged, button `Intentar de nuevo`, link `Volver al carrito`. The state is announced as an **alert** and the heading receives focus. | **PASS** if the result is announced automatically and its actions are reachable. **FAIL** if the failure is silent or the screen looks paid. | |

### Part D — Receipt and exit (3 min)

| # | Step | Gesture | Expected announcement (role · name · state) | Pass / fail criterion | Result |
|---|------|---------|---------------------------------------------|-----------------------|--------|
| D1 | Arrive at `/comprobante` (from C3 or open it directly). Wait through two QR rotations (30 s). | **Swipe right** through the receipt; wait 15–30 s while focused on the QR to hear whether it re-announces by itself. | Heading level 1 `¡Listo, al tiro!` focused on arrival, paragraph `Muéstralo al personal de apoyo en la salida. Lo escanean y listo.` Region named `Tu comprobante de compra` containing: image `Código QR de tu comprobante de compra por $<total>`, badge `En vivo`, the total as money once, store name; section with a definition list `Pagado <hora>`, `Referencia <ref>`, `Válido hasta <hora>`; disclosure `Ver lo que compraste (N)` that expands to the line items. The QR rotation is **silent** (no live region). | **PASS** if: the heading and the QR image name (with amount) are announced, the total is money, the list expands, and rotation does **not** cause repeated announcements or focus loss. **FAIL** if the QR is unlabelled, the rotation spams, or focus is thrown away when the QR is replaced. | |
| D2 | On the second screen signed in with the reviewer account at `/staff`, open `Verificar comprobante` and scan the shopper's QR. Scan the same QR a second time. | **Double-tap** `Verificar comprobante`; point the camera at the shopper's QR; on a result **swipe right** through the panel; **double-tap** `Escanear otro comprobante` and scan the same QR again. | Verify screen: heading level 1 `Escanea el comprobante`, text `Apunta la cámara al QR del comprobante del cliente.` and status text `Buscando el QR` / `Revisando el comprobante`. First scan (valid): **alert** panel with heading level 2 `Puede pasar` (or `Revisión rápida` when the audit policy asks for a count) announced on arrival, total as money, button `Escanear otro comprobante` (or `Todo coincide` / `No coincide`). Second scan of the same QR: heading level 2 `Este comprobante ya se escaneó` announced, with the way to scan again. | **PASS** if: the camera scanning state, the verdict heading (including the "already scanned" second verdict) and the way out are announced without exploring; the amount is money. **FAIL** if the verdict is silent, the second verdict is not announced, or the panel is unreadable/unreachable. | |
| D3 | Back on the shopper phone **(HTTPS origin only)**, turn **airplane mode on** and reload `/comprobante`. Wait, then turn it off. | Reload with airplane mode on; **swipe right** once; wait; turn airplane mode off and wait 5 s. | Full-screen **alert**: heading level 1 `No pudimos abrir tu comprobante`, body `Estás sin conexión. Tu compra sigue pagada. En cuanto vuelva la señal, mostramos tu comprobante.`, button `Intentar de nuevo`, support reference. On reconnect the receipt loads by itself (retry on `online`). | **PASS** if the offline state is announced automatically, says the purchase is still paid, and recovers alone. **FAIL** if it is a blank page, silent, or claims something false about the payment. | |

### Part E — Staff and merchant screens (3 min)

| # | Step | Gesture | Expected announcement (role · name · state) | Pass / fail criterion | Result |
|---|------|---------|---------------------------------------------|-----------------------|--------|
| E1 | Sign out of staff. Open `/staff`: the guard sends you to the one login. Sign in with `revisor@al-tiro.mx` / `al-tiro-demo`. | If needed, sign out from the staff home. **Swipe** to the email field, type; **swipe** to the password field, type; **double-tap** `Entrar`. | Login: heading level 1 `Entra a Al Tiro`, fields `Correo electrónico` and `Contraseña` with their labels. A wrong password answers the generic **status** `Correo o contraseña no coinciden` with both fields **invalid** and focus on the error text. Correct sign-in: heading level 1 `Personal de apoyo · Súper Al Tiro Demo` focused and announced, link `Verificar comprobante` with hint, sections `Tus revisiones` and `Diferencias recientes`. | **PASS** if: the two fields are announced, the wrong-password error is announced with focus on the message, and the staff home heading is announced after sign-in. **FAIL** if the error is silent or focus is lost. Also record the known stale `document.title` (#255) as a separate note: if the screen reader re-announces the login title after sign-in, that is #255, not a new bug. | |
| E2 | Open `/panel?tienda=store-demo` signed in as the demo merchant (`demo@al-tiro.mx` / `al-tiro-demo`). Switch the period. | Sign in at `/alta/acceso` if needed, then open the URL. **Swipe right** through the panel; **double-tap** the `7 días` period button; **swipe** through the updated numbers. | Heading level 1 `Cómo va tu tienda`, lede about sales/hours/checks. Region `Datos de demostración` (heading level 2) announced politely when the data arrives; group `Periodo` with toggle buttons `Hoy`, `7 días` (state `pressed` by default), `30 días`. Numbers: heading level 2 `Ventas`, amount as money, `Compras`, `Compra promedio`; heading level 2 `Tus horas más fuertes` with the caption and disclosure `Ver los datos por hora` (a real table with column headers); heading level 2 `Revisiones en la salida` with the counts and rate. After switching period: the focused period button keeps focus with `pressed` updated, and a **status** announcement `Métricas actualizadas` (plus the demo-data sentence on a store switch). | **PASS** if: the demo banner is announced as a named region, the period store control announces its selection, the numbers are read in a sensible order, and an update is announced once. **FAIL** if the banner is unlabelled/silent, the period change is not announced at all, or the screen is an unstructured blob. | |

## Pass/fail criteria (overall)

The physical pass **fails** for a device/step if any of the following is observed:

- A control has no accessible name, or a state/error is shown only visually.
- Focus is lost to the page body/top after an in-app navigation, after a dialog, or after a payment
  state change; or a modal lets you reach content behind it.
- A repeated update (timer, live QR, cart total) interrupts the screen reader continuously, or an
  important change is silent.
- Content is clipped, overlaps or needs horizontal scrolling at 200 % text size or with the system
  font scaled up.
- Any Spanish copy is announced as raw English, symbols or unformatted data (e.g. money read digit
  by digit).
- An error or offline state is not announced automatically.

The pass is **not** complete until both devices have a row for every step in
[`screen-reader-pass.md`](screen-reader-pass.md) §4 and every failure is either fixed (with a test)
or filed as its own issue.

## Result log (summary)

Store the per-step results in the tables above and the per-device summary in
[`screen-reader-pass.md`](screen-reader-pass.md) §4. Keep this table as the one-line index:

| Date | Device / OS | Screen reader / browser | Tester | Steps run | Failures (count) | Link to filled script / logs |
| ---- | ----------- | ----------------------- | ------ | --------- | ---------------- | ---------------------------- |
| _pending: needs hardware_ | | | | | | |
| _pending: needs hardware_ | | | | | | |
