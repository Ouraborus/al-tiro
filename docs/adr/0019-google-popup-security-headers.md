# ADR-0019 — The security headers Google's button iframe and popup need

- Status: accepted
- Date: 2026-12-07
- Issue: #276. Extends [ADR-0012](0012-google-sign-in.md) (Google sign-in) and
  [ADR-0018](0018-google-fallback-inline-styles.md) (the button's inline fallback styles); revisits
  the headers introduced by #179.

## Context

After #274/#275 the deployed login screen rendered a styled 44 px Google button, but the Google
flow was still unusable and the console said so:

```
Failed to load resource: the server responded with a status of 400 ()
[GSI_LOGGER]: The given origin is not allowed for the given client ID.
```

Measuring the live page in a phone-sized Chromium found three independent causes, all in our own
configuration:

1. **`Referrer-Policy: no-referrer`** removes the `Referer` header. GIS uses it to associate
   `https://accounts.google.com/gsi/button` with the parent origin; without it the iframe answers
   400 and logs "origin not allowed", even though the OAuth client is configured correctly. Replacing
   only this response header on the live document made the iframe load (200, 370×44) with no console
   error. Google's CSP/COOP guidance and the GIS integration reports point at
   `strict-origin-when-cross-origin`.
2. **`Cross-Origin-Opener-Policy: same-origin`** puts the sign-in popup in a separate browsing
   context group, so `window.opener` is `null` inside it. GIS hands the ID token back to the
   opener; with `same-origin-allow-popups` the opener is present and the callback can arrive. FedCM
   is not available in this flow (`is_fedcm_supported=false`), so the popup is the supported path.
3. Once the iframe loads, **dark mode shows a white rectangle behind the pill**. The page's used
   color scheme is dark while Google's embedded button document is light; Chrome paints an opaque
   white canvas behind a cross-origin iframe when the schemes differ. Setting `color-scheme: light`
   on the iframe element makes both sides light, so the iframe's transparent padding shows the page
   and the `filled_black` button keeps its dark pill.

## Decision

- `Referrer-Policy: strict-origin-when-cross-origin` on every response.
- `Cross-Origin-Opener-Policy: same-origin-allow-popups` on every response.
- `.merchant-auth__google-slot iframe { color-scheme: light; }` in the merchant-auth feature CSS.
- The CSP and `script-src` from [ADR-0018](0018-google-fallback-inline-styles.md) stay as they are.

## Alternatives considered

- **Keep `no-referrer` and rely on GIS's HTML fallback.** The fallback is still there for when the
  iframe truly cannot render (ADR-0018), but under `no-referrer` Google's own iframe and
  `/gsi/iframe/select` fail with 400, which is not a supportable way to run the documented flow.
- **Set `referrerpolicy` from JavaScript on Google's iframe.** GIS creates and starts the iframe; a
  MutationObserver would race the navigation and depend on undocumented DOM. The response header is
  the documented, deterministic place.
- **COOP `unsafe-none`.** It would also preserve the opener, but gives up isolation that
  `same-origin-allow-popups` keeps for every non-popup cross-origin context. The narrower value is
  enough.
- **Paint a white background behind the slot in dark mode.** That hides the symptom, not the
  mismatch, and puts a white block in a dark screen. Pinning the iframe's color scheme is local to
  the provider.
- **A custom Google button.** Rejected in ADR-0012 and ADR-0018 for branding and support reasons.

## Consequences

- The deployed button loads through Google's iframe, logs no error, and its popup can deliver the
  credential to the opener.
- Cross-origin requests from the PWA now send their origin. The only third party on the merchant
  screen is Google, which already receives the origin in its own requests; paths, query strings and
  the shopper token never appear in the `Referer`.
- The app opens no popups other than Google's, and cross-origin documents still cannot read the
  page. `same-origin-allow-popups` is the narrowest COOP value that keeps the sign-in contract.
- The official button renders in dark mode with a dark pill and no white band; the fallback from
  ADR-0018 still renders correctly when GIS cannot mount its iframe.
- `create-http-app.test.ts` and `e2e/security-headers.spec.ts` pin both headers, and the browser test
  pins the iframe's `color-scheme`.
