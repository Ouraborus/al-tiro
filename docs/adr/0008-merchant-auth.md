# ADR-0008 — Merchant accounts and session authentication

Status: **accepted** (2026-12-02). Issues: #99 (merchant accounts), #100 (connect the merchant's
own pey account). Part of #33. The session **transport** was updated on 2026-12-03: the browser now
uses an HttpOnly cookie instead of a bearer token in `localStorage` ([ADR-0011](0011-merchant-session-cookie.md));
the account model, the token itself and the server-side session are unchanged. Google sign-in
(#117) extends the account model with external identities and a nullable password
([ADR-0012](0012-google-sign-in.md)).

## Context

Until now every `POST /v1/stores` was anonymous: staff authenticated with a per-store PIN and
token, but nobody owned a store, so the store's payment account could not be scoped to the
merchant that pays into it. `/alta` needs a principal that:

1. can sign up and sign in from a phone, with nothing but a browser;
2. owns one or more stores, so a merchant can only read or manage their own;
3. can later hand over their pey API key and webhook secret, which must never be readable back.

The hackathon has no email infrastructure, no SMS, no OAuth application, and one deployment. The
decision has to be cheap to operate, honest about its security properties, and replaceable.

## Decision

### Credentials: email + password, hashed with scrypt

- **Email** is the account identifier, normalised to lowercase and trimmed. Uniqueness is
  enforced case-insensitively by a unique index (`migration 7`). The contract validates shape and
  length; the domain normalises again, so every lookup uses the same form.
- **Password**: minimum 10 characters, enforced by the HTTP contract (`MerchantSignUpRequest`).
  No composition rules: length is what actually helps.
- **Hashing**: `node:crypto` **scrypt**, N = 16 384, r = 8, p = 1, 64-byte derived key, a fresh
  random 16-byte salt per account (`ScryptPasswordHasher`). scrypt is memory-hard, ships with
  Node (no native dependency, no third-party package), and its cost parameters are the Node
  interactive-login recommendation. The salt means identical passwords hash differently; a leaked
  table cannot be attacked with precomputed hashes.
- **Verification** is constant-time (`timingSafeEqual`). A malformed or truncated stored
  credential answers `false` instead of throwing.
- **No account enumeration**: an unknown email and a wrong password answer the same
  `invalid-credentials`, and an unknown email still runs a scrypt verification against a fixed
  dummy hash, so response time does not reveal whether the account exists. Duplicate sign-up is
  the one place the API says an email is taken (`email-taken`), which is the normal UX of a
  sign-up form and a known trade-off (see follow-ups).
- Passwords never enter the database, a log line or a response. The domain keeps an opaque
  `{ hash, salt }` and does not know how to compute it: hashing lives behind the
  `PasswordHasher` port (AGENTS.md §2.3, §2.4).

### Sessions: opaque bearer tokens stored as digests

- Sign-up and sign-in issue **32 random bytes** (`randomBytes(32).toString('base64url')`, 256
  bits) as the bearer token. The database stores only the **SHA-256 digest** (`merchant_sessions.
  token_hash`), so a database leak cannot be replayed as a session.
- TTL is **12 hours** (`MERCHANT_SESSION_TTL_SECONDS`); the boundary instant is already expired.
  There is no refresh: signing in again is cheap, and a short TTL limits a stolen token.
- Authenticating a request is one indexed lookup by digest plus an expiry check
  (`SessionMerchantAuthenticator`). Merchant routes accept only merchant sessions: staff PIN/token
  and merchant session are separate ports and cannot be interchanged.
- A missing, unknown or expired credential answers `401 unauthorized`, with the same body in all
  three cases.

### Store ownership

`Store` gains an optional `merchantId`. `POST /v1/stores` requires a merchant session and stamps
that merchant; a merchant reading or managing another merchant's store receives
`404 store-not-found`, exactly like an unknown id, so the API never confirms that someone else's
store exists. The seeded demonstration store (`demo`) has no owner and is not a merchant tenant.

> **Update (#340, #417).** Only the fictional `demo` store is seeded. Kati (entry code `kati`) is
> registered at `/alta` and owned by the team's seller account; the legacy `store-katia` row is
> archived.

### Why not magic links or passkeys now

- **Magic link / email OTP** needs transactional email, domain verification, deliverability and a
  token-in-URL flow that must not be leaked by mail scanners. None of that exists for the
  hackathon, and adding it would move the critical path to a third party.
- **Passkeys / WebAuthn** is the better long-term answer (phishing-resistant, no password), but
  the registration ceremony spans two origins and a recovery story that we cannot finish in the
  time available. The `MerchantAuthenticator` port and the route contract do not change if
  passkeys replace the token issuance later.

Both are recorded as follow-ups rather than pretended to be handled.

## Out of scope (follow-ups, tracked in #99's thread)

1. **Email verification** — addresses are not proved; this is acceptable while accounts cannot
   move money on their own (a store starts in `demo` and charges real CoDi only after the
   merchant's own pey account is connected and verified).
2. **Password reset** — needs email infrastructure. Today the operator can reset a password by
   deploying a new hash; no self-service.
3. **Rate limiting / lockout** — scrypt makes online guessing expensive, but there is no
   per-IP or per-account limiter yet. The reverse proxy is the natural place for it.
4. **Session revocation UI / "sign out everywhere"** — no endpoint yet; deleting the row revokes
   one session. `MerchantSessionRepository.deleteExpired` exists for a cleanup job.
5. **Duplicate-email disclosure trade-off** — `email-taken` confirms an email has an account, the
   standard UX of a sign-up form. Mitigated later by verified email + a neutral "check your inbox"
   flow.

## Consequences

- A merchant account is a tenant principal: every store it creates is stamped with its id, and
  every merchant route filters by it. Multi-tenancy from day one (AGENTS.md §2.10) is preserved.
- `migration 7` adds `merchants`, `merchant_sessions` and `stores.merchant_id` (indexed). Seeded
  stores keep `NULL`; existing merchant-created stores from earlier versions also stay `NULL`
  and therefore have no console owner until they re-register. Acceptable: the feature is new.
- The password hash, salt and token digest are the only credentials at rest. The pey API key and
  webhook secret still live encrypted in the `SecretStore` ([ADR-0006](0006-secret-store-encryption.md));
  the merchant routes never return them.
- 12 random bytes of salt and 256 bits of token entropy mean no custom cryptography was needed:
  only standard library primitives, reviewed once behind two small ports.
