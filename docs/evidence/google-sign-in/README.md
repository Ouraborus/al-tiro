# Google sign-in fallback under the API CSP (#274)

These screenshots are the before/after of the merchant sign-in screen (`/alta/acceso`, iPhone 13
viewport, dark scheme) after `npm run build --workspace @al-tiro/pwa` with a Google client id and
the exact Content-Security-Policy the API sends in production. The page is served locally with that
header; under the old `Referrer-Policy: no-referrer` the Google iframe is rejected with a 400, so
Google Identity Services uses its HTML fallback — the same button Safari shows when the cross-site
iframe cannot render ([ADR-0018](../../adr/0018-google-fallback-inline-styles.md)). The iframe and
popup headers are fixed separately in [ADR-0019](../../adr/0019-google-popup-security-headers.md);
the fallback remains the safety net and these screenshots prove it is styled correctly.

| Before (`style-src` without `'unsafe-inline'`) | After (`style-src 'self' 'unsafe-inline' …`) |
| --- | --- |
| ![Giant Google logo and duplicated label](fallback-before.png) | ![The official 44 px Google button](fallback-after.png) |

Measurements taken from the rendered page (Chromium, 390×664 CSS px):

| Probe | Before | After |
| --- | --- | --- |
| `securitypolicyviolation` events | `style-src-elem` ×1, `style-src-attr` ×2 | none |
| Google logo `<svg>` | 350×350 px | 18×18 px |
| Google block height | 398 px | 44 px |
| visually-hidden label `.L6cTce` | `display: inline` (visible) | `display: none` |

The policy now allows inline **styles** only. `script-src` keeps `'self' 'wasm-unsafe-eval'
https://accounts.google.com` with no `'unsafe-inline'` and no `'unsafe-eval'`; the unit and browser
tests pin both halves (`apps/api/src/adapters/http/create-http-app.test.ts`,
`e2e/security-headers.spec.ts`).
