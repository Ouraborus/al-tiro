# Screen-reader pass — VoiceOver + TalkBack (issue #260)

**Status: NOT EXECUTED. Requires physical hardware.** This environment has no iPhone and no
Android phone. No step of [`screen-reader-script.md`](screen-reader-script.md) has been run on a
real device, no PASS/FAIL result exists, and issue #260's acceptance criteria are **not met**.
This file records (a) what was done instead, (b) the automated evidence that supports the pass,
(c) the source-level findings that the tester will hit, and (d) exactly what a person with the two
phones has to do to close #260.

**Note (2026-12-08):** the staff sign-in measured here used the counter PIN, retired by ADR-0022;
the reviewer account at `/entrar` replaces it. The rest of the pass results are unaffected.

Written against `origin/main` @ `58edf23` (the branch's base). All `file:line` references are to
that commit. The repository's other audit report,
[`accessibility-performance-audit.md`](accessibility-performance-audit.md), is **not** edited by
this issue (#268 owns it); this file is the screen-reader-specific addendum.

## 1. Scope

The whole PWA has 19 screens. This pass covers the critical shopper journey and the states where
screen-reader failures hurt most, which is what the script exercises:

- door and app menu, offline entry (`/s/:storeCode`, menu sheet);
- scanning: camera, manual code entry, invalid-code error, cart;
- cart edits and undo, checkout review, invalid phone, offline pay block, CoDi waiting, paid,
  rejected/expired result, help sheet;
- digital receipt (live QR), offline receipt, staff verification (valid and already-verified);
- staff sign-in and the merchant metrics panel.

Out of scope for the physical pass (still covered by the automated lab in #26): the impact
calculator, merchant onboarding/payments, privacy, 404, and the staff home's difference sheet.

## 2. Method

### 2.1 Source-level static review (done in this issue)

Every screen in the script was read in the source and checked for the five things a screen reader
depends on: semantic roles, accessible names, live regions/announcement policy, focus order after
async render/navigation/dialog, and `aria-current`/pressed/expanded state. Findings are in §5 with
`file:line`; the assertions in the script are grounded in the source anchors in §5.1. This is a
reading of the code, not a run of the app.

### 2.2 Focused headless re-check on the current build (not a screen-reader pass)

On 2026-12-07 the branch was built (`npm run build`) and served with `ADAPTERS=fake` +
`PWA_DIST_PATH=apps/pwa/dist` + `SEED_DEMO_SALES=true`. A temporary Playwright script
(Chromium 1255, 360×780 mobile viewport, fake camera) walked the whole journey and recorded the
DOM/ARIA state each step: which element had focus, heading text, `document.title`, dialog names,
live-region presence, `aria-invalid`/`aria-disabled`, timer role, QR role/label, and the ARIA
snapshots of the menu, scanner, cart, checkout, receipt, staff and merchant screens.

This **verifies the DOM contract only**. Headless Chromium has no speech output; it cannot prove
that VoiceOver/TalkBack will say any of it, cannot judge pronunciation, verbosity, double-announcing
or gesture behaviour, and cannot run Safari's iOS engine. The probe was not committed (this
issue's file scope is `docs/evidence/` prose only); the commands are in §8. Results in §3.3.

### 2.3 What is still missing (hardware-only)

Speech output and verbosity; VoiceOver's rotor and TalkBack's reading controls; real touch gestures;
iOS Safari and its WebKit engine; camera permission prompts and denial on a real device; real
screen-reader focus rings/rotor; the platform's handling of live regions and `role="timer"`; the
actual sound of the es-MX copy (money, abbreviations, English leftovers); offline reload with the
real service worker; and the merchant/staff OAuth/password flows on mobile keyboards.

## 3. Automated evidence available (supports, does not replace)

### 3.1 Existing artefacts from the #26 lab (2026-12-04, headless Chromium)

| Artefact | What it contains | Covered screens | Screen-reader relevance |
|---|---|---|---|
| [`axe/summary.json`](axe/summary.json) + [`axe/`](axe/) | axe-core 4 (4.14.1 in the audit's reproduce command), tags `wcag2a wcag2aa wcag21a wcag21aa wcag22a wcag22aa best-practice` | 19 screens, signed-in states included | **0 violations** on all 19; 35–39 rules passed per screen; the 1 incomplete per screen is colour contrast behind gradients (not a failure, see audit §5.1) |
| [`a11y/`](a11y/) | per-screen ARIA snapshot, one `<h1>`, landmark/heading checks, `html lang`, live regions, accessible names, `focusAfterLoad`, touch targets, 320 px reflow, 200 % text | 19 screens | Shows the same DOM contract this script asserts; `focusAfterLoad` is `body` on checkout and the merchant screens (F1/F2, §5) and the title mismatch on staff home (F3) |
| [`checks/keyboard-installability.json`](checks/keyboard-installability.json) | keyboard-only run: visible focus, menu `<dialog>` focus trap, Escape + focus return, help sheet, tab order, no skip link | app shell, menu, checkout sheet | Modal focus trap/return and visible focus are the same mechanisms VoiceOver/TalkBack rely on |
| [`lighthouse/`](lighthouse/), [`lighthouse-quiet/`](lighthouse-quiet/) | Lighthouse 12.8.2 mobile, 3 runs per screen | 17 reachable states | Accessibility 100; not a screen-reader test |
| [`cwv/`](cwv/) | Core Web Vitals lab run | critical journey | INP/CLS only; irrelevant to speech but relevant to focus timing |

The full summary is the audit report's §5. The staff-signed-in screens are covered by axe and the
accessibility tree, not Lighthouse (sessionStorage does not survive a new process).

### 3.2 What the #26 lab already proves for the script screens

- **0 axe violations (WCAG 2.2 AA)** on store entry, scanner, cart, checkout, receipt, staff auth,
  staff verify, staff home, merchant metrics, merchant auth — so names, labels, roles and
  `aria-labelledby`/`aria-describedby` references are structurally valid on every screen.
- **One `<h1>` per screen, no heading-level skips, `<main>` landmark, `lang="es-MX"`** everywhere.
- **Live regions exist** on every screen (toast region + per-screen announcer; checkout's inline
  phone error; scanner's manual-error region) — but their *timing* and *verbosity* can only be
  judged in speech (§5, SR-3).
- **Modal focus trap and focus return** work for the app menu and the checkout help sheet
  (keyboard evidence); the scanner manual-entry and staff receipt sheets use the same native
  `<dialog>` primitive.
- **Focus after render** is the screen `<h1>` on 16 of 19 screens; the three exceptions are the
  known F1/F2 findings (checkout, merchant metrics, merchant payments) tracked in #255.
- Touch targets, 320 px reflow and 200 % text passed on every screen (the 200 % *layout* fix is
  #268; the lab measured no horizontal overflow at 200 % root size already).

### 3.3 Focused headless re-check on this branch (2026-12-07)

Observed with Playwright/Chromium — **DOM state, not speech**. Reproduce in §8.

| Script step | What the DOM/AX check confirmed on this build |
|---|---|
| A1 store entry | `document.title` = `Entrada · Al Tiro`; `h1` `Compra sin hacer fila` receives focus; store chip `Súper Al Tiro Demo`; ordered list of 3 steps; camera note/description present only while the camera permission is still `prompt` (as designed, `store-entry.service.ts:37`) |
| A2 menu | dialog AX name `Menú`; initial focus on `Cerrar el menú`; links expose full names with hints (`Inicio Ver las tiendas y empezar una compra`, …); `aria-current="page"` present on the matching destination from `/`; Escape returns focus to `Abrir el menú` |
| B1 scanner | `document.title` = `Escanear · Al Tiro`; `h1` `Escanea tus productos` focused; camera `<video>` `aria-hidden="true"`; manual button named `Escribir código`; **no announcement exists for the camera "starting" state** (SR-1) |
| B2 manual add | dialog AX name `Escribe el código`; focus in `#scanner-manual-code`; described by help + error ids; after add the status region read `<producto>, $28.50. Agregado a tu carrito.`; sheet closed; focus returned to `Escribir código`; dock `1 producto` |
| B3 invalid code | error text `Escribe de 8 a 13 dígitos, sin espacios.` in a `aria-live="polite"` region; field `aria-invalid="true"`; focus back on the field |
| B4 cart | `h1` `Tu carrito` focused; stepper group named `Cantidad de Leche deslactosada alpura 1 L`; buttons `Quitar uno`/`Agregar uno`; total exposed as `$28.50`; pay button `Pagar $28.50`; list named `Tu carrito` |
| C2 checkout | review `h1` `Paga con CoDi`; **focus is `body` after the loading→review render (F1 confirmed)**; phone field label/hint/error wired; invalid number ⇒ error in polite live region, `aria-invalid`, focus on the field |
| C3 waiting/paid/receipt | waiting `h1` `Acepta el cobro en tu banco` focused; `timer` role with no live region (silent countdown); 3-step ordered list; demo buttons `Aprobar pago`/`Rechazar`/`Dejar vencer`; paid `h1` `¡Listo, pagado!` focused; receipt `h1` `¡Listo, al tiro!` focused; QR `role="img"` named `Código QR de tu comprobante de compra por $28.50`; receipt card exposed as region `Tu comprobante de compra`; **0 live regions on the receipt** (rotation is silent, as intended) |
| D1 receipt | same as C3 above: facts as `term`/`definition` (`Pagado`, `Referencia`, `Válido hasta`), disclosure `Ver lo que compraste (1)` |
| E1 staff | sign-in through the one login with the reviewer account; `h1` `Personal de apoyo · Súper Al Tiro Demo` focused after sign-in; **`document.title` stays on the login title (F3 confirmed)**; `/staff/verificar` `h1` `Escanea el comprobante` + status `Buscando el QR` |
| E2 merchant panel | `h1` `Cómo va tu tienda`; **focus is `body` after load (F2 confirmed)**; banner region `Datos de demostración`; period group `Periodo` with `aria-pressed` (`7 días` pressed by default); status region text `Datos de demostración. Estas ventas…` |

Also confirmed: the app menu and the scanner/cart/checkout/receipt screens never expose an English
leftover in the AX names inspected; the money value is exposed to assistive tech as the formatted
string (`$28.50`) through a visually hidden span (`ui/elements/price.ts:47-51`).

## 4. Execution table per device

Fill this in on the phones while running
[`screen-reader-script.md`](screen-reader-script.md). Keep the script's per-step `Result` columns
for the detail (what was heard); this table is the summary that closes #260.

**Session header (fill on the phone):**

| | iPhone / VoiceOver | Android / TalkBack |
|---|---|---|
| Device model | _PENDIENTE — requiere hardware_ | _PENDIENTE — requiere hardware_ |
| OS version | _PENDIENTE — requiere hardware_ | _PENDIENTE — requiere hardware_ |
| Browser + version | _PENDIENTE — requiere hardware_ (Safari) | _PENDIENTE — requiere hardware_ (Chrome) |
| Screen-reader version | _PENDIENTE — requiere hardware_ | _PENDIENTE — requiere hardware_ |
| Build URL / git SHA | _PENDIENTE — requiere hardware_ | _PENDIENTE — requiere hardware_ |
| Date / tester | _PENDIENTE — requiere hardware_ | _PENDIENTE — requiere hardware_ |

**Per-step result:**

| Step | What it covers | iPhone / VoiceOver (Safari) | Android / TalkBack (Chrome) | Known source note (see §5) |
|---|---|---|---|---|
| A1 | Store entry, heading, steps list | PENDIENTE — requiere hardware | PENDIENTE — requiere hardware | camera note only on first run |
| A2 | App menu: dialog, focus trap, current page | PENDIENTE — requiere hardware | PENDIENTE — requiere hardware | `aria-current` only on destination screens |
| A3 | Offline entry announced + auto-retry | PENDIENTE — requiere hardware | PENDIENTE — requiere hardware | |
| B1 | Scanner arrival + camera state | PENDIENTE — requiere hardware | PENDIENTE — requiere hardware | SR-1: "starting" is silent by design |
| B2 | Manual entry dialog + add announced | PENDIENTE — requiere hardware | PENDIENTE — requiere hardware | |
| B3 | Invalid code: live error + focus | PENDIENTE — requiere hardware | PENDIENTE — requiere hardware | |
| B4 | Cart heading, steppers, money | PENDIENTE — requiere hardware | PENDIENTE — requiere hardware | SR-6 (money pronunciation) |
| C1 | Quantity/remove/undo announcements | PENDIENTE — requiere hardware | PENDIENTE — requiere hardware | |
| C2 | Checkout review + invalid phone | PENDIENTE — requiere hardware | PENDIENTE — requiere hardware | F1 focus loss known (#255) |
| C2b | Offline pay block: disabled + reason | PENDIENTE — requiere hardware | PENDIENTE — requiere hardware | |
| C3 | Waiting, countdown silence, paid, receipt | PENDIENTE — requiere hardware | PENDIENTE — requiere hardware | SR-8 (timer silent by design) |
| C4 | Help sheet focus trap + return | PENDIENTE — requiere hardware | PENDIENTE — requiere hardware | |
| C5 | Rejected/expired result announced | PENDIENTE — requiere hardware | PENDIENTE — requiere hardware | |
| D1 | Receipt heading, QR label, rotation silence | PENDIENTE — requiere hardware | PENDIENTE — requiere hardware | SR-7 (QR focus on rotation) |
| D2 | Staff verify: valid + already-verified | PENDIENTE — requiere hardware | PENDIENTE — requiere hardware | SR-2 (mismatch path) |
| D3 | Offline receipt announced + recovery | PENDIENTE — requiere hardware | PENDIENTE — requiere hardware | |
| E1 | Staff sign-in error + home heading | PENDIENTE — requiere hardware | PENDIENTE — requiere hardware | F3 title stays stale (#255) |
| E2 | Merchant panel: banner, periods, order | PENDIENTE — requiere hardware | PENDIENTE — requiere hardware | F2 focus loss known (#255); SR-3 banner timing |

`PENDIENTE — requiere hardware` means exactly that: not executed, not passed, not failed.

## 5. Source-level findings (prioritized)

Severity is about screen-reader impact, not visual impact. **Nothing here was fixed in this branch**
(this issue's scope is `docs/evidence/` only; the feature folders are being edited by other agents).
The "Where" column is the place to open or extend an issue.

### 5.1 Source anchors for the script's expectations

| Step | Source anchors |
|---|---|
| A1 | `apps/pwa/src/features/store-entry/store-entry-view.ts:82-86,142-179,263-279`; `apps/pwa/src/ui/patterns.ts:43-85`; `apps/pwa/src/app/router.ts:202,262-267` |
| A2 | `apps/pwa/src/app/app-menu.ts:60-214,220-229` |
| A3 | `apps/pwa/src/features/store-entry/store-entry-view.ts:100-104,225-261`; `apps/pwa/src/ui/elements/error-state.ts:53-68,152-158`; `apps/pwa/src/app/shell.ts:48-55` |
| B1 | `apps/pwa/src/features/scanner/scanner-view.ts:102-156,494-584` |
| B2/B3 | `apps/pwa/src/features/scanner/scanner-view.ts:399-473` |
| B4 | `apps/pwa/src/features/cart/cart-view.ts:366-407,549-571`; `apps/pwa/src/ui/elements/quantity-stepper.ts:70-78`; `apps/pwa/src/ui/elements/price.ts:28-51` |
| C1 | `apps/pwa/src/features/cart/cart-view.ts:144-221` |
| C2 | `apps/pwa/src/features/checkout/checkout-view.ts:215-319`; `apps/pwa/src/ui/field.ts:66-90` |
| C2b | `apps/pwa/src/features/checkout/checkout-view.ts:636-655`; `apps/pwa/src/app/shell.ts:48-55` |
| C3 | `apps/pwa/src/features/checkout/checkout-view.ts:77-99,457-538,560-571`; `apps/pwa/src/features/exit-pass/exit-pass-view.ts:76-88` |
| C4 | `apps/pwa/src/features/checkout/checkout-view.ts:540-554`; `apps/pwa/src/ui/elements/bottom-sheet.ts:28-35` |
| C5 | `apps/pwa/src/features/checkout/checkout-view.ts:573-601` |
| D1 | `apps/pwa/src/features/exit-pass/exit-pass-view.ts:91-112,172-269`; `apps/pwa/src/ui/elements/price.ts:28-51` |
| D2 | `apps/pwa/src/features/staff/verify-pass/verify-pass-view.ts:53-63,133-166,280-356` |
| D3 | `apps/pwa/src/features/exit-pass/exit-pass-view.ts:298-351`; `apps/pwa/src/ui/elements/error-state.ts:242-259` |
| E1 | `apps/pwa/src/features/staff/shell/staff-shell-view.ts:87-201`; `apps/pwa/src/app/router.ts:58-59,202` |
| E2 | `apps/pwa/src/features/merchant-metrics/merchant-metrics-view.ts:157-183,221-238,240-275,330-345,390-422` |

### 5.2 Known, already filed (the tester will hit these; do not re-file)

| ID | Step | Finding | Where |
|---|---|---|---|
| F1 | C2 | Focus stays on `document.body` after the checkout loading state is replaced by the review form: the router focused the loading `h1`, `render()` replaced it, and `setState` deliberately skips refocusing on `loading → review`. Screen readers announce nothing after the spinner. | `apps/pwa/src/features/checkout/checkout-view.ts:93-95`; confirmation in §3.3 |
| F2 | E2 | Same focus loss on the merchant metrics screen: `focusTitle()` is only called on the error path, so the successful async load replaces the focused `h1` with `body`. | `apps/pwa/src/features/merchant-metrics/merchant-metrics-view.ts:130,151-178,529-531` |
| F3 | E1 | `document.title` stays `Entrar como personal · Al Tiro` after the staff signs in; the `<h1>` changes but no navigation happens, and only the router sets the title. | `apps/pwa/src/features/staff/shell/staff-shell-view.ts:183-188`; `apps/pwa/src/app/router.ts:202` |

Owner: **#255** ("restore focus and document title after in-place re-renders") covers F1, F2 and F3.
The script marks these as known before the run so the tester records them without opening duplicates.

### 5.3 New findings from this review (no code changed; lead to decide)

| ID | Severity | Step | Finding | Where | Suggested next step |
|---|---|---|---|---|---|
| SR-1 | Low | B1 | The camera "starting"/"live" states are visual only. `setCameraState` builds a `role="alert"` panel only for `denied`/`unsupported`/`unavailable`; the copy `Encendiendo la cámara` (`shopper.ts:80`) is never rendered or announced. The screen is not broken (the scanner `h1` is announced on arrival), but a shopper does not hear that the camera is warming up. | `apps/pwa/src/features/scanner/scanner-view.ts:104,126-156`; `apps/pwa/src/i18n/es-MX/shopper.ts:80` | New issue (`accessibility`, `area:pwa`, low): announce the startup state once in the scanner's `role="status"` announcer, or delete the unused copy. Confirm on device first whether it is worth the extra announcement. |
| SR-2 | Medium | D2 | The staff "No coincide" path replaces the whole screen's children by hand instead of going through `setState`: the clicked button is removed, focus falls to `body`, and the new "Revisión rápida / Pide apoyo al encargado" message is not announced (no live region, no heading focus). The normal verdict path focuses the panel heading; this branch of it does not. | `apps/pwa/src/features/staff/verify-pass/verify-pass-view.ts:336-344` (compare `:53-63`) | Best fit **#255** (focus after in-place re-render) or a new issue; fix by routing the mismatch through the same `setState` focus path. |
| SR-3 | Medium | E2, E1 | The merchant metrics and staff-recent-differences screens create a `role="status"` region and fill it in the same render/task (`replaceChildren` then `announce()`). A live region that is inserted already populated is announced inconsistently across VoiceOver/TalkBack; it may be silent. The banner/status announcements depend on it. | `apps/pwa/src/features/merchant-metrics/merchant-metrics-view.ts:166-169,181-183`; `apps/pwa/src/features/staff/shell/staff-shell-view.ts:251-276` | Verify in E2/E1 first; if silent, keep one persistent status region outside the re-rendered subtree and change its text. Then new issue. |
| SR-4 | Low | A2 | The menu trigger has `aria-haspopup="dialog"` but no `aria-expanded`/`aria-controls`, so an assistive-tech user cannot tell whether the sheet is open from the button. No native dialog semantics are violated. | `apps/pwa/src/app/app-menu.ts:220-229` | Verify in A2 (does VoiceOver/TalkBack say "expanded/collapsed"?). If it matters, new low-priority issue or fold into #256 (menu work). |
| SR-5 | Info | C2 | The pay button becomes `aria-disabled` with the offline reason as its description, but the offline *note* itself is a plain paragraph, so the transition to "you cannot pay now" is only announced via the shell connectivity toast. | `apps/pwa/src/features/checkout/checkout-view.ts:636-655` | No action if A3's connectivity toast is heard; note it if the button's state is not announced. |
| SR-6 | Info | B4, D1 | Money is exposed to assistive tech through a visually hidden formatted string (`$28.50`), so it should be spoken as an amount. VoiceOver/TalkBack may still read it as digits depending on language/voice; on-device check required, not a source bug. | `apps/pwa/src/ui/elements/price.ts:47-51` | Record in B4/D1; if it reads badly, it is a copy/format decision, not a markup bug. |
| SR-7 | Info | D1 | The live QR is replaced every ~15 s (`aria-label` included). It has no live region, so it should be silent — but if the QR element has screen-reader focus at that moment, the replacement may drop focus or re-announce on iOS. | `apps/pwa/src/features/exit-pass/exit-pass-view.ts:91-112` | Confirm in D1 (focus the QR and wait two rotations); if it misbehaves, new low issue. |
| SR-8 | Info | C3 | The countdown is `role="timer"` with no `aria-live`, i.e. intentionally silent every second. This matches the script's expectation; it is listed so a tester does not mistake silence for a bug. | `apps/pwa/src/features/checkout/checkout-view.ts:476-487` | None; confirm no per-second interruption. |
| SR-9 | Info | B1, C4 | Bottom sheets are native `<dialog>`s labelled by their `h2`; the scanner manual-entry sheet moves focus straight to the input, so the sheet title is announced as the dialog name rather than as a heading. That is acceptable but should be confirmed in speech. | `apps/pwa/src/features/scanner/scanner-view.ts:399-409`; `apps/pwa/src/ui/elements/bottom-sheet.ts:28-35` | Confirm in B1/B2/C4. |
| SR-10 | Info | E1 | After a successful staff sign-in the `<h1>` is focused and the staff home repainted in place; if the screen reader re-announces the stale page title, that is F3 (#255), not a new bug. | `apps/pwa/src/features/staff/shell/staff-shell-view.ts:183-188` | Record under F3. |
| SR-11 | Info | all | `aria-current` is only used in the app menu (`app-menu.ts:143`), which is correct: the shopper journey screens are not menu destinations, and the period selector uses `aria-pressed` for selection. No gap found. | `apps/pwa/src/app/app-menu.ts:139-151` | None. |

**Positive findings from the same review** (worth knowing before the run, so the tester does not
call them failures): the router focuses each new screen's `h1` and updates `document.title`
(`router.ts:202,262-267`); the scanner announces each scan once through its own status region
(`scanner-view.ts:241-265`); the cart announces every quantity/removal/undo change
(`cart-view.ts:144-221`); the checkout moves focus to the verdict/paid/receipt headings and leaves
the countdown silent (`checkout-view.ts:77-99,476-487,560-571`); the receipt QR is a named image
and the rotation has no live region (`exit-pass-view.ts:91-112,172-229`); the staff "wrong PIN" and
the camera errors are announced and focused (`staff-shell-view.ts:109-112,193-201`;
`scanner-view.ts:126-156`, `verify-pass-view.ts:169-257`); every modal is a native `<dialog>` with
focus return (`ui/elements/bottom-sheet.ts:28-35`, `app-menu.ts:60-214`).

## 6. Result

**The manual VoiceOver/TalkBack pass was NOT executed.** There is no iPhone and no Android phone in
this environment, so there are no device runs, no per-step PASS/FAIL results and no performance
observations. The execution table in §4 is empty on purpose and marked
`PENDIENTE — requiere hardware`; filling it with anything else would be a false result, and the
repository's rules forbid unverifiable claims.

What this issue delivers instead:

1. The human script is precise enough to run in 15–20 minutes: every step names the gesture, the
   expected announcement (role · name · state) and the pass/fail criterion, and the known
   source-level failures are flagged so they are not re-filed.
2. The automated evidence available today is identified (§3.1–§3.2) and a focused, reproducible
   DOM/AX re-check of this exact build is recorded (§3.3), with an explicit statement of what it
   cannot prove.
3. The static review documents concrete `file:line` findings (§5): three already filed in #255 and
   four new candidates (SR-1…SR-4) plus verification items, so the lead can open/derive issues
   without reading the code again.
4. The remaining work is isolated to §7 and requires only a person and two phones.

**#260 stays open** until §4 is filled with two real device runs and every failure is fixed or
filed.

## 7. What one person with the two phones must do (15–20 minutes)

1. **Pick the origin** (3 min, once). The offline steps (A3, D3) need the production service
   worker, which only registers in a production build over **HTTPS** (or `localhost`). A phone on
   `http://<laptop-LAN-IP>:3000` has no service worker, so an offline reload shows the browser's
   error instead of Al Tiro's; use the public demo <https://al-tiro.onrender.com> or an HTTPS
   tunnel to a local build, and record URL + SHA in §4's header. A local build is served with:

   ```bash
   npm ci && npm run build
   PORT=3000 ADAPTERS=fake PWA_DIST_PATH=apps/pwa/dist BUILD_SHA=$(git rev-parse --short HEAD) \
     SEED_DEMO_SALES=true node apps/api/dist/main/server.js
   ```
2. **iPhone (VoiceOver/Safari):** run [`screen-reader-script.md`](screen-reader-script.md) A1→E2,
   filling each step's `Result` column. On every failure write what was actually announced and the
   step number. This takes ~15 minutes the first time; the script has a 3-minute setup section.
3. **Android (TalkBack/Chrome):** run the same script. Steps A1, A2, B1–B4, C2–C3, D1–D2, E1–E2
   are the ones that can differ from iOS; the rest may be spot-checked if time is short, but mark
   anything not run as `NOT RUN`, never `PASS`.
4. **Fill §4** with the two session headers and the per-step results. Add the phone models, OS,
   browser and screen-reader versions; the summary is what closes the issue.
5. **Handle failures:** for each one, decide fix-or-file. Use the existing issues where the
   finding is already listed (F1/F2/F3 → #255); open one issue per new failure with the phone/OS
   details and the step number. Do **not** edit
   [`accessibility-performance-audit.md`](accessibility-performance-audit.md) from that PR (#268
   owns it); if #26's limitation line must change, hand that to whoever owns the audit report.
6. **Comment on #260** with the filled script (or a link/gist), the SHA, and the list of filed
   issues; then check the issue's acceptance criteria:
   - both scripts filled with real device runs — satisfied by §4 + the filled script;
   - every failure fixed with a test or filed as its own issue — satisfied by step 5;
   - `docs/evidence/` contains the recorded result — satisfied by updating this file.
7. **Try the 4 verification items that only hardware can settle**: SR-6 (money reading), SR-7 (QR
   rotation while focused), SR-3 (live region insertion timing on E1/E2), SR-4 (menu expanded
   state). Record the answer in the step's `Result` note; if a new defect appears, file it.
8. If no hardware can be obtained at all, **do not fake it**: leave §4 as is, explain in the issue
   that the pass remains pending for lack of devices, and keep #260 open. The acceptance criterion
   in #260 explicitly allows "a documented reason the hardware was unavailable" for the *evidence*
   item, but the meaningful review still needs the phones.

## 8. Reproduce the automated part

The existing #26 artefacts can be regenerated exactly as documented in the audit report's
§8 (`npm i --no-save --package-lock=false axe-core@4.14.1 lighthouse@12.8.2`, then
`node docs/evidence/audit-harness.mjs axe|checks|cwv|lighthouse` with the server above).

To repeat the focused DOM/AX re-check used in §3.3, use the same server and a Playwright script
with Chromium (already installed by the repo's Playwright version) that walks the journey and
records: `document.activeElement`, `document.title`, `locator('…').ariaSnapshot()`, dialog
`aria-labelledby` targets, `[role="status"]`/`aria-live` presence, `aria-invalid`,
`aria-disabled`, `role`/`aria-label` of the receipt QR, and `role`/`aria-live` of the checkout
timer. The probe used for §3.3 was temporary and is intentionally **not** committed: this issue's
files in scope are the two docs, and a committed probe would become another artefact to maintain.
Its assertions are reproducible from the source anchors in §5.1.

## 9. Honesty statement

This document deliberately says "not executed" where a lab, a headless browser or a static reading
stands in for a phone. The distinction matters for the hackathon's rules and for the project's own
`AGENTS.md` §8: a reviewed, cited, reproducible limitation is worth more than a fabricated pass.
