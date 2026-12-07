# ADR-0018 — Allow Google's inline styles under the Content-Security-Policy

- Status: accepted
- Date: 2026-12-07
- Issue: #274. Extends [ADR-0012](0012-google-sign-in.md) (Google sign-in) and the HTTP security
  headers (#179).

## Context

The API sends one Content-Security-Policy on every response (`create-http-app.ts`). Since #179 it
kept `style-src 'self' https://accounts.google.com/gsi/style` and a test asserted that the policy
had no `'unsafe-inline'`, on the reasoning that the PWA has no inline styles and that CSSOM writes
are not governed by CSP.

Google Identity Services does not only render the official button in an iframe. It also emits an
**HTML fallback button**, used when that iframe cannot render — notably Safari on iOS, where
third-party frame storage is restricted, and whenever the provider iframe fails to load. That
fallback is what those merchants see, and GIS styles it with:

- an inline `<style>` block (button box, icon size, the visually-hidden screen-reader label), and
- inline `style=` attributes (including the iframe's own width and height).

Google's published CSP guidance lists only the external `gsi/style` stylesheet and does not mention
these inline styles.

With the policy as it was, the browser blocked every one of them. The fallback rendered as a
350×350 Google logo followed by two visible labels, 398 px tall, and the iframe stayed at 0×0. A
merchant on an iPhone could not recognise or use the sign-in control. #274 has the reproduction and
measurements.

## Decision

`style-src` becomes `style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style`.

The allowance is for styles only. `script-src` keeps its strict list (no `'unsafe-inline'`, no
`'unsafe-eval'`; `'wasm-unsafe-eval'` stays scoped to the ZXing scanner fallback), and the rest of
the policy is unchanged.

Any future `nonce-…` or `sha256-…` added to `style-src` — for example #263's inline entry
stylesheet — makes `'unsafe-inline'` inert in CSP Level 3 browsers and would silently break the
Google fallback. That work must either keep `style-src` free of nonces/hashes or account for the
GIS block explicitly. `create-http-app.test.ts` pins the current shape.

The entry stylesheet is accordingly inlined into `index.html` at build time by #263 with a plain
`<style>` element (no nonce), under this same allowance; the E2E security-header journey asserts
zero CSP violations with it.

## Alternatives considered

- **Hash Google's inline `<style>` block.** GIS ships from a versionless URL and can change the
  block at any time; the hash would silently stop matching and the button would break in
  production without a code change. Rejected as fragile.
- **Nonce the block.** The nonce belongs to our response; Google's script cannot read it or apply
  it to the styles it creates. Not possible.
- **Hide the fallback and show our own message.** That is precisely the iPhone path: merchants
  would lose Google sign-in on the primary device. Rejected.
- **Render a custom Google button.** It conflicts with Google's branding requirements and the
  official-button decision in ADR-0012, and GIS exposes no supported way to open its popup from a
  custom control. Rejected.
- **Keep the policy and accept the broken fallback.** An unusable control on Safari is not an
  acceptable fallback. Rejected.

## Consequences

- Safari and the other browsers that use GIS's fallback get the official 44 px button with one
  label; when the provider iframe does load, it also receives its inline size. Google's button
  produces no CSP violation.
- The policy now allows injected inline CSS. Script execution is still blocked and the app writes
  text through `textContent` (no untrusted HTML), so the practical risk is CSS-only injection.
  `img-src 'self' data:` and `font-src 'self'` keep the exfiltration surface of injected CSS narrow.
- The browser-level regression test serves the built PWA from the API, appends an inline `<style>`
  and an inline style attribute, and asserts that both apply with zero violations; the unit test
  asserts `style-src` contains `'unsafe-inline'` while `script-src` does not.
- `docs/ARCHITECTURE.md` and `docs/OPERATIONS.md` describe the allowance and the
  origin-not-allowed failure mode.
