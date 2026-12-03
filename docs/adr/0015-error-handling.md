# ADR-0015 — User-facing errors: one model, one presentation, a support reference

Status: **accepted** (2026-12-03). Issue: #157. Builds on the shared error codes of #6, the
`Result`-based API client of #10, the design tokens of #4 and the shell/router of #13.

## Context

Every screen handled its errors by itself. There were eleven error unions (`EntryError`,
`CartProblem`, `PayProblem`, `VerifyError`, `StaffError`, `AuthError`…) mapped by hand in each
view, five presentations (full-screen state, inline field message, bottom sheet, auto-dismissing
dock card, toast), and copy that drifted in structure and in what it offered. The result was
predictable:

- **Dead ends.** The checkout attributed every payment failure to the phone field, including
  "esta tienda todavía no puede cobrar con CoDi"; staff verification blamed the staff member's
  connection for a server error; a missing receipt said "revisa tu conexión"; the cart hid its
  errors in a card that disappeared after five seconds; a scan rejected when the connection
  returned was emitted but nobody listened.
- **Unknown failures became generic.** Each mapper had a `default` branch, so a new server code
  silently became "algo falló de nuestro lado" with no next step.
- **Nothing to report.** `ErrorDto` carries a stable `code` and a developer `message`; there is
  no request id in the response or in the logs, and no copyable context, so a shopper's report
  ("no me cobró") could not be matched to anything.
- **A bug could leave a blank screen.** The router caught a screen whose code failed to load,
  but an exception thrown while a view rendered was unhandled.

The product constraint is explicit (`docs/UX_WRITING.md`): an error says **what happened and
what to do now**, never blames the user, and the shopper is standing in an aisle on a mediocre
connection. A generic system error violates that on the money path, where trust matters most.

## Decision

### One normalised failure (`AppError`)

`apps/pwa/src/app/errors/app-error.ts` turns every failure into an `AppError` with a **kind**
(the only thing presentation reasons about), the stable **code**, the source, the HTTP status and
whether retrying can help:

| Kind | Meaning | Default recovery |
|---|---|---|
| `offline` | no connection or timeout; the request never reached the server | retry, and auto-retry on reconnect |
| `unavailable` | the server or the payment provider could not answer | retry when it can help, else support |
| `rate-limited` | too many attempts | wait, then retry |
| `expired-visit` | the shopping visit ended or was not found | go to the entry |
| `not-found` | the thing is gone (store, product, receipt, checkout) | go where it can be found |
| `conflict` | the state changed (locked cart, checkout in progress) | go to that state |
| `invalid-input` | a field or a scanned value is invalid | fix the field |
| `auth` | not signed in, or not allowed | go to sign-in |
| `permission` | the OS or browser denied a capability (camera) | explain how to allow it |
| `bug` | an unexpected exception, a payload that breaks the contract | retry, copy diagnostics |

The API-code map is a `Record<ApiErrorCode, ErrorKind>`, not a switch with a default: a code added
to `packages/contracts` fails the typecheck until someone decides how the shopper sees it. Client
codes (`network-unavailable`, `invalid-response`), camera refusals and thrown exceptions are
normalised by the same module. Expected failures still travel as `Result` values; `AppError` only
exists where a failure reaches the UI.

### One presentation contract

