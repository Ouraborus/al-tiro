# ADR-0011 — Merchant session transport: HttpOnly cookie for the browser, bearer for API clients

Status: **accepted** (2026-12-03). Issue: #116. Updates the transport decision of
[ADR-0008](0008-merchant-auth.md); the account model itself does not change.

## Context

ADR-0008 chose email + password with scrypt and an **opaque bearer session** whose token the PWA
persisted in `localStorage` (`MerchantSessionStore`). The session row is server-side and only its
SHA-256 digest is stored, so revocation and expiry work; the weak point is where the browser keeps
the credential:

1. Any XSS on the PWA can read `localStorage` and impersonate the merchant, who controls real CoDi
   charging to their own account.
2. `localStorage` cannot be made unreadable per tab, per device, or by the session itself.
3. The PWA and the API are served from the **same origin** in production (`PWA_DIST_PATH`) and in
   dev/E2E through Vite's proxy, so a cookie session is practical rather than a CORS project.

## Decision

### The browser uses an HttpOnly cookie

Sign-in and sign-up answer with
`Set-Cookie: al_tiro_merchant=<token>; HttpOnly; SameSite=Lax; Path=/; Max-Age=<session ttl>`, and
add `Secure` whenever the request reached the API over HTTPS (`req.secure`, with `trust proxy`
already set for Render's TLS terminator). No `Domain` attribute: host-only, same origin as the
PWA. The cookie value is the same opaque 32-byte token; the session remains server-side and
revocable, and only its digest is stored.

`HTTP: cookie` is the transport, not a second identity: nothing in the session row changes.

### Bearer stays for non-browser clients

The token is still returned in the sign-in/sign-up body and `Authorization: Bearer <token>` still
authenticates. That keeps the existing API clients, the integration tests, the future MCP server
and any mobile client working, and lets a tool call the API without a browser. The explicit bearer
header **wins** over the cookie when both are present, which is also what the tests use to keep
the two transports separately testable.

### CSRF: SameSite + a required header on cookie mutations

`SameSite=Lax` already blocks cookies on cross-site POSTs, and the API is same-origin with the PWA.
As defence in depth, every merchant **mutation** authenticated by the cookie must also send
`x-al-tiro-csrf: 1`; a request without it answers `403 forbidden` before any use case runs.
Cross-site forms cannot set custom headers, so a leaked URL or a form post cannot create a store,
connect a key or disconnect an account. Bearer requests are exempt: they carry no ambient
credential. `GET` requests never require the header.

### Sign-out is a server call

`POST /v1/merchant/sessions/sign-out` revokes the session row (by token digest, via
`MerchantSessionRepository.deleteByTokenHash`) and clears the cookie with `Max-Age=0`. It is
idempotent and answers `{signedOut:true}` even with no session, so it never reveals whether the
credential existed.

### The PWA keeps only a display hint

`MerchantSessionStore` persists `{merchant, expiresAt}` — enough to render the merchant's name and
to avoid a flash of the sign-in screen — and **never the token**. The client's authority is the
cookie: after a reload the first API call proves the session, and a `401` clears the local state and
sends the merchant to `/alta/acceso`, as before. Signing out clears the local record first and calls
the API best-effort; if the network is down the cookie may survive until its 12 h expiry, but the
device no longer shows a session and the next sign-in overwrites it.

## Alternatives considered

- **Keep the bearer in `sessionStorage`**: smaller change, but it is still XSS-readable and is lost
  when the tab closes, which hurts a merchant returning the next day.
- **Double-submit CSRF token**: a second cookie plus a header with a random value. More moving parts
  for the same-origin PWA; the custom header is sufficient given `SameSite=Lax` and no CORS surface.
- **Remove bearer entirely**: forces every non-browser client (tests, MCP, future mobile app) into
  cookie handling and makes machine-to-machine access awkward.
- **Store the session in IndexedDB encrypted by a WebCrypto key**: still readable by the page's own
  JavaScript and much more complex.
- **Put a JWT in the cookie instead of the opaque session**: no revocation without a denylist; the
  server-side session of ADR-0008 is simpler and already revocable.

## Consequences

- **The token is no longer persisted in the browser.** `document.cookie` does not show an HttpOnly
  cookie, so the PWA and the E2E test cannot read the credential; an XSS can still make a
  same-origin request, but it cannot exfiltrate the token for later use.
- **One-time re-login after this deploy.** A browser that stored the old bearer in `localStorage`
  has no cookie; the store strips the now-unknown `token` field and the first API call answers
  `401`, so the merchant signs in once. Documented in `OPERATIONS.md`.
- **Bearer clients are unaffected**, including the integration tests, and the two transports are
  covered separately (cookie flow, CSRF, bearer precedence).
- **CORS stays unnecessary while the PWA is same-origin.** If a build ever serves the PWA from a
  different origin, the API needs `Access-Control-Allow-Credentials: true` with the exact origin
  and the CSRF header allowed — not done today on purpose.
- **Staff sessions are not part of this decision**: the staff token is a different credential with
  a different lifecycle. Moving it to a cookie is a follow-up, not a requirement here.
- **Sign-out changes from local-only to a server call**; it is best-effort offline, and the cookie
  expires on its own.
