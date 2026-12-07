# ADR-0012 — Sign in with Google: external identities and verified email for merchants

Status: **accepted** (2026-12-03). Issue: #117. Extends [ADR-0008](0008-merchant-auth.md) (account
model) and [ADR-0011](0011-merchant-session-cookie.md) (session transport). Email verification and
password reset of password accounts remain #111/#112.

## Context

Merchant accounts are email + password ([ADR-0008](0008-merchant-auth.md)) behind an HttpOnly
session cookie ([ADR-0011](0011-merchant-session-cookie.md)). Three problems remain:

1. **Nothing proves the merchant owns the email.** Anyone can register any address; that is the
   root of #111 (verification) and #112 (password reset), both blocked on choosing an email
   provider and a sender identity.
2. **Passwords are friction on a phone** for a merchant who wants to start selling in two
   minutes, and they create a recovery problem that needs email infrastructure.
3. **Judges/reviewers** trying the merchant flow need a disposable password they may lose.

Google Identity Services can hand the browser a signed **ID token** with an email Google has
already verified. The API can verify that token with Google's public keys and use it as proof of
email ownership without sending a single email.

## Decision

### ID-token flow, verified on the server, not in the browser

The PWA renders the official **"Continuar con Google"** button (Google Identity Services). Google
returns a signed JWT (ID token) to the browser; the PWA sends it to
`POST /v1/merchant/sessions/google`, and the **API verifies it** with Google's JWKS:

- signature `RS256` over `header.payload` with the key named by `kid` (JWKS fetched from
  `https://www.googleapis.com/oauth2/v3/certs`, cached briefly, refetched once on an unknown `kid`);
- `iss` in `accounts.google.com` / `https://accounts.google.com`, `aud` equal to our client id,
  `exp` in the future (injected `Clock`);
- `email_verified === true`, non-empty `sub` and `email`.

No new dependency: `node:crypto` imports the RSA JWK and verifies the signature. No OAuth redirect
and **no client secret in the browser**: the client id is public. A malformed/forged/expired token
is `401 invalid-credentials`; an unreachable or unconfigured provider is
`503 identity-provider-unavailable`. The ID token is never logged.

### External identities are a first-class aggregate

`MerchantIdentity` records `provider ('google')`, `subject` (Google's stable `sub`), the merchant
and the email Google asserted. `merchant_identities` has `PRIMARY KEY (provider, subject)` and an
index by merchant: one Google account maps to exactly one merchant, and one merchant can have
several identities later (Apple, another Google account).

Sign-in rules, in order:

1. Identity found → open the merchant's normal session.
2. No identity, but a **passwordless** merchant already owns that verified email → **link** the new
   identity to it. That account was created by an external identity, so Google proving the address
   is not a takeover; the merchant can use either method from then on.
3. No identity, but a merchant **with a password** owns that verified email → answer
   `account-requires-password` (HTTP 409) without linking or opening a session. Password sign-up
   accepts any address while email verification is pending (#111), so linking here would attach the
   real owner's Google identity to the account whoever registered the address first still controls
   (#173). The merchant signs in with their password; the PWA prefills the address Google proved and
   offers that form.
4. Neither → create a **passwordless** merchant with the verified name/email, save the identity and
   open the session.

Emails are normalised exactly as `normalizeMerchantEmail` does, so casing differences never create
a second account. The merchant email is the one from the first link; a later email change in Google
does not silently move it (documented, not automated).

### Password accounts keep working; passwords become optional

`Merchant.password` is now nullable. Google-created merchants have none, so email + password login
for them answers the same `401 invalid-credentials` as a wrong password, with the same dummy-hash
timing (no enumeration). Email + password remains the fallback for merchants without a Google
account, for API tests and for the future MCP server.

### Configuration is optional and the fallback is intact

`GOOGLE_CLIENT_ID` (API) and `VITE_GOOGLE_CLIENT_ID` (PWA build, the same public value) enable the
feature. Without them the PWA hides the Google section and the endpoint answers `503`; nothing else
changes. `ADAPTERS=fake` wires a scriptable fake verifier, so integration tests and E2E can drive
the endpoint without Google.

The endpoint is anonymous, so it gets its own per-IP rate-limit bucket (`googleSignInIp`,
20/15 min default, `AUTH_THROTTLE_GOOGLE_SIGN_IN_IP_MAX` override) like the other credential
routes. Session opening reuses the cookie transport of ADR-0011.

### Operator setup (Google Cloud)

Create a project, an OAuth consent screen (External; the basic `email`/`profile` scopes are
non-sensitive, so no verification round is needed to publish) and a **Web application** OAuth
client with the authorized JavaScript origins `https://al-tiro.onrender.com`,
`http://localhost:5173` and `http://localhost:4173`. Copy the client id into the Render environment
as `GOOGLE_CLIENT_ID` and `VITE_GOOGLE_CLIENT_ID` and redeploy. No redirect URI is needed for the
ID-token flow.

## Alternatives considered

- **OAuth redirect flow with a client secret**: needs a callback route, CSRF state and a secret in
  the server; the ID-token flow is simpler and keeps the secret out of the picture entirely.
- **Magic link / OTP by email** (the option also on the table): requires a provider and a sender
  identity; the team chose a **no-domain sender verification (Brevo/SendGrid)** for the hackathon,
  but that is for the password-account follow-ups (#111/#112), not for bootstrapping verified
  sign-in. It also needs email delivery to be fast and reliable for the demo.
- **Verifying the JWT in the browser with Google's SDK**: the browser could be tricked into
  trusting its own claims; the server must verify before creating a tenant.
- **Passkeys first**: excellent long-term, but Google sign-in is more familiar for a merchant on a
  phone and can be shipped without a WebAuthn rollout.
- **Storing only the email and trusting Google's redirect**: an email claim without signature
  verification is spoofable; we verify the token.

## Consequences

- A merchant (and a judge) can create and access an account in seconds with a Google account; the
  email is verified by Google, which is the honest state of the account for #111.
- Existing email + password accounts and their sessions are unaffected. They are not linked from
  Google until email verification (#111) proves the address; the attempt answers
  `account-requires-password` and the merchant keeps using the password (#173). Identities linked
  before #173 keep signing in: revoking them would lock out accounts that still work, and the
  follow-up to reconcile them is documented in the issue.
- Password accounts still lack verification and reset (#111/#112) until the Brevo/SendGrid sender is
  wired; passwordless merchants do not need either (Google owns recovery), but cannot set a
  password yet.
- The API and PWA gain one optional external dependency (Google) with a tested failure path; the
  app keeps booting and signing in with email + password when it is not configured or unreachable.
- Privacy: the API stores Google's `sub` plus the verified email already needed by the account.
  The consent screen shows the app name and scopes; nothing else is requested.
- The PWA loads Google's script lazily only on the merchant auth screen; offline and slow-network
  failure fall back to the email form with an explicit message.
- Google's HTML fallback button is styled with inline CSS, which the API's CSP allows on purpose
  ([ADR-0018](0018-google-fallback-inline-styles.md)); without it, Safari renders the button as a
  giant logo with a duplicated label. The iframe and popup also need the referrer and COOP values
  in [ADR-0019](0019-google-popup-security-headers.md).