`presentError(error, context)` returns what a screen renders: copy (what + what now), tone, icon,
the resolved actions, the reference and the diagnostics. It is the only place that knows the
fallback wording per kind, the severity mapping and the "go to the right screen" rules. A screen
passes its own `copy` when its wording is better (it usually is: "esta tienda todavía no puede
cobrar con CoDi. Pide ayuda al personal de apoyo" belongs on checkout, not in a global catalog),
and may pass its own recovery when it knows the exact next screen. Without them, the shared
fallback applies; **there is no generic system-error branch**, because every kind has copy.

Severity follows `DESIGN.md`: chile (`danger`) for a blocked journey or an unexpected failure,
cempasúchil (`warning`) for "we are waiting on a state or on you", neutral (`info`) for offline,
which is not an error but a situation the app keeps retrying.

### One primitive, in `ui/`

`<at-error-state>` is the only error markup. It owns presentation only: heading and body
attributes, tone, icon, a focusable heading, `role="alert"`, slots (children) for actions and the
reference, and `retry-on-online`, which retries by itself when the device reconnects. It imports
nothing from `app/`, `services/` or `i18n/`; all labels arrive from the caller, as `DESIGN.md`
requires. The app layer builds it with `renderErrorState()`, which wires the actions, the
"Copiar detalles" button and the reference line.

### A support reference with no personal data

Every full error state shows `Código de referencia: ALT-XXXXX` (Crockford base32, five characters,
no I/L/O/U, derived deterministically from instant + code + screen) and a "Copiar detalles"
button. The copied block contains only what is needed to find the failure: reference, instant,
screen path, error code and kind, HTTP status, online state and user agent. It never contains the
session id, phone numbers, tokens, cart contents, query-string values or the developer `detail`.
Copying uses the Clipboard API with a legacy fallback; the reference stays on screen, so copying
is never the only path. This is the part that makes a report matchable and it needs no
infrastructure; server-side correlation is a follow-up.

### The last resort is the boundary, not the screen

`installErrorBoundary()` wraps the shell and catches `error`, `unhandledrejection` and screens the
router could not render. It replaces the app with the last-resort state (retry, go home with a
full page load, copy details), sets the title and focuses the heading. It shows the first failure
only, never reloads by itself (no crash loop), and keeps the original error in the console for
developers and the E2E suite. Expected failures never reach it: they are values.

### Server correlation (#171)

The diagnostics block was designed to carry a server id, and now it does. One `x-request-id` is
generated by a middleware before any route runs (a well-formed client id is honoured, so a retry
joins the original), set on every response, repeated in the error body as `error.requestId` and
logged on every line the request writes via `Logger.withContext` with `AsyncLocalStorage` — no
logger has to be threaded through the ports. The PWA captures it in its HTTP adapters, `AppError`
carries it, the error state shows `Solicitud: …` next to the client reference and the copied
diagnosis includes it. A `429`'s `Retry-After` travels the same path and the copy states the real
wait instead of "espera unos minutos". The error-tracking transport of #77 can report the same id,
so the fix does not depend on it.

## Consequences

- A new API error code cannot ship without a decision: the exhaustive map fails `tsc` until it is
  classified, and every kind has copy, tone and a recovery rule that a test asserts.
- Screens keep their wording (so the glossary and per-context attribution survive) but stop
  building error markup and recovery by hand; adopting the system in a screen is a small,
  reviewable change.
- Offline is no longer a dead end: the state retries when `online` fires, and the copy says the
  cart is safe.
- A bug shows a usable screen with a reference instead of a blank one; `e2e` can assert it because
  the state carries `data-error-state`.
- No new dependency and no contract change. The piece adds one lazy-screen-independent chunk of
  a few KB and one custom element; it does not touch the API.
- The client reference is still generated on the device, but when the API answered the error
  state and the diagnosis now carry the server's `requestId`, so support can find the exact log
  line without asking for more data (#171).
- Trade-off: `role="alert"` on every state insertion is assertive. It is correct for a screen that
  replaced a failure, and the router still moves focus to the heading; a future inline variant may
  use `aria-live="polite"` instead.
- Phase 2 migration is tracked per screen in #157; until a screen migrates, its own error markup
  stays and the system cannot fix its copy.

## Alternatives considered

- **Keep per-screen handling and only add copy.** The dead ends above are structural: the missing
  piece is the classification and the recovery rules, not more strings.
- **One global copy catalog keyed by code.** The same code needs different wording and a different
  next screen per context (an expired visit on checkout is not an expired visit on staff verify),
  and a global catalog would reintroduce the "phone field blamed for a provider outage" bug.
- **Put severity or user copy in the API contract.** The server does not know the screen, the
  shopper's state or the design language; the contract keeps stable codes and developer messages.
- **Add error tracking first (#77) and skip the UX.** Tracking without a reference the user can
  share still leaves the shopper at a dead end; the two changes are complementary and independent.
