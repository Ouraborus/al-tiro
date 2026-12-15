# Operations

How the public demo is deployed, rolled back and monitored (#22). The demo must stay
reachable without an invitation until at least Jan 31, 2027
(`docs/HACKATHON_CONSTRAINTS.md`).

## What runs

One **Render** web service (`render.yaml`) that serves the API **and** the built PWA from
the same origin:

```
https://<service>.onrender.com/            → PWA (SPA fallback)
https://<service>.onrender.com/health      → liveness + build SHA + instance id + job runs + money-path counters, JSON
https://<service>.onrender.com/v1/…        → API
https://<service>.onrender.com/v1/webhooks/payments        → pey webhook (every merchant)
```

The API compresses its static responses (the built PWA) and JSON bodies with gzip/brotli when the
client asks for it (`Accept-Encoding`), and never compresses the checkout event stream (#190). If a
proxy or CDN is put in front, do not double-compress or strip `Content-Encoding`: the Node service
is the origin that decides it.

**Webhook routing (#96).** pey allows one webhook per API key, and every CoDi delivery carries
the key's `apiKeyId`. The API finds the store that owns that key and verifies the signature with
**that store's** secret, whatever URL the delivery reached; the verified event must carry the
same `apiKeyId`. So one URL, `/v1/webhooks/payments`, serves every merchant, and the older
per-store URL (`/v1/webhooks/payments/{storeId}`) keeps working.

> **The team's store is registered, not configured.** Since #340 the only store seeded at boot is
> the simulated `demo` fixture. The team's real store is created at `/alta` like any merchant's;
> on the public demo it is Kati (`kati`) and its charges settle into the CoDi account provided by
> the Hackatón. Its payment-account screen (`/alta/pagos/:storeId`) shows the webhook URL to paste
> in the pey portal — `/v1/webhooks/payments/{storeId}` — and the id to put in
> `LIVE_PAYMENT_STORES`. The old
> `/v1/webhooks/payments/store-katia` URL belongs to the archived row and stops matching; a real
> charge settles by that store's webhook or, while the process that created it is alive, by
> reconciliation (`ReconcilePayments` asks pey every 15 s; never demo a real charge right after a
> restart). The API logs `webhook for an unregistered payment account` with the `apiKeyId` it saw,
> so the value to check can be read from the logs or the portal's *Webhook Logs*. `/health`
> reports `"webhook":"ok"` when the deployment secret parses, not when a store's URL is right.

One demonstration store is seeded at boot: `demo` (always the simulated bank). The `/` landing
page lists every non-suspended store, the demo store and every store registered at `/alta` (at
most 200, sorted by name; `GET /v1/stores/directory`, #341), so a judge can try the whole flow
without a QR. A store registered at `/alta` starts simulated; the team's real store is one of
those, named in `LIVE_PAYMENT_STORES` (#340). A signed-in buyer who opens a store's QR
(`/s/<entryCode>`) lands straight in scan mode; the entry screen only appears when a decision is
needed (an open cart in another store, or a paid visit) or the store cannot be opened. The boot
reconciles the demo fixture's payment mode, so a database written before the real/demo split
stops charging real money in `demo`. The legacy `store-katia` row is never deleted (#340):
migration 23 archives an ownerless one (suspended, entry code `katia-archivo`, simulated) and
leaves one that #332 already gave an owner untouched, logging a warning. Its charges, receipts and
audit rows stay as evidence ([`docs/evidence/production-test.md`](evidence/production-test.md)).
With `SEED_DEMO_SALES` on, the `demo` store also belongs to the published demo merchant (below),
so a judge can open its dashboard; shoppers still enter it with the same `demo` code.

All of that — the demo fixture store, the demo catalog, the demonstration sales and their
accounts — exists only in the **debug environment** (`APP_ENV=debug`, ADR-0021). The public demo
declares it in `render.yaml`; a production tenant deployment leaves `APP_ENV` unset (production),
starts empty, and refuses to boot if `SEED_DEMO_CATALOG` or `SEED_DEMO_SALES` is turned on.

### Demonstration data for the dashboard (#108)

The public demo (`APP_ENV=debug`) sets `SEED_DEMO_SALES=true`. On boot the API seeds three
accounts, all with the password **`al-tiro-demo`** (ADR-0020): seller **`demo@al-tiro.mx`** (owns
only the fictional `demo` store), buyer **`comprador@al-tiro.mx`** and reviewer
**`revisor@al-tiro.mx`** (assigned to `demo`). Every role signs in at `/entrar`; the stored role
decides the home and the menu. The **admin is never seeded on a deployment** (#359): the operator
creates `admin@al-tiro.mx` with the admin command, with the same published password so the judges
can sign in (see [Platform admin account](#platform-admin-account-359)). Only local development
and E2E (`ADAPTERS=fake`) seed it too. The seed also writes a labelled week of paid checkouts with their receipts and
exit checks (matched and mismatch). Identifiers are prefixed `demo-sales-` and keyed by the sale's
local date plus its slot, so the seed recognises its own rows. A judge signs in with that
credential and opens `/panel`: the week is labelled **"Datos de demostración"**.

- **Rolling**: the week is the last seven local days ending today and is refreshed at boot and on
  every hourly maintenance pass, so `/panel` is never empty eight days after the first boot and
  never shows a sale from the future. Each run inserts only the rows the database does not hold:
  a new day gets its four sales, and later slots of "today" appear as their time passes.
- **Idempotent**: a restart or a redeploy writes nothing twice; a run over an up-to-date database
  inserts zero rows. The demo accounts are created by id, so a durable database keeps the ones it
  has and an email that belongs to a real account is never overwritten.
- **Isolated**: it never touches a store registered by a real merchant. The demo store keeps
  `paymentMode: demo`, has no pey credentials and is outside `LIVE_PAYMENT_STORES`, so it cannot
  charge real money.
- **Labelled, not evidence**: the data is fictional, exists only to demonstrate the dashboard and
  must never be counted in the submission's impact numbers.
- **Turning it off**: set `SEED_DEMO_SALES=false` in the Render dashboard (the blueprint marks it
  `sync: false`, so a sync does not overwrite the dashboard value). No new data is seeded; the
  seeded rows are receipts and paid checkouts, so the retention sweep keeps them for the receipt
  window (`RETENTION_RECEIPT_DAYS`, 366 days) and then deletes each receipt with its checkout. The
  seed itself never deletes an old week: rows outside the seven-day window are ignored by `/panel`.

### The demo discount (#330, ADR-0024)

The public demo applies a **fixed tiny amount** to every basket instead of the basket's real
total, so a judge sees a complete CoDi charge on Kati without the team spending real money on a
full basket; the simulated `demo` store runs the same amount on the demo bank. `DEMO_DISCOUNT` is
on by default in `APP_ENV=debug` (the public demo) and never in production, where turning it on is
a boot error.

- **Real prices; real charge on Kati.** The catalog prices, the cart lines, the receipt's subtotal
  and the audit's view of the goods keep their real values. What changes is `totalCentavos` (the
  charged amount) on the checkout and receipt: it equals `DEMO_DISCOUNT_CHARGE`, default `0.01`.
  On Kati that amount moves real money; on the simulated `demo` store it runs on the demo bank.
  The shopper sees `Subtotal`, `Descuento de demostración` and `Total a pagar` on the cart,
  `/pagar`, the receipt and the staff verification screen, so nothing is hidden.
- **The amount is a setting, not a constant.** `DEMO_DISCOUNT_CHARGE` is `sync: false` in
  `render.yaml`: switch it in the Render dashboard when needed and no redeploy is required. It
  stays at `0.01` by default: after one 2026-12-01 refusal (Banamex code `0264`), **five MXN 0.01
  charges settled on Kati** on 2026-12-11 and 2026-12-14 (`docs/evidence/production-test.md`).
  Raise it to `1.00` if a payer's bank refuses the tiny amount. While the discount is on, values
  below MXN 0.01 or text `Money.parseDecimal` cannot parse stop the boot; with it off the setting
  has no effect.
- **What it affects.** Every store of the debug deployment (`demo`, `kati` and any store
  registered at `/alta`). It is a deployment setting, not a per-store one. Merchant revenue
  (`/panel`, `/admin`) sums the **charged** amount, so the dashboard shows the demonstration
  money honestly; the audit keeps weighing the value of the goods (the subtotal), so a MXN 0.01
  receipt for a MXN 900 bag still draws a high-value check.
- **Turning it off**: set `DEMO_DISCOUNT=false` on a debug deployment; the cart and checkout go
  back to charging the real total and the PWA stops rendering the summary because `discounts` is
  empty. Unsetting `DEMO_DISCOUNT_CHARGE` alone does **not** turn it off: it only restores the
  default MXN 0.01. Production always runs with the discount off.

Same origin means no CORS and a single URL to submit. `PWA_DIST_PATH=apps/pwa/dist` turns
the static serving on; without it the API only answers `/v1` and `/health`.

## Environment variables

Set in **Render → service → Environment**. Secrets are never in the repository.

<!-- env-docs:start -->
| Variable | Required | Default | Purpose |
|---|---|---|---|
| `ADAPTERS` | No | `fake` | Adapter family wired by the composition root: fake, sandbox or production. pey has no test environment yet; sandbox is reserved and production is tested with real MXN 0.01 charges. |
| `APP_ENV` | No | `debug` | What this deployment is for (ADR-0021): `debug` is the demonstration/development environment and the only one allowed to seed demo stores, the demo catalog, demonstration sales and the published demo accounts; `production` is a real tenant deployment and refuses those flags at boot. Default: `debug` with ADAPTERS=fake, `production` otherwise. The public demo sets `debug` explicitly (it still uses the real payment adapters for its registered store). |
| `DEMO_DISCOUNT` | No | — | Demo discount (ADR-0024, #330): every basket is charged DEMO_DISCOUNT_CHARGE instead of its real total, and the shopper sees the real prices plus "Descuento de demostración". On by default in APP_ENV=debug and always off in production: `true` with APP_ENV=production stops the boot. It is a real, tiny charge (the money path exercises pey end to end), never a simulated one. A payer’s bank may refuse MXN 0.01 (a Banamex payer answered code 0264 on 2026-12-01 while MXN 1.00 settled), so DEMO_DISCOUNT_CHARGE is a setting and not a constant. |
| `DEMO_DISCOUNT_CHARGE` | No | `0.01` | Amount charged for every basket while the demo discount is on (ADR-0024, #330), in pesos with at most two decimals and at least 0.01, parsed with Money.parseDecimal. Default 0.01. Ignored (and allowed unset) when DEMO_DISCOUNT is off. The public demo keeps it editable in the Render dashboard because a payer’s bank may refuse MXN 0.01 (Banamex code 0264 on 2026-12-01, while MXN 1.00 settled): switching to 1.00 needs no code deploy. |
| `PORT` | No | `3000` | HTTP port the API listens on. |
| `DATABASE_PATH` | No | `:memory:` | SQLite file path. `:memory:` keeps everything in memory (lost on restart); production points at the persistent disk (/var/data/al-tiro.db, ADR-0007). |
| `SEED_DEMO_CATALOG` | No | — | Loads the fictional demo catalog into the seeded demo store. Defaults to true in fake mode; any other mode must opt in, and only with APP_ENV=debug (ADR-0021). |
| `SEED_DEMO_SALES` | No | — | Loads a deterministic week of demonstration sales, receipts and exit checks into the seeded fictional store for the demo (#108), so /panel shows a populated dashboard labelled "Datos de demostración". It also seeds one account per role (buyer, seller, reviewer and `admin`), all with the published password `al-tiro-demo`; the `admin` account can read every store’s owner email and numbers at `GET /v1/admin/overview`. Off by default; the public demo turns it on. Only allowed with APP_ENV=debug (the boot fails otherwise, ADR-0021): a production deployment must never seed demonstration data or accounts. It writes only to the demo store, never to a merchant’s store, and the demo store stays simulated so it can never charge real money. |
| `PWA_DIST_PATH` | No | — | Directory of the built PWA to serve from the API (single-origin deployment). Empty = API only. |
| `MEDIA_PATH` | No | — | Root of the deployment media served same-origin under `/media` (#362), never a third party. Layout: `<MEDIA_PATH>/landing/videos.json` plus the `*.mp4`/`*.webm`, poster (`*.jpg`/`*.jpeg`/`*.webp`) and optional `*.vtt` captions files it names. Empty = no media: `GET /v1/landing/videos` answers `[]` and `/media` is not mounted. The public demo points it at the persistent disk (`/var/data/media`) and edits `videos.json` there, so adding or replacing a video needs no deploy. Only those extensions are served (Range requests on, path traversal and dotfiles answer 404); the disk is 1 GB and also holds the database, so keep the media well under it. |
| `ALLOWED_ORIGINS` | No | `http://localhost:5173` | Comma-separated browser origins allowed to call the API. Only needed when the PWA calls the API cross-origin. |
| `BUILD_SHA` | No | — | Commit SHA reported by /health. Optional: falls back to Render’s RENDER_GIT_COMMIT, then unknown. |
| `RENDER_GIT_COMMIT` | No | — | Commit SHA Render injects on every deploy; the fallback for /health when BUILD_SHA is unset. |
| `RECEIPT_KEY_ID` | No | `k1` | Key id stored with every signed receipt (rotation-safe). |
| `RECEIPT_ED25519_PRIVATE_KEY` | No | — | PKCS#8 Ed25519 private key PEM with literal \n newlines. Setting it switches receipt signing from HMAC to Ed25519. Secret: never commit or log it. |
| `RECEIPT_ED25519_PREVIOUS_PUBLIC_KEYS` | No | — | Previous signing keys still accepted while their receipts are live: kid=PUBLIC_PEM;kid=PUBLIC_PEM. |
| `RECEIPT_HMAC_SECRET` | Yes (ADAPTERS != fake (without Ed25519)) | — | HMAC secret (at least 32 characters) used when no Ed25519 key is set. Required outside fake mode. Secret: never commit or log it. |
| `FAKE_WEBHOOK_SECRET` | No | — | Secret the simulated provider signs its own webhooks with. Unset: a published development value with ADAPTERS=fake, a random one per boot otherwise (nothing outside the process ever needs it). Secret: never commit or log it. |
| `FAKE_ACCOUNT_CODI_STATUS` | No | — | ADAPTERS=fake only: CoDi status the simulated account checker answers (PENDING, PROCESSING, ACTIVE or ERROR). The live-payments E2E sets ACTIVE so a test store can reach live mode without pey. |
| `PEY_API_KEY` | Yes (ADAPTERS != fake) | — | The deployment’s pey API key (portal.pey.mx → Developer). Required with ADAPTERS=production; every live store charges with its own key saved from the app, never with this one (#340). Secret: never commit or log it. |
| `PEY_API_BASE_URL` | No | `https://api.pey.mx` | pey API base URL; must use HTTPS. Defaults to https://api.pey.mx. |
| `PEY_WEBHOOK_SECRET` | Yes (ADAPTERS != fake) | — | whsec_… secret of the deployment’s pey key. Required outside fake mode; each store’s webhook is verified with the secret saved for that store from the app (#340). Secret: never commit or log it. |
| `PEY_API_KEY_ID` | No | — | The key’s apiKeyId (not a secret; in every webhook). Optional and no longer used for routing (#340): each store’s saved account carries its own key id. |
| `LIVE_PAYMENT_STORES` | No | — | Stores that may use their merchant’s own pey account and charge real money (#31): comma-separated store ids, or "*" for every store whose CoDi account is ACTIVE. Unset (or left commented): no store may charge, every store is simulated; set it to the id of the team’s registered store (#340, docs/OPERATIONS.md → Registering the team’s real store). An explicitly empty value stops the boot, and so does a list with no store id. At boot and every maintenance pass a `live` record outside the list is moved back to simulated (logged as `store outside the live-payments allowlist moved to simulated payments`) and the credentials a third party left there are deleted: the stored API key and webhook secrets, and the pey key and bank account ids on the record (logged as `third-party payment credentials dropped from a store outside the allowlist`). Account webhooks for those stores are ignored. HACKATHON(#31): remove after Hackatón México 2026. |
| `WEBHOOK_SECRET_OVERLAP_MS` | No | — | How long a retired webhook secret keeps authenticating deliveries after a rotation (ADR-0010). Default 86400000 (24 h); 0 disables the overlap. |
| `SUSPENDED_ALERT_AFTER_MS` | No | — | How long a store may stay suspended before maintenance logs a `store suspended for too long` error. Default 86400000 (24 h); 0 disables. |
| `AUDIT_EVIDENCE_RETENTION_DAYS` | No | — | Days the exit-check evidence is kept (#85): the staff panel lists the store’s differences (receipt, amount, time) inside this window and the hourly maintenance deletes checks older than it. Default 90; between 1 and 3650. No shopper identifier is stored with a check. |
| `RETENTION_SESSION_CART_HOURS` | No | — | Hours a shopping session and its cart are kept after the session expiry (#105): the hourly maintenance deletes older rows in store-scoped batches. Default 24; between 1 and 8760. A cart cannot outlive its session, so both windows are the same. |
| `RETENTION_UNPAID_CHECKOUT_DAYS` | No | — | Days a checkout that never produced a receipt is kept (#105). Default 7; between 1 and 3650. A paid checkout referenced by a receipt is never deleted by this sweep: it leaves with its receipt after `RETENTION_RECEIPT_DAYS`. |
| `RETENTION_RECEIPT_DAYS` | No | — | Days a receipt is kept (#105). Default 366; between 366 and 3650. The floor is the dashboard’s largest window (366 days); a shorter value would delete receipts it can still request and silently truncate the numbers. The receipt and its paid checkout are deleted together, never one without the other. |
| `SECRETS_MASTER_KEY` | Yes (ADAPTERS=production) | — | Master key (32 bytes base64, `openssl rand -base64 32`) that encrypts per-store secrets at rest (ADR-0006). Required with ADAPTERS=production (#177); losing it makes every stored secret unreadable. Secret: never commit or log it. |
| `SECRETS_MASTER_KEY_ID` | No | `k1` | Id stored with every encrypted value; change it when rotating the master key. |
| `SECRETS_PREVIOUS_MASTER_KEYS` | No | — | Retired master keys still accepted for decryption after a rotation, as kid=base64;kid=base64. Secret: never commit or log it. |
| `INVOICING_PROVIDER` | No | `off` | CFDI invoicing provider: off (default) or fake (in-memory PAC, refused outside ADAPTERS=fake). Real PACs arrive with #132. |
| `GOOGLE_CLIENT_ID` | No | — | Public Google OAuth web client id used to verify ID tokens (#117, ADR-0012). Optional: without it the PWA hides the Google button and the API answers 503. |
| `AUTH_THROTTLE_MERCHANT_SIGN_IN_EMAIL_MAX` | No | `5` | Overrides the merchant-sign-in per email limit (default 5); the window stays policy. Keep unset in production. |
| `AUTH_THROTTLE_MERCHANT_SIGN_IN_IP_MAX` | No | `20` | Overrides the merchant sign-in per IP limit (default 20); the window stays policy. Keep unset in production. |
| `AUTH_THROTTLE_GOOGLE_SIGN_IN_IP_MAX` | No | `20` | Overrides the Google sign-in per IP limit (default 20); the window stays policy. Keep unset in production. |
| `AUTH_THROTTLE_MERCHANT_SIGN_UP_IP_MAX` | No | `5` | Overrides the merchant sign-up per IP limit (default 5); the window stays policy. Keep unset in production. |
| `AUTH_THROTTLE_SHOPPER_SESSION_BURST_MAX` | No | `10` | Overrides the shopper session burst limit (default 10); the window stays policy. Keep unset in production. |
| `AUTH_THROTTLE_SHOPPER_SESSION_HOURLY_MAX` | No | `120` | Overrides the shopper session hourly limit (default 120); the window stays policy. Keep unset in production. |
<!-- env-docs:end -->

`ALLOWED_ORIGINS` is only needed if the PWA is served from another origin; with the
single-origin setup the browser does not need CORS headers.

## First deploy (once)

1. Render → **New → Blueprint** → pick this repository → **Apply**. It creates the
   `al-tiro` service from `render.yaml`.
2. Fill the `sync: false` secrets (`PEY_API_KEY`, `PEY_WEBHOOK_SECRET`, `SECRETS_MASTER_KEY`).
   Generate the master key with `openssl rand -base64 32`, set `SECRETS_MASTER_KEY_ID=k1`, and keep
   a copy outside Render: without it every stored merchant secret is unreadable. Staff do not need
   a secret: a reviewer signs in at `/entrar` with its account (ADR-0020, ADR-0022, ADR-0025).
   The seller creates its reviewers at `/alta` and assigns them its own stores (see
   [Sellers create their reviewers](#sellers-create-their-reviewers-336)).
3. Plan and disk (ADR-0007): the service must be on **`0.5c-512mb`** (the $7/month Starter
   instance type; Free cannot attach disks) with a **1 GB disk mounted at `/var/data`** and
   `DATABASE_PATH=/var/data/al-tiro.db`. Apply it from the dashboard or a blueprint sync after
   this repository is deployed once; pushing `render.yaml` alone does not resize a running
   service.
4. Render → service → **Settings → Deploy Hook** → copy the URL → GitHub → **Settings →
   Secrets and variables → Actions** → new secret `RENDER_DEPLOY_HOOK_URL`.
5. Deploy once (Actions → **Deploy** → *Run workflow*). Wait for `/health` to answer and check
   `database: "file"`: with `memory` the disk or `DATABASE_PATH` is missing.
6. In portal.pey.mx → Developer → the API key → gear → webhook URL:
   `https://<service>.onrender.com/v1/webhooks/payments`. Save the `whsec_…` it shows as
   `PEY_WEBHOOK_SECRET` and redeploy. Then check `/health`: `"webhook":"ok"` means the deployed
   secret passes the sanity check; `placeholder` or `malformed` also means that secret is not
   usable. Since #340 a real charge is verified with the store's own secret, saved at
   `/alta/pagos/:storeId`, and the store's screen shows the per-store URL to configure in the
   portal (see [Registering the team's real store](#registering-the-teams-real-store)).
7. No external account is needed: the scheduled **Production health** workflow
   (`.github/workflows/uptime.yml`) probes `/health` every 5 minutes and watches the Render logs
   for 5xx responses; see [Monitoring and alerts](#monitoring-and-alerts-77). Add the
   `RENDER_API_KEY` Actions secret for the log watch (`gh secret set RENDER_API_KEY`).

## Registering the team's real store

Since #340 the team's store is not a fixture: it is registered through the product, exactly as a
merchant would, and that exercises the real flow (store creation, role assignment, pey account).
Do this once per deployment that must charge real CoDi; the `demo` store stays simulated. On the
public demo the store is already registered as "Kati" (`kati`); do not register a second one.

1. Deploy the build that includes #340 (migration 23 retires the old `store-katia` row: suspended,
   entry code `katia-archivo`, simulated; its charges and receipts stay in the database as
   evidence). **The store must exist exactly once.** Before registering it, sign in as the platform
   admin, open `/admin` and archive every test or duplicate store (**Archivar tienda**, with a
   reason, #385). On the public demo this is already done: the buyer directory lists only the
   team's live store "Kati" (`kati` — do not archive it) and "Súper Al Tiro Demo" (`demo`); the
   ownerless "Tienda de Katia" (`katia-archivo`) and "Tienda Kati CDMX" (`tienda-kati-cdmx`) are
   archived. An archived store leaves the directory and every list, its entry code opens nothing
   but stays reserved, its pey credentials are deleted and its receipts stay verifiable. A seller
   can do the same for their own stores from `/alta` (**Archivar**), and rename a store there
   (**Editar**) without changing its entry code.
2. Open `/entrar` → **Crear cuenta** and sign up as **Vendedor** with email and password. Sign in
   with Google also creates sellers (ADR-0020); the email + password account is easier to hand to
   the team.
3. Open `/alta`, register the store **"Kati"** with entry code **`kati`** and copy the
   store id from the URL of `/alta/pagos/:storeId` (`/alta/stores` also lists it).
4. Render → the service → Environment → set `LIVE_PAYMENT_STORES` to that store id (comma-separate
   more ids if needed) → redeploy. Until this is set, the store connects in demo mode even with an
   `ACTIVE` account.
5. Open `/alta/pagos/:storeId` and paste the pey API key and its `whsec_…` secret. The screen shows
   the store's webhook URL (`https://<service>.onrender.com/v1/webhooks/payments/<storeId>`); set
   that URL on the key in the pey portal. The old `/v1/webhooks/payments/store-katia` URL belongs
   to the retired `store-katia` row and does not match the new store. On the public demo, connect
   the credentials for the CoDi account provided by the Hackatón (destination `01**5713` in the
   recorded charge); the team's own account (`01**2055`) is the payer.
6. Open `/alta/equipo` and add the reviewer(s), assigning them the store.
7. Charge the demo amount (MXN 0.01 by default; `DEMO_DISCOUNT_CHARGE`) from a buyer account,
   verify the receipt at `/staff`, and record the charge in
   [`docs/evidence/production-test.md`](evidence/production-test.md). Never run test charges
   against another merchant's account: only Kati's connected account (provided by the Hackatón)
   is used.

## Deploying

- Every push to `main`: CI runs, and only if it is green `.github/workflows/deploy.yml`
  calls the Render deploy hook.
- By hand: Actions → **Deploy** → *Run workflow*.
- Render builds with `npm ci && npm run build` and starts `node apps/api/dist/main/server.js`.
- **Which commit is deployed**: Render injects `RENDER_GIT_COMMIT` into every build and runtime and
  `/health` reports it as `build`; nothing is set by hand. `BUILD_SHA` overrides it on a non-Render
  runner. After a deploy, `curl -s https://<service>.onrender.com/health` and compare `build` with
  the commit CI validated (the Deploy workflow prints it).

### What a restart does to open shoppers (#178)

Render stops the instance with `SIGTERM`, then kills it after a grace period. The API handles it
in this order:

1. Stops the reconciliation and maintenance timers.
2. Ends every open checkout SSE stream (`GET /v1/sessions/:id/checkout/events`). Without this,
   `server.close()` would keep waiting for the shopper's stream, the database close would never
   run and the platform would kill the process mid-write. A shopper whose stream ends mid-visit
   reloads the payment screen; the checkout still settles by webhook or reconciliation.
3. Calls `server.close()` (stop accepting new connections).
4. After 5 s, force-closes whatever connection is still open (`closeAllConnections`), closes
   SQLite once and exits `0`.
5. A second `SIGINT`/`SIGTERM` closes everything immediately and exits `1` instead of waiting
   again. An `unhandledRejection` or an `uncaughtException` is logged with its stack and exits `1`
   so Render restarts the instance: a background failure is never swallowed.

**A checkout in flight survives the restart, and stops blocking the shopper.** The SQLite row keeps
saying `requested`; the provider is asked by its id, not from process memory (#290), but the
simulated bank (demo stores) keeps its requests in memory and therefore answers `not-found` after a
restart. Since #295 the reconciliation sweep expires such a checkout on the first run after its
`paymentRequest.expiresAt`, through the same `PaymentSettlement` a webhook uses, which unlocks the
cart so the shopper can retry instead of seeing `409 checkout-in-progress` for up to 7 days. If the
shopper paid at pey just before the deploy and the webhook was lost, the late-payment grace window
still settles the checkout as `paid` and issues its receipt (`expired → paid` is allowed). The same
sweep is fair: it splits its 50 slots between before-deadline and past-deadline checkouts, so a
backlog of orphaned rows from an outage cannot keep new checkouts from being polled.

### Security headers (#179)

The Node service sends `Content-Security-Policy`, `Referrer-Policy`, `Permissions-Policy`,
`Cross-Origin-Opener-Policy`, `x-content-type-options` and (over HTTPS only)
`Strict-Transport-Security` on **every** response, including the static PWA and the SPA fallback.
`docs/ARCHITECTURE.md` records why each CSP allowance exists.

- Do not put a CDN, proxy or static site in front of the service without forwarding these headers;
  they are part of the app's security posture, not a nicety.
- HSTS is emitted only when the request arrives over HTTPS. Render terminates TLS and forwards
  `x-forwarded-proto`, which `trust proxy` (1 hop) reads; if another proxy is added in front,
  raise `trust proxy` accordingly or HSTS silently disappears.
- A new third-party script or inline style must be added to the CSP in
  `apps/api/src/adapters/http/create-http-app.ts` **and** pass the `security-headers` Playwright
  project, which fails on any CSP violation in the real shopper, staff and merchant journeys.
- Check a deploy with `curl -sI https://<service>.onrender.com/health` and
  `curl -sI https://<service>.onrender.com/`.
- **Landing videos are same-origin** (`/media/landing/*`, served from `MEDIA_PATH`): they need no
  CSP allowance and must never be moved to YouTube, a CDN or any other origin (#362). The security
  headers apply to every media response too; keep `e2e/security-headers.spec.ts` at zero violations.

### Landing videos (#362)

The public presentation page (`/`) plays the project videos from the deployment's own disk, never a
third party, so the CSP stays `default-src 'self'` and nothing is fetched from another origin. The
media lives next to the database on the persistent disk:

- `MEDIA_PATH` (the Render blueprint sets `/var/data/media`) is the root. The API serves it under
  `/media` and only these extensions: `.mp4`, `.webm`, `.jpg`, `.jpeg`, `.webp` and `.vtt`.
  Anything else, a dotfile or a path traversal is a `404`; Range requests are on, so seeking does
  not download the whole file. `GET /v1/landing/videos` (public, `cache-control: public,
  max-age=300`) returns the manifest entries whose files exist.
- With `MEDIA_PATH` unset the API answers `[]` and does not mount `/media`; the landing page then
  renders without a videos section.

**Encoding.** Encode for the web before uploading; a phone on a mediocre connection should not
download a raw camera file. The repository script applies the 720p H.264 encode (AAC 128 kbps,
`+faststart`), generates the poster and prints the manifest entry:

```sh
scripts/encode-landing-video.sh al-tiro-master.mp4 al-tiro
```

It writes `al-tiro.mp4` and `al-tiro.jpg` (the poster frame at 3 s by default; a shorter video
uses its first frame) into the current directory and prints the `videos.json` entry to stdout.
Progress and errors go to stderr. The script requires `ffmpeg` with libx264 and rejects an encoded
video over 60 MB. `--title`, `--poster-at` and `--captions` change the entry; `--help` lists the
options. The encode is about 35 to 45 MB for three minutes.

**Disk budget.** The persistent disk is 1 GB and also holds the SQLite database, so keep the media
total under ~400 MB. Delete an old file from the disk when you replace it.

**Publishing a replacement.** The media lives on the disk, not in git, so publishing is three
steps and needs no deploy. Run them in the Render Shell for the service.

1. Upload the encoded files. Put them somewhere the Render Shell can download them, for example
   the assets of a GitHub release, then copy them into the media directory:

   ```sh
   mkdir -p /var/data/media/landing
   cd /var/data/media/landing
   curl -fL -o al-tiro.mp4 '<public URL of al-tiro.mp4>'
   curl -fL -o al-tiro.jpg '<public URL of al-tiro.jpg>'
   curl -fL -o al-tiro.es.vtt '<public URL of al-tiro.es.vtt>'
   ```

   The captions file is generated separately from the voice scripts. When the slug changes, delete
   the old files from `/var/data/media/landing`.

2. Write the manifest. This is the final submission video entry:

   ```json
   [
     {
       "title": "Así funciona Al Tiro",
       "file": "al-tiro.mp4",
       "poster": "al-tiro.jpg",
       "captions": "al-tiro.es.vtt"
     }
   ]
   ```

   The script prints the same entry (without `captions` unless `--captions` is passed). If the
   manifest has other entries, add this object to the array instead of replacing the file.
   `poster` and `captions` are optional. The manifest is validated against
   `packages/contracts/src/schemas/landing.ts`; if it is missing or invalid the API logs **one**
   warning and serves `[]` (never a 500). Entries whose video file is missing are skipped.

3. Verify the service. In the Render dashboard, the service's Environment tab must have
   `MEDIA_PATH=/var/data/media`; `render.yaml` sets it. Without it the API does not mount `/media`,
   answers `[]`, and the landing hides the videos section. If it is missing, set it and let the
   service restart. Then run:

   ```sh
   curl -s https://<service>.onrender.com/v1/landing/videos
   curl -s -o /dev/null -w '%{http_code} %{content_type}\n' \
     -H 'Accept: text/html' https://<service>.onrender.com/media/landing/videos.json
   ```

   The first command lists the new entry. With the files above on the disk it prints:

   ```json
   [{"title":"Así funciona Al Tiro","src":"/media/landing/al-tiro.mp4","poster":"/media/landing/al-tiro.jpg","captions":"/media/landing/al-tiro.es.vtt"}]
   ```

   `captions` is `null` until the VTT file is on the disk. The second command must print `404` with
   an `application/json` content type, for example `404 application/json; charset=utf-8`. A
   `200 text/html` response is the app's HTML, which means `/media` is not mounted because
   `MEDIA_PATH` is missing in the service. The endpoint sends `cache-control: public, max-age=300`,
   so a browser can keep the old list for up to five minutes; the landing page picks up the video
   on a later visit.

**Bandwidth.** The videos are served by the API process: each full view of a 40 MB video is 40 MB
of outbound traffic on the workspace plan. Keep the files short and re-encode rather than upload a
bigger master.

### Dependency updates and supply chain (#192)

- **Dependabot** (`.github/dependabot.yml`) opens grouped PRs every **Monday** (America/Mexico_City):
  one for production npm dependencies, one for development npm dependencies and one for GitHub
  Actions. The npm workspaces share the root lockfile, so a single npm entry covers the whole repo.
  At most five open PRs per ecosystem, assigned to the repository owner, labelled `dependencies`
  (and `ci` for Actions). Every PR runs the normal CI, including tests and the audit gate.
- **Audit gate.** The CI quality job runs `npm audit --audit-level=high` after `npm ci`; a high or
  critical advisory fails the PR. The tree is currently clean (`found 0 vulnerabilities`).
  To triage a finding: run `npm audit` and check whether the package is in the shipped tree
  (`npm audit --omit=dev`) or only in build/test tooling; upgrade or `npm audit fix` in a
  dependency PR. If there is no fixed version and the risk is accepted, add a **dated** exception
  here plus a tracking issue, and keep the gate's `--audit-level=high`. Never hide a finding with
  `--omit=dev` or by disabling the gate.
- **Pinned actions.** Every `uses:` in `.github/workflows` points at a commit SHA with a
  `# vX.Y.Z` comment, so a moving tag cannot change what runs. Dependabot bumps both the SHA and
  the comment; review such a PR as a normal code diff (it should only touch that pin).
- **SBOM.** Every CI **Build** job generates `sbom.cdx.json` (`npm sbom --sbom-format=cyclonedx`,
  CycloneDX 1.5 of the locked dependency graph) and uploads it as the `sbom-cyclonedx` artifact,
  retained 14 days. Download it from the workflow run to answer "which version of a package did a
  given build ship?". The root `package.json` keeps a `version` because `npm sbom` needs one for
  the root package's purl.

## Monitoring and alerts (#77)

The public demo is watched by `.github/workflows/uptime.yml` (Actions → **Production health**):

- **Uptime:** every 5 minutes it probes `https://al-tiro.onrender.com/health` with retries,
  requires `status: "ok"` and `webhook: "ok"`, and keeps the instance warm. A failure opens or
  updates an issue titled `[uptime] Production health check is failing` (with the failing URL and
  the run link) and fails the run, so GitHub notifies the administrators. When the probe recovers,
  the next run comments and closes that issue.
- **Error tracking:** after a healthy probe it queries the Render logs API for `statusCode=5*` in
  the last 10 minutes (requires the `RENDER_API_KEY` Actions secret; the service and workspace ids
  are in the workflow env). Any 5xx opens or updates `[render] 5xx responses in production` and
  fails the run; a clean 10-minute window closes it. The API answering with an empty `logs` array
  is the normal, healthy case.
- **Alert drill:** Actions → **Production health** → *Run workflow* with
  `health_url=https://al-tiro.onrender.com/health-broken` must open the incident and fail the run;
  the next normal run closes it. Last drill: 2026-12-08 — a run with a broken URL opened
  incident #280 and the next healthy run closed it automatically; that same run also executed the
  Render 5xx watch successfully.
- Without `RENDER_API_KEY` the workflow still does the uptime probe; only the 5xx watch is skipped.

## Rolling back

1. Render → service → **Deploys** → the last known-good deploy → **Redeploy**.
2. Or from the API, with a Render account key:
   `POST /v1/services/{serviceId}/rollback` body `{"deployId": "<last-known-good>"}`; then restore
   `main` with a new `POST /v1/services/{serviceId}/deploys` (`{}`).
3. Or `git revert <commit>` and push: CI + deploy do the rest.
4. After a rollback, re-check `/health` (including `webhook: "ok"`) and, if the change touched the
   money path, a $1 charge.

### Rollback drill (2026-12-08)

Executed once through the API:

- **Before:** deploy `dep-dcbk32brjlhs73fsldgg`, build `90c3b89`, `/health` `webhook: ok`.
- **Rolled back** to `dep-dcbi45s9v7es73ci7c40` (build `589f19c`) at 09:20 America/Mexico_City;
  live at 09:21 with `/health` `build=589f19c`, `webhook: ok`.
- **Restored** `main` with a new deploy `dep-dcc20tutlv9c738vej8g` (build `90c3b89`); live at 09:22
  with `/health` `build=90c3b89`, `webhook: ok`.
- Each transition took about a minute. The $1 real charge was not repeated for the drill (no money
  moved during the rollback check).

## Cold start and keeping it warm

Since ADR-0007 the service runs on **Starter**, which does not sleep: no cold start, and the
first request after a quiet period is immediate. The uptime check is still useful to know the
service is down, not to keep it warm. (The free plan slept after ~15 minutes and took 30–60 s
to answer; that is no longer the plan we deploy.)

## Data

The database is a SQLite file on the persistent disk (`/var/data/al-tiro.db`, ADR-0007), so
stores, merchant accounts (passwords are scrypt hashes, never plaintext), opaque merchant
sessions, encrypted payment accounts, carts, checkouts, receipts and audit checks survive
deploys and restarts. Migrations run in order at boot and are additive: rolling the code back to an
older release keeps the data (the older code ignores newer tables and columns).

Constraints that come with it:

- **One instance.** A disk attaches to a single service; SQLite is a single writer. Horizontal
  scaling needs Postgres and the shared event bus (#95).
- **Deploys restart the process.** A checkout in flight settles by its webhook or by
  reconciliation, never by process memory.
- **Shopper purchase data has a retention window (#105).** Sessions and their carts are deleted
  24 h after the session expires, checkouts that never produced a receipt after 7 days, and
  receipts together with their paid checkouts after 12 months (`RETENTION_*`; runbook in
  "Data retention" below). The hourly maintenance sweeps every store's rows in bounded batches
  and logs counts per store, never contents. Inside their windows, receipts, paid checkouts and
  the metrics built from them are untouched.
- **Exit-check evidence has its own window (#85).** The staff panel lists the store's
  differences (receipt id, amount, time, outcome) only inside `AUDIT_EVIDENCE_RETENTION_DAYS`
  (90 by default), and the hourly maintenance deletes checks older than it. It is independent of
  the receipt purge on purpose: the amount survives its receipt. No shopper identifier is stored
  with a check. Do not put real shopper traffic through the demo beyond what the evaluation
  needs, and do not treat the demo as a data store.
- **Metrics windows are capped at 366 days** (`GetMerchantMetrics`), the same floor as the
  receipt retention that #105 implements: `RETENTION_RECEIPT_DAYS` cannot be set below 366,
  because a shorter window would delete receipts the dashboard can still ask for and silently
  truncate the numbers. The
  derived columns from migration 8 (`receipts.issued_at`, `receipts.total_centavos`,
  `checkouts.paid_at`) are copies of values already in the snapshots, so they need no separate
  backup and no analytics store exists to restore.
- **Simulated checkouts are marked in the database (#397).** Migration 26 adds
  `checkouts.simulated` and `receipts.simulated` as derived copies of the immutable snapshot
  flag, default 0 for every existing row. There is no data migration: rows written before the
  feature are real, and a demo-store checkout in flight during the deploy stops settling through
  the demo bank until it expires (no money is involved). The metrics split (a live store's real
  numbers exclude simulated receipts; a demo store's own dashboard counts them) only reads those
  columns, so no historical number changes for a demo store.
- **Disk loss is data loss.** Backups below are the only answer; the secrets master key is part
  of the backup set.

### Upgrade to the one-active-checkout index (migration 13, #174)

Migration 13 adds `checkouts_one_active_per_session`, a partial unique index over
`created`/`requested`/`paid` checkouts, so a session can never be charged twice. A database
written before it can already contain two active checkouts for one session (the check-then-act
race the index closes), so the migration first closes the surplus rows as `failed` with the
reason `superseded by a newer checkout (migration 13)`, then creates the index. Nothing is
deleted: receipts and audit checks are untouched, and reopening the checkout is impossible
once it is `failed` (the shopper retries with a new one).

The cleanup is one-way and runs at boot with the deploy. If you want the pre-upgrade rows for
an investigation, take a portable snapshot first (`npm run db:backup`, see below); after the
first boot with migration 13 the closed checkouts stay closed. No manual step is required after
the deploy: check `/health` and run a MXN 1.00 charge. Rolling the code back keeps the data
(the older code ignores the index, but could recreate duplicates until the fix returns).

### Upgrade to versioned snapshots (migration 15, #175)

Migration 15 adds a `version` column (`INTEGER NOT NULL DEFAULT 0`) to `carts`, `checkouts`,
`sessions`, `receipts` and `merchant_sessions`, and the adapters now write snapshots with their
write version. Existing rows start at `0`, which is exactly what their stored snapshots restore
to, so the upgrade rewrites no data and needs no downtime; rolling the code back keeps the data
(old code ignores the column). No manual step is required after the deploy: check `/health` and
run a MXN 1.00 charge. A stale write is now refused and retried rather than silently
overwriting, so a "payment needs review" line after this deploy is a real provider inconsistency,
not a lost-update artefact.

## Backups and restore

There are two layers, and they answer different failures.

**1. Render's automatic disk snapshots** (included, kept 7 days, encrypted at rest like the
disk): service → **Disks** → snapshot → **Restore**. This is the first answer to a corrupted
disk or a bad write. Restoring loses everything written after the snapshot, so it is a coarse
tool. The page also shows disk usage.

**2. Portable snapshots we control**, for a copy offsite, before a migration, or to move the
data elsewhere:

```bash
# Render → service → Shell. The Shell runs on the instance with the disk; build commands,
# pre-deploy commands and one-off jobs run on separate compute and cannot see it.
cd /opt/render/project/src && npm run db:backup
```

Snapshots land in `/var/data/backups/al-tiro-<timestamp>.db`; the last `BACKUP_KEEP` (14 by
default) are kept. Download one offsite now and then with SCP or Magic Wormhole (Render docs),
together with `SECRETS_MASTER_KEY` (without the key the merchant secrets in the snapshot cannot
be read).

Restore from a portable snapshot:

1. Stop the service (suspend it or scale to zero) so nothing writes during the copy.
2. `cp /var/data/backups/<snapshot>.db /var/data/al-tiro.db` (or `sqlite3 al-tiro.db ".restore ..."`).
3. Start the service and check `/health` (`database: "file"`, `webhook: "ok"`).
4. Run a MXN 1.00 charge and confirm the receipt; the restored data is only as good as the test.
5. Record the restore here with the date: it is only real once it has been executed.

## Merchant secrets (SECRETS_MASTER_KEY)

Every store charges with the pey key and webhook secret its merchant entered (the `demo` fixture has none). Both are
encrypted at rest with `SECRETS_MASTER_KEY` ([ADR-0006](adr/0006-secret-store-encryption.md)) and
stored in SQLite. The key is therefore a deployment prerequisite, not a nice-to-have (#177):

- `ADAPTERS=production` **fails to boot** with one clear line when `SECRETS_MASTER_KEY` is missing
  or malformed. The API never starts production on the in-memory fallback, because a merchant
  could complete the connect step, see "connected", and lose the credentials on the next restart.
- `ADAPTERS=fake` and `ADAPTERS=sandbox` still boot without it and log the existing warning.
  `/health` reports `secrets: "memory"` there; production always reports `"encrypted"`.
- `ConnectPaymentAccount` also refuses (typed `internal-error`, one `error` log line with
  `code: "secrets-not-durable"`) if a production build is ever composed with a non-durable store.
  Nothing is written and the store stays unconnected.

**Before deploying this change**, set the variable in the Render environment (it is already
declared `sync: false` in `render.yaml`, so the Blueprint asks for it on first apply):

1. `openssl rand -base64 32` → keep a copy outside Render.
2. Render → service → **Environment** → `SECRETS_MASTER_KEY` → save (this deploys).
3. Check `/health`: `secrets: "encrypted"` and `database: "file"`.

**Recovery when a store was connected on the in-memory fallback** (its record says connected but
the first charge after a restart answers `internal-error` because the credentials are gone):

1. Confirm `/health` showed `secrets: "memory"` for that deploy (or a rotation removed the master
   key); `grep "Secret"` the logs for `unavailable`/`not-found`.
2. Set `SECRETS_MASTER_KEY` as above and redeploy.
3. In the merchant's console use **Cambiar mis llaves** (rotate) or disconnect and connect again
   with the same pey key; the credentials are encrypted and written under the new key.
4. Run a MXN 1.00 charge and confirm the receipt before telling the merchant the store is live.

## Rotating the secrets master key

Per-store secrets are encrypted with `SECRETS_MASTER_KEY` ([ADR-0006](adr/0006-secret-store-encryption.md)).
Each stored value records the id of the key that encrypted it.

1. Generate a new key (`openssl rand -base64 32`) and keep a copy outside Render.
2. In Render, append the current key to `SECRETS_PREVIOUS_MASTER_KEYS` as `<old id>=<old key>`,
   then set `SECRETS_MASTER_KEY` to the new key and `SECRETS_MASTER_KEY_ID` to a new id
   (e.g. `k2`). Redeploy: old values still decrypt, new writes use the new key.
3. Find the values still under the old key:
   `SELECT ref FROM secret_records WHERE key_id = ?` (bind the old id), and write each one again
   through the `SecretStore` to re-encrypt it. There is no CLI for this step yet.
4. When that query returns no rows, remove the old key from `SECRETS_PREVIOUS_MASTER_KEYS` and
   redeploy. A value left under a removed key reads as `unavailable`.

## Suspension and offboarding (payment-account lifecycle)

Once a merchant's store is connected to their own pey account (#100), its credentials can stop
working. The store is then **suspended**, not silently broken (#101, ADR-0009):

- A charge or a refresh where pey answers 401/403 suspends the account (`key-rejected`). The API
  logs `payment request failed` with `error: "key-rejected"` and
  `merchant payment account suspended`, then degrades the store to `demo`.
- A `bank.account.updated` webhook with `codiStatus: "ERROR"` suspends it (`account-error`). The
  webhook is authenticated with the store's own `whsec_…`; a delivery for an unknown store or
  key is logged (`account webhook for an unregistered payment key`) and answered `204`, so pey
  does not retry it forever. Forged deliveries answer `401 invalid-webhook`.
- While suspended, `POST /v1/sessions/{sessionId}/checkout` answers `store-not-connected` before
  calling pey; the shopper can retry later. `GET …/payment-account` reports `suspendedAt` and
  `suspensionReason` (`key-rejected`, `account-error` or `merchant`). The PWA shows "Cobros en
  pausa" with the reason.

What the merchant does from `/alta/pagos`:

| Cause | Fix |
|---|---|
| `key-rejected` | Create a new key in portal.pey.mx (Developer → key), configure the store's webhook URL for it, and use "Cambiar mis llaves" in `/alta/pagos`. Rotation verifies the new key, clears the suspension and keeps the retired secret alive for the overlap window. |
| `account-error` | Fix the CoDi account in pey (Finanzas). When pey reports `ACTIVE` again the webhook clears the suspension; "Revisar de nuevo" does the same, and only then can the store go back to `live`. |
| `merchant` | Reserved for an explicit merchant pause; reconnecting resumes charging. |

Log lines for the lifecycle, all carrying refs and key ids only, never a secret:
`merchant payment account suspended`, `payment account updated by webhook`,
`account webhook already applied`, `account webhook rejected`, `merchant payment account
disconnected`. The last known state of an account is also readable without logs in
`GET /v1/merchant/stores/{storeId}/payment-account` with the merchant's bearer session.

**Offboarding.** The merchant can drop the account from the PWA ("Dar de baja mi cuenta de
cobro", behind a confirmation) or with
`DELETE /v1/merchant/stores/{storeId}/payment-account` and their merchant bearer. The API
deletes `<secretRef>/api-key`, `<secretRef>/webhook-secret` and
`<secretRef>/webhook-secret.previous` from the secret store, forgets the account (identifiers,
CoDi status and suspension included), returns the store to `demo` and answers `200` with the
empty account DTO. It is idempotent: repeating it is also `200`. Receipts stay verifiable because
their signature is ours, not pey's.

## Rotating a merchant's pey credentials (without losing a payment)

A merchant rotates their key when they suspect a leak, when pey forces it, or on a schedule.
`POST /v1/merchant/stores/{storeId}/payment-account/rotate` is the only rotation path (#109,
[ADR-0010](adr/0010-webhook-secret-rotation.md)); it is **not** a reconnect.

1. Verify the new key with pey and re-read the CoDi status with it. Nothing is written if either
   fails, and a rejected key never replaces a working pair.
2. Copy the current secret to `<secretRef>/webhook-secret.previous`, then store the new
   `api-key` and `webhook-secret`. The order means a crash can only leave a harmless duplicate,
   never lose the secret in-flight deliveries are signed with.
3. Record `webhookSecretRotatedAt` and `previousWebhookSecretRetiredAt`; the DTO reports the
   deadline as `retiredAt + WEBHOOK_SECRET_OVERLAP_MS` (24 h by default). Rotating resumes a
   `key-rejected` suspension (the new key is the fix) and goes back to `live` only on an `ACTIVE`
   CoDi account.
4. Deliveries signed with the retired secret are accepted until the deadline and logged as
   `webhook verified with the previous webhook secret` / `account webhook verified with the
   previous webhook secret` (ids and refs only, never the secret). After the deadline they are
   `401 invalid-webhook`.
5. `CleanupRetiredWebhookSecrets` runs at boot and hourly: it deletes
   `<secretRef>/webhook-secret.previous` and clears the retirement instant, logging
   `retired webhook secret deleted` with the store and ref. It is idempotent, so a missed run is
   repaired by the next one.

Operational notes:

- The merchant must paste the **same per-store webhook URL** into pey for the new key: pey
  configures the URL per key, and the retired key's `apiKeyId` no longer routes to the store.
  The rotation screen shows this before submitting.
- A second rotation inside the window replaces the previous slot; the screen always shows the
  deadline of the secret currently retired.
- A crash between the copy and the store save leaves an unreferenced
  `webhook-secret.previous` with no retirement timestamp: it is never verified (the account has
  no window open), the next successful rotation overwrites it, and the hourly maintenance run
  deletes it as an orphan (#114).
- `WEBHOOK_SECRET_OVERLAP_MS=0` disables the overlap (only the current secret is accepted); the
  screen then shows no deadline and in-flight deliveries settle only by reconciliation.

## Money-path counters (#187)

`/health` reports a `counters` object: process-local counts only (no amounts, ids, phone numbers or
tokens), reset on restart. Read it when a report is about payments:

| Counter | Incremented when | A rise usually means |
|---|---|---|
| `checkoutsCreated` | a checkout was saved after locking the cart | demand; compare with `chargesRequested` |
| `chargesRequested` | the provider accepted the CoDi payment request | charges actually requested at pey |
| `webhooksAccepted` | an authentic delivery changed a checkout | settlement is progressing |
| `webhooksDuplicate` | an identical delivery/outcome arrived again | idempotency working; the provider is retrying |
| `webhooksRejected` | signature/store check failed | wrong `PEY_WEBHOOK_SECRET`, a forged delivery, or a key without a store |
| `webhooksIgnored` | authentic, but names no checkout of this deployment (or an unsupported event) | the webhook points at the wrong URL/store/deployment |
| `settlementsNeedsReview` | the provider reported an outcome the checkout state rejects (e.g. a different amount) | a human must reconcile the payment (#180) |
| `reconciliationsRun` / `reconciliationsFailed` | every reconciliation sweep started / one that threw | failed rising means the database or the provider is failing; the next sweep retries |

`checkoutsCreated - chargesRequested` is the number of checkouts whose provider call failed (the
cart was unlocked, the shopper can retry). Because the counters reset with the process, compare them
with `startedAt` before calling a zero a data loss.

## Scheduled jobs and leases (#221)

Two jobs tick in the API process: payment reconciliation every 15 s (`reconcile-payments`) and the
hourly maintenance run (`maintenance`, which includes retention and global-invoice stamping). Each
tick first acquires a row in the `job_leases` table; the instance that wins runs the job, releases
it when done, and every other instance reports a skip and calls nothing. `/health` shows both
halves:

- `instanceId`: this process's id, generated once at boot. It is also the owner id the jobs write
  into their lease, so a run can be attributed to exactly one process.
- `jobs`: one entry per job with its **last tick** — `job`, `outcome` (`ran`, `failed` or
  `skipped`), `instanceId`, `startedAt`/`finishedAt`, `durationMs` and a short `detail` message
  (sanitized; never a stack trace). The array is present and empty (`[]`) until a job first ticks.

| `outcome` | Meaning | Typical cause |
|---|---|---|
| `ran` | This instance held the lease and the work completed | normal |
| `failed` | The work threw (or the lease could not be acquired); the next tick retries | provider or database failing; see `detail` |
| `skipped` | Another instance held a live lease, so this tick ran nothing | expected whenever more than one instance is up |

**Leases are coordination hints, not guarantees.** A lease keeps two healthy instances from
running the same job at the same time; it cannot stop a paused process from finishing work after
its lease expired, so the work itself must stay idempotent (it is: reconciliation re-reads the
checkout, retention deletes by cutoff, global invoices are keyed per store and period). The TTLs
are chosen above the longest expected run, so a live instance never loses its lease mid-run, and
short enough that a crashed instance is replaced soon:

| Job | Interval | Lease TTL | Why |
|---|---|---|---|
| `reconcile-payments` | 15 s | 60 s | a sweep is bounded at 50 provider calls (#176); 60 s covers a slow provider, and a crashed instance is replaced within about four intervals |
| `maintenance` | 1 h | 30 min | retention batches, the 7-period invoice lookback and the 3-outage PAC circuit breaker bound a run well below 30 min, so a takeover happens within the hour |

The **boot run of maintenance also goes through the lease**, so a rolling restart cannot double the
sweep. Tasks left in `job_leases` are harmless: they are only taken when expired, and a run that
finishes late releases its own row (a release by a different owner is a no-op).

The deployment is still **pinned to one API instance** (`render.yaml` keeps the replica count at
one) until the remaining ADR-0017 phases land — Postgres persistence and the shared realtime bus.
The leases and the DB-backed webhook identity make jobs and payment settlement safe under the
planned multi-instance topology; they do not by themselves make the deployment scale.

## Scheduled maintenance

`server.ts` runs `RunMaintenance` once at boot and then hourly (unref'd interval, cleared on
SIGINT/SIGTERM), as the `maintenance` job under a `JobLease` (#221): with more than one instance
only the lease owner runs it, and `/health.jobs` shows the others as `skipped`. One run does, in
order:

1. **Retired webhook secrets** (#109): deletes `<secretRef>/webhook-secret.previous` when the
   overlap window closed, and clears the retirement instant.
2. **List the stores once**, then **orphan retired secrets** (#114): for every connected account
   without a retirement instant, probes that single ref and deletes it when present (a rotation
   that crashed between the copy and the save).
3. **Long-suspended stores** (#115): one `error` line per store and run when
   `suspendedAt` is older than `SUSPENDED_ALERT_AFTER_MS` (24 h by default, `0` disables).
4. **Shopper purchase data** (#105) and **completed provider delivery identities** (#283):
   deletes each store's expired sessions and carts, unpaid checkouts, old receipts (with their paid
   checkouts) and completed `provider_events` rows in bounded batches. See "Data retention" below
   for the windows and the safety rules.
5. **Expired sessions** (#113): `DELETE FROM merchant_sessions WHERE expires_at <= now`.
6. **Expired authentication attempts** (#113): deletes `auth_throttle` rows whose window closed.
   A valid session keeps working across a run; expiry is enforced on authentication anyway.
7. **Exit-check evidence** (#85): deletes `audit_checks` rows older than
   `AUDIT_EVIDENCE_RETENTION_DAYS` (90 days by default). The receipt id, amount and time of a
   difference stay readable for the staff panel inside the window and stop existing outside it;
   nothing about a shopper is stored, only the receipt reference.
8. **Global invoices** (#125, only when a PAC is configured): for every store in mode "Al Tiro
   invoices", stamps the global CFDI to the general public for each of the last 7 closed daily
   periods (in each store's time zone, Mexico City by default, #146) that still owes one, and retries unfinished ones. Idempotent per
   `(store, period)`: a lease keeps two instances off the same period and the PAC call reuses
   `invoiceId = global:<periodKey>`. Once a draft reached the PAC without a stamp, its receipts
   are frozen (`frozenReceiptIds`): every retry sends exactly what that call sent. After 3 outage answers in one run it stops
   calling the PAC (the rest are recorded as owed and retried next hour). The boot run starts after
   `listen`, so a PAC outage never delays startup, and runs never overlap on one instance.

Counts are aggregated in one `maintenance run finished` info line (only when something happened):
`retiredSecretsDeleted`, `orphanSecretsDeleted`, `merchantSessionsDeleted`, `throttleRowsDeleted`,
`auditChecksDeleted`, `shoppingSessionsDeleted`, `shoppingCartsDeleted`, `unpaidCheckoutsDeleted`,
`receiptsDeleted`, `providerEventsDeleted`, `longSuspendedStores`, `globalInvoicesStamped`,
`globalInvoicesAtRisk`. Each
step is isolated: an unavailable secret store or a failing repository logs `… will retry` and the
rest of the run continues. Every step is idempotent and safe with more than one instance; a missed
run is repaired by the next one.

### Data retention (#105)

The demo database lives on a persistent disk ([ADR-0007](adr/0007-persistent-demo-database.md)), so
without a sweep every visit, basket and purchase would be kept forever. `RunMaintenance` deletes
shopper purchase data after these windows:

| Data | Window | Variable | Default |
|---|---|---|---|
| Shopping sessions and their carts | 24 h after the session expires | `RETENTION_SESSION_CART_HOURS` | `24` |
| Checkouts that never produced a receipt | 7 days after creation | `RETENTION_UNPAID_CHECKOUT_DAYS` | `7` |
| Receipts and their paid checkouts | 366 days after issue (the dashboard's largest window) | `RETENTION_RECEIPT_DAYS` | `366` |
| Completed `provider_events` delivery identities | 7 days after the claim (fixed in code, #283) | `RETENTION_PROVIDER_EVENT_DAYS` | `7` |

Rules the sweep follows, and why:

- **Store-scoped.** It lists the stores from the store repository and calls each store's scoped
  delete, so one store's purge can never touch another store's rows. A store with no row in
  `stores` is not visited; removing a store and its rows is offboarding (#101), not this sweep.
- **Bounded batches.** Every delete removes at most 500 rows per call (a catch-up runs 500, then
  500, … until a short batch). SQLite has one writer, so this keeps a large purge from blocking
  payments for long. A run that hits the 1,000-batch cap finishes next hour instead of stalling.
- **A receipt and its paid checkout leave together.** The receipt sweep deletes both in one
  adapter transaction, never one without the other. The unpaid-checkout sweep skips any checkout
  referenced by a receipt, so it can never orphan one. Deletion is retention hygiene only:
  nothing in the money path reads an old receipt or checkout.
- **Webhook delivery identities expire too (#283).** `provider_events` exists only so a replayed
  webhook is a no-op; a completed row is deleted after `RETENTION_PROVIDER_EVENT_DAYS` (7 days,
  fixed in code because it follows the provider's retry horizon, not an operator decision). The
  sweep is store-scoped and batched like the shopper data, and it **never** deletes a `processing`
  claim, whatever its age: an expired one is reusable by a provider retry and a live one may still
  be settling a payment. There is no shopper data in these rows, only opaque ids.
- **Carts are dated by their session.** A cart is removed only after the session that owns it
  expired, and carts are swept first so the session row still dates them. A `paid` checkout is
  never swept as "unpaid": money evidence is not deleted by the 7-day window.
- **Idempotent and logged.** A second run deletes nothing. Counts are logged per store
  (`shopper data retention sweep`, with `storeId` and the four counts) and aggregated in the
  `maintenance run finished` line; no row contents, receipt ids or shopper data are logged.
- **Not covered here.** `audit_checks` keeps its own window (#85). Merchant secrets are deleted
  only when the store is offboarded (#101); retention never touches `secret_records`.

**Backups inherit the policy.** A snapshot is a copy of the database and must not outlive the
data it contains: the portable snapshots kept by `npm run db:backup` are pruned to the last
`BACKUP_KEEP` (14 by default, taken at most daily, so ≤ 14 days), and Render's automatic disk
snapshots are kept 7 days. Never keep a copy of the database offsite longer than the receipt
window; if a snapshot is archived for an incident, it is subject to the same deletion duty as the
live database.

## Payment reconciliation

`ReconcilePayments` is the safety net for late or lost payment webhooks: every 15 s it asks the
provider about the checkouts that have been waiting more than 20 s (and about expired checkouts
inside the 30 min late-payment grace window), applying the same settlement a webhook would. Two
properties keep it from becoming the outage (#176):

- **No overlap.** `server.ts` schedules it with `startRecurring`: a tick that starts while the
  previous sweep is still running is ignored, so a slow provider never doubles the number of
  provider calls. Each tick also takes the job's `JobLease` (#221), so a second API instance skips
  instead of polling the provider too. The same guard and lease protect the hourly maintenance run.
- **Bounded, fair sweeps.** One sweep polls at most 50 checkouts. Since #295 it splits those slots
  between the candidates whose deadline has not passed and the ones past it, `Math.ceil(50 / 2)`
  each, and hands the unused capacity to the other group. Both lists are oldest-first, and the
  split reads only the persisted queue and the clock (no per-process state), so a deep backlog of
  past-deadline rows cannot starve a new checkout of its poll. A backlog still drains over several
  runs; a permanently pending checkout is re-polled, but each run stays short.
- **Stranded requests expire.** A checkout left `requested` across a restart (or by a store whose
  credentials changed or were suspended) used to stay `requested` forever, holding its cart locked
  (a retry answers `409 checkout-in-progress`) until the 7-day retention purge. Once its
  `paymentRequest.expiresAt` has passed and the provider answers `not-found` — or the store
  resolves no gateway at all — the sweep applies the same `expired` settlement a pending snapshot
  would, which unlocks the cart. Before the deadline the sweep keeps retrying and changes nothing.
  `expired → paid` is still allowed, so a payment that did move at pey settles later inside the
  late-payment grace window. A stranded checkout expires on the first sweep after its deadline; a
  backlog of them drains at half a run per sweep.

One `reconciliation run finished` info line per sweep carries `checked`, `applied`,
`needsReview`, `failed` and `durationMs` (counts and timing only, never checkout contents). An
applied stranded expiry also logs `requested checkout expired by reconciliation` with the
`checkoutId`, `paymentRequestId` and `reason` (`not-found` or `provider-unavailable`). A
sustained `failed` count means the provider is unreachable; a non-zero `needsReview` means the
provider reported an outcome a checkout state cannot accept and a human must look.

### What to do when `store suspended for too long` fires

1. Read `suspensionReason`: `key-rejected` means pey refused the key; `account-error` means the
   CoDi account is in `ERROR`; `merchant` is a pause the merchant chose.
2. Check the store in `GET /v1/merchant/stores/{storeId}/payment-account` (merchant bearer) or the
   Render logs for the `merchant payment account suspended` line and pey's `requestId`.
3. Contact the merchant: for `key-rejected` they create a new key and use "Cambiar mis llaves";
   for `account-error` they fix the CLABE/account data in pey and press "Revisar de nuevo".
4. Confirm the store is back to `live` (or deliberately `demo`) and that a test charge settles.
   A store that stays suspended keeps selling only simulated payments: shoppers leave without
   money moving, so this is the alert that matters most after the credentials are live.

A store's time zone (#146) is locked once it has a global invoice: the API answers
`invoicing-time-zone-locked`. Do not change `invoicing.timeZone` by hand in the database. A switch
outside a clean period boundary leaves sales uninvoiced or invoiced twice. The supported procedure
is tracked in #153.

### Individual CFDI reissue is not available

A sale that is already in a stamped global invoice cannot be invoiced individually in this build:
nominative invoicing (#124) is not implemented, and a global invoice must not be reissued without a
nominative CFDI to replace it. There is no route, job or support procedure for it; the design is
recorded in [ADR-0016](adr/0016-cfdi-invoicing-through-a-pac.md) for when #124 lands. Never cancel
or re-stamp a global invoice by hand.

### What to do when `global invoice at risk of missing its deadline` fires

A store's global CFDI for a period is still not stamped 6 hours before the deadline (period end +
24 h, rule 2.7.1.21), or the deadline has passed (`deadlinePassed: true`). The fine for not issuing
it is MXN 22,300 to 127,530 per omission (#120), so act on it the same day.

1. Read `reason`:
   - `provider-unavailable` / `timeout` / `circuit-open`: the PAC is down or slow (`circuit-open`:
     the run stopped calling it after 3 outage answers). Check the provider status page; the job
     retries every hour on its own. **Do not stamp the period anywhere else** while the job retries:
     after a timeout the PAC may already hold it, and the next run would stamp a second CFDI.
   - `internal`: our code or database failed (see the `global invoice attempt failed` line just
     before). Fix the cause; the period stays on the retry list.
   - `invalid-draft`: our own draft failed the port's checks. A bug on our side: fix and deploy.
   - `missing-tax-data`: some products sold in the period have no confirmed tax data. The
     `global invoice blocked until someone acts` warning says how many. The merchant confirms
     the data (#135); the next run stamps it.
   - `certificate-missing` / `certificate-not-yet-valid` / `certificate-expired` /
     `issuer-not-registered`: the store has no valid CSD with the PAC. The merchant uploads a valid `.cer`/`.key` in the invoicing setup (#122).
   - `provider-rejected`: the PAC refused the CFDI. Check the provider's dashboard for the reason;
     this usually needs a code fix or a merchant data fix, not a retry.
2. Confirm in the next `maintenance run finished` line (`globalInvoicesStamped`) or with the
   record (`global_invoices` table, `status = 'stamped'`, `uuid` set).
3. If the deadline passed, the CFDI is still stamped late (better than never); the merchant's
   accountant decides about the late-filing consequences.

The job only looks back 7 periods. A store that switches to "Al Tiro invoices" after invoicing in
another system could get a global invoice for days already covered elsewhere; until the console
lets the merchant pick a start date (#139), switch modes right after a period closes and check the
first records.

## Authentication abuse (rate limits)

Anonymous credential endpoints are rate limited in the application layer (#110; policy in
`apps/api/src/application/services/auth-throttle.ts`). Fixed windows: the first failure opens the
window, later failures count inside it and do not extend it.

| Route | Bucket | Limit |
|---|---|---|
| `POST /v1/merchant/sessions` | per email identity | 5 failures / 15 min |
| `POST /v1/merchant/sessions` | per client IP | 20 failures / 15 min |
| `POST /v1/merchant/accounts` | per client IP | 5 accepted requests / 60 min |
| `POST /v1/sessions` | per client IP, burst | 10 creations / 1 min |
| `POST /v1/sessions` | per client IP, sustained | 120 creations / 1 h |

A blocked request answers `429` with `{"error":{"code":"rate-limited",…}}` and a `Retry-After`
header in whole seconds; the body is identical for a known and an unknown account. A successful
merchant sign-in clears that email's bucket; a successful staff sign-in clears that store code's
bucket. IP buckets keep counting failures on purpose.

The shopper session start is anonymous and writes a session plus its cart, so it is counted **per
created session** and only after the store code is accepted (a bad code writes nothing and does not
spend the budget). Real shoppers start one session per visit; a family entering together, or a
reviewer testing several stores in a minute, stays under the burst limit.

The defaults are the policy; `AUTH_THROTTLE_*_MAX` environment variables override one bucket's
limit (never the window) for load tests, and the E2E suite raises them because its workers share
one client IP. Keep them unset in production.

Storage and privacy: `auth_throttle` (migration 10) keeps a row per bucket with the failure count
and the window end. Email and store-code keys are **SHA-256 digests**, never plaintext; IP keys
contain the client address (required to bucket per client). No identifier or IP is logged: the
only line is `auth rate limited` with `kind` and `retryAfterSeconds`. Rows expire with the window
and are deleted by the hourly maintenance job (#113).

Operating it:

- A wave of `auth rate limited` lines from one `kind` is what an online guessing attempt looks
  like; identity buckets stop the account being guessed, IP buckets stop one host spreading
  guesses. Both are per bucket, so the legitimate owner is only affected while the window lasts.
- False positive (shared office/CGNAT IP, or a merchant who forgot their password): wait for the
  window (≤ 15 min, or ≤ 60 min for sign-up) or send the merchant to password reset once it
  exists (#112). There is no admin unlock endpoint.
- Emergency reset of every counter: `DELETE FROM auth_throttle;` on the database. It is **not**
  selective (you cannot reverse a SHA-256 without the email), it lets every current attack through
  once, and rows rebuild on the next attempts. Prefer waiting.
- `/health` does not report the limiter; a blocked request is observable in the logs and in the
  `429` answer. The counters are in SQLite, so restarting the service does not clear them.
- Not covered here, on purpose: email verification (#111) and password reset (#112) for
  password-only accounts. The session cookie already moved out of `localStorage` (#116,
  [ADR-0011](adr/0011-merchant-session-cookie.md)). Rate limits make guessing expensive; they do not
  prove who owns an email.

## Merchant sessions (HttpOnly cookie)

The merchant session travels in an **HttpOnly cookie** (`al_tiro_merchant`), not in
`localStorage` (#116, [ADR-0011](adr/0011-merchant-session-cookie.md)). Attributes:
`HttpOnly; SameSite=Lax; Path=/; Max-Age=<12 h TTL>`, plus `Secure` whenever the request reached
the API over HTTPS (Render terminates TLS; `/health` is served over HTTPS there). API clients keep
using `Authorization: Bearer <token>`; the explicit bearer wins over the cookie.

- **Mutaciones con cookie** need `x-al-tiro-csrf: 1`; without it they answer `403 forbidden`. The
  PWA sends it on every merchant call; curl/API clients that use the cookie must add it.
- **Sign-out** is `POST /v1/merchant/sessions/sign-out`: revokes the session row and clears the
  cookie, idempotent even with no session. The `/alta`, `/entrar`, staff and app-menu flows clear
  the account hint, the device's store record, a reviewer's staff hint, the open visit and any
  queued scan, so the next person on the phone starts clean (#195).
- **Primer inicio de sesión tras este despliegue**: the browser still has the old token in
  `localStorage`, which is no longer used; the store drops it and the first API call answers `401`,
  so the merchant signs in once. Nothing to clean up by hand.
- **Cookie atascada** (a merchant says "no me deja entrar" while another device works): have them
  press "Cerrar sesión" (it clears the cookie), or clear site data for the origin; the server-side
  session expires on its own in 12 h. There is no cookie admin endpoint.
- **If the PWA is ever served from another origin**, this setup needs
  `Access-Control-Allow-Credentials: true` with the exact origin and the CSRF header allowed; today
  production, dev and E2E are same-origin (Vite proxies `/v1`).
- **Offline sign-out**: the PWA clears local state and calls the API best-effort; if the network is
  down the cookie may survive until its expiry, but the device shows the sign-in screen and the
  next sign-in overwrites it.
- Staff access is **not** a separate credential: `/v1/staff/*` authenticates the signed-in
  account's session (cookie in the browser, account bearer token for API clients), and signing the
  account out revokes it like any other (ADR-0022).

## Archiving stores (#385)

- **Seller:** `/alta` → a store's **Editar** (name and branch; the entry code and QR never change)
  or **Archivar** (optional reason). API: `PATCH /v1/merchant/stores/{storeId}`,
  `POST /v1/merchant/stores/{storeId}/archive`.
- **Platform admin:** `/admin` → **Archivar tienda** with a required reason (3–200 characters),
  for test, duplicate or abandoned stores. API: `POST /v1/admin/stores/{storeId}/archive`. It is
  the admin role's only write; the seeded demonstration store offers no archive button.
- **What archiving does:** deletes the store's pey credentials first (same order as
  disconnecting), forgets the account, returns it to demo mode and records who, when and why.
  The store leaves the buyer directory, the seller's lists, reviewer assignments and the staff
  stores; `POST /v1/sessions` with its entry code answers `store-not-found`. The entry code stays
  reserved, and receipts, checkouts and metrics stay in the database. Idempotent: archiving twice
  keeps the first record. There is no unarchive in the product; restoring one is a database task.

## Seller self-service: what a seller can do without us

A seller never needs an operator for the normal lifecycle (#387). Every step lives on the seller
screens at `/alta` and `/panel`; `e2e/seller-lifecycle.spec.ts` runs the same sequence on a phone
with the fake adapters, from a fresh sign-up to an archived store.

| Step | Seller screen | What happens |
|---|---|---|
| Register a store | `/alta` → **Crear mi tienda** | Gets the entry code and QR; the store appears in the buyer directory (`GET /v1/stores/directory`) and `/s/<code>` opens the scanner. |
| Rename it | `/alta` → **Editar `<name>`** | Sheet **Editar tienda**; the name and branch change, the entry code and QR do not. |
| Load the catalog | `/panel/productos` → **Escribir código** | Add a unit product by barcode and price, reprice or rename it on the same sheet, or **Quitar del catálogo** behind a confirmation. |
| Manage review staff | `/alta/equipo` | **Agregar revisor** creates the account with a temporary password and assigned stores; **Quitar acceso** closes it and keeps its audit history. |
| Connect collections | `/alta/pagos/<storeId>` | Paste the merchant's own key and webhook secret and **Probar la conexión**. In the hackathon demo mode the keys are neither sent to pey nor stored; **Dar de baja mi cuenta de cobro** returns the store to the connect form. |
| Sell and see the sale | Buyer `/s/<code>` → `/panel` | The shopper pays with the simulated bank; the seller's dashboard shows the sale without asking support for numbers. |
| Archive it | `/alta` → **Archivar `<name>`** | The store leaves the directory, its QR shows "No encontramos esta tienda" and its sales and receipts stay in the database. |

The only things the seller still cannot do from the app are the tasks listed in
[Archiving stores](#archiving-stores-385) (there is no unarchive) and the platform-admin actions in
[Platform admin account](#platform-admin-account-359).

## Platform admin account (#359)

The platform has **one** admin, `admin@al-tiro.mx` ([ADR-0026](adr/0026-one-platform-admin.md)).
Nobody can choose the admin role at sign-up, no environment variable names it and the demo seed
never creates it on a deployment: an operator runs the admin command once, in the Render shell
(service → **Shell**):

```bash
node apps/api/dist/main/admin-cli.js admin@al-tiro.mx
```

It reads `DATABASE_PATH` from the service environment, asks for the password twice without echoing
it (at least 12 characters) and prints `Admin account created…` or `Password reset…`. For the
hackathon the password is the published demo one, **`al-tiro-demo`**, so the judges sign in with
it. Run the same command again to change the password; it closes the admin's open sessions.
Locally: `npm run admin:provision -- <email>` with `DATABASE_PATH` pointing at your database file.

The command refuses, and changes nothing, when the email belongs to a buyer, seller or reviewer (a
role is never converted) or when another admin exists.

Because the password is public, `/admin` shows real accounts **masked**: first name and surname
initial, and the email as `v•••@example.com`, in the store overview (`GET /v1/admin/overview`,
#300) and in the account directory (`GET /v1/admin/accounts`, #344). Only the fictional demo
accounts appear in full.

## Staff access (reviewer and seller accounts, ADR-0022, ADR-0025)

The counter has no separate credential. A reviewer or a seller signs in at `/entrar` like every
other role; a reviewer's store assignments (`reviewer_store_assignments`, #336) or a seller's
ownership of its stores (#337) decide which stores the staff calls may read and write.

- **Authentication**: `POST /v1/merchant/sessions` returns the session token for API clients; the
  PWA uses the HttpOnly cookie. `/v1/staff/*` accepts either one and never a store code, PIN or
  staff bearer token: those were removed by ADR-0022.
- **Store scope**: the reviewer's assignments, or every store the seller owns (#337). The receipt's
  signed claims pick the store of a scan, and a receipt from a store the account may not verify
  answers `other-store` without details. Store-scoped reads (`/v1/staff/checks`,
  `/v1/staff/checks/recent`, `/v1/staff/payments/needs-review`, `/v1/staff/receipts/{id}`) accept
  `?storeId=`: when the account has one store it may be omitted; with several it is required
  (`400 store-required`); a store the account may not verify answers `403 forbidden`. A buyer or
  admin account answers `401 unauthorized` on the staff routes, never a staff screen.
- **Sellers verify at their own stores (#337)**: a seller needs no reviewer account. Its staff
  session lists every store whose `merchantId` is that seller, suspended stores included, so a
  store suspended after the payment can still check its shopper out. The store-scope rules above
  are the same: one store may omit `?storeId=`, several require it, and a store the seller does
  not own is `403` (`other-store` for a scan).
- **Removal**: the seller's `DELETE /v1/merchant/staff/{reviewerId}` disables the account, clears
  its assignments and deletes its sessions, so the reviewer's next staff request is `401`.
- **Revocation**: signing the account out (`POST /v1/merchant/sessions/sign-out`) revokes its
  session; a role or assignment change takes effect on the next request because the role and the
  assignments are re-read from storage.
- **Audit trail**: every check stores the store, the outcome and the **account id of whoever
  verified** (reviewer or seller; `audit_checks.reviewer_account_id`, migration 20), so support can
  identify who verified a receipt without a second credential. The historical `staff_token_id`
  stays `NULL` for every new check; the retired token tables remain in the migration history only
  and nothing reads or writes them.

### Sellers create their reviewers (#336)

There is no operator list anymore. The seller signs in at `/alta` and manages its review staff
through the merchant API:

- `GET /v1/merchant/staff` lists the active reviewers with their assigned stores and the checks
  each recorded inside the audit window.
- `POST /v1/merchant/staff` creates a reviewer with a name, email, temporary password and zero or
  more of the seller's stores (an empty list is valid; that reviewer cannot verify anything yet).
- `PUT /v1/merchant/staff/{reviewerId}/stores` replaces the reviewer's assignment in this
  seller's stores; assignments to stores the seller does not own are left untouched.
- `DELETE /v1/merchant/staff/{reviewerId}` removes the reviewer: the account is disabled (the
  audit history stays readable), assignments are cleared and sessions end.

Every store id must belong to the signed-in seller; another seller's store answers
`404 store-not-found`, exactly like an unknown one. The temporary password is hashed with the
sign-up hasher, is never logged or returned, and is held to the sign-up minimum
(`MIN_MERCHANT_PASSWORD_LENGTH`). The reviewer then signs in at `/entrar`; `/staff` verifies the
receipts of every assigned store and refuses any other store with `other-store`.

**The old `OPERATOR_REVIEWERS` / `OPERATOR_REVIEWER_PASSWORD` are retired.** A deployment that
still carries either variable logs one warning at boot (`OPERATOR_REVIEWERS is no longer read;
sellers manage reviewers at /alta`) and keeps booting, so a running Render service is never taken
down by the renaming. Accounts the old provisioning created keep working: migration 22 copied
their legacy `storeId` into an assignment, with `employerId` left `null`.

The demo seed still publishes `revisor@al-tiro.mx` (password `al-tiro-demo`): it is staff of the
demo seller and verifies `store-demo` through one assignment.

## Sign in with Google (optional, #117)

Merchants can create/sign in with a Google account; Google's ID token proves the email, so no email
is sent ([ADR-0012](adr/0012-google-sign-in.md)). The feature is off unless a client id is
configured, and email + password keeps working either way.

Setup (once):

1. Google Cloud Console → create/choose a project → **APIs & Services → OAuth consent screen**:
   External, app name "Al Tiro", support email, the non-sensitive `email` and `profile` scopes.
   Publish it when judges/merchants outside the team must use it; in **Testing** mode only the
   listed test users can sign in. Google only enables **Publish app** once **Branding** has an
   app home page and a privacy policy URL: use `https://al-tiro.onrender.com/` and
   `https://al-tiro.onrender.com/privacidad` (the public notice, #118), with `al-tiro.onrender.com`
   as authorized domain (`onrender.com` is a public suffix, so the full host is the domain).
2. **Credentials → Create credentials → OAuth client ID → Web application**, with authorized
   JavaScript origins `https://al-tiro.onrender.com`, `http://localhost:5173` and
   `http://localhost:4173`. No redirect URI and no client secret are needed for the ID-token flow.
3. Render → `al-tiro` → Environment: set **`GOOGLE_CLIENT_ID`** (API, runtime) and
   **`VITE_GOOGLE_CLIENT_ID`** (same value; the PWA inlines it at build time) and redeploy. Both are
   public values, not secrets.
4. Open `/entrar` (the old `/alta/acceso` alias redirects there): the "Continuar con Google" button
   appears above the email form.

Verify: sign in with a Google account → lands on `/alta`; the account appears with its verified
email. A password account with the **same email** keeps working and gets the Google identity linked
(sign in with both methods). A wrong/expired token answers `401`; a missing client id or an
unreachable Google JWKS answers `503 identity-provider-unavailable`.

Failure modes and what they mean:

| Symptom | Cause |
|---|---|
| No Google button | `VITE_GOOGLE_CLIENT_ID` was not set during the PWA build; set it in Render and redeploy |
| Giant Google logo followed by the label twice | The API's CSP blocked Google's inline fallback styles. Fixed by #274 (ADR-0018): keep `'unsafe-inline'` in `style-src` and do not add a nonce/hash there without accounting for GIS |
| `[GSI_LOGGER] The given origin is not allowed for the given client ID` plus a 400 on `/gsi/button` | Check `Referrer-Policy` first: GIS needs the Referer to associate the iframe with the page and rejects it under `no-referrer` (#276). If the policy is right, the origin is missing from the OAuth client's **authorized JavaScript origins** (scheme and port count, so the demo URL and each local port must be listed) or `VITE_GOOGLE_CLIENT_ID` belongs to another client |
| The Google popup opens but the app never receives the credential | `Cross-Origin-Opener-Policy` must be `same-origin-allow-popups`; `same-origin` severs `window.opener` and the popup cannot post the ID token back (#276). FedCM is unavailable, so the popup path is the one that must work |
| `503 identity-provider-unavailable` | `GOOGLE_CLIENT_ID` missing on the API, or Google's JWKS is unreachable |
| `401` with a valid-looking Google login | client id mismatch between the PWA build and `GOOGLE_CLIENT_ID`, expired token, or `email_verified` false |
| "Acceso bloqueado"/consent error in Google | consent screen still in Testing (the account is not a test user) or the app was not published |
| `429 rate-limited` | per-IP bucket for the Google endpoint (20 / 15 min default, `AUTH_THROTTLE_GOOGLE_SIGN_IN_IP_MAX`) |

Changing the client id later: update both variables and redeploy. Google's `sub` is client-scoped, so
signing in with the new client id finds the account by its verified email and links the new identity;
no merchant is duplicated.

No email provider is involved in this flow. For password-only accounts, email verification (#111)
and password reset (#112) stay open; the 2026-12-03 decision is to use a **verified sender identity**
(Brevo/SendGrid, no custom domain) when those are implemented, not a domain.

## Payments needing review (unreconciled settlements, #180)

`PaymentSettlement` is the only path that marks a checkout paid and issues its receipt. When the
provider reports an outcome the checkout cannot accept — a different amount, an impossible
transition, a duplicate delivery for another amount — the money may already have moved at pey
while Al Tiro has no receipt and staff sees "not paid". Since #180 that is a first-class signal,
not one warn line:

- The checkout snapshot keeps a small `needsReview` mark (`reason`, `outcome`, `recordedAt`); old
  snapshots and normal checkouts stay `null` (migration 14 adds only a `needs_review_at` column and
  its index).
- The API logs **one `error`** with `message: "payment needs review"` and
  `code: "payment-needs-review"`, plus `storeId`, `checkoutId`, `paymentRequestId`, `outcome`
  (what pey reported), `reason` and the checkout `status`. No key, secret, provider payload or
  shopper data appears.
- `/health` includes `payments: { needsReview: n }`, a cross-store integer counter with no PII.
  Use it for alerting: **page someone when it stays above 0 for 15 minutes**, or immediately when
  a single mark is older than 2 hours (a sale may be stuck).
- Staff of the store can list it, oldest first, with the age in minutes:

  ```bash
  # Reviewer account bearer token from POST /v1/merchant/sessions (ADR-0022).
  curl -s https://<service>.onrender.com/v1/staff/payments/needs-review \
    -H "authorization: Bearer <reviewer-token>"
  ```

  The response is store-scoped by the credential: `{ storeId, count, payments: [{ checkoutId,
  sessionId, totalCentavos, checkoutStatus, outcome, reason, detectedAt, ageMinutes }] }`. A
  reviewer account of another store never sees these payments.

### Runbook

1. **Find it.** Filter Render logs by `code: "payment-needs-review"` or by the `checkoutId`; note
   `outcome` and `reason` (`amount-mismatch` vs `invalid-transition`).
2. **Confirm the charge in pey.** Open the merchant's portal (`portal.pey.mx` → the API key →
   payments) and find the `paymentRequestId`. Confirm whether money moved and for how much. Do not
   assume the log is right: the provider is the source of truth for the money.
3. **Resolve without inventing a payment.** Al Tiro only settles with a provider-confirmed outcome,
   so:
   - *The provider corrects the report (right amount, late delivery, replay):* re-deliver the
     webhook from pey's portal (or wait for reconciliation, which asks pey every 15 s for 30 min
     after expiry). The next accepted outcome settles the checkout, issues the receipt and
     **clears the mark automatically**.
   - *The amount really differs (tip, duplicate charge, partial refund):* refund or void the extra
     in the pey portal and record the reference in the incident; the checkout stays flagged until a
     matching outcome arrives. Never hand-write a paid checkout or a receipt to close the counter:
     that breaks the signed-receipt chain.
   - *The store is `ADAPTERS=fake`/sandbox:* use the `dev` settle endpoints to reproduce the state;
     it never moves real money.
4. **Tell the shopper/staff what to do.** Staff should verify in the pey confirmation (bank app) and
   let the shopper leave only once the payment is confirmed at pey; the receipt QR appears in the
   shopper's screen once settlement succeeds. If the receipt cannot be issued, support re-sends the
   link after reconciliation.
5. **Close the loop.** Set the alert back to zero by resolving the payments; if a case cannot be
   resolved with the current tools, file a follow-up with the `checkoutId` and the pey reference —
   there is no manual settle endpoint yet.

## After the hackathon

<!-- HACKATHON(#31): remove after Hackatón México 2026 -->
Hackathon demo mode (#31) is temporary. Every branch of code, copy and doc that exists only for
it carries the marker `HACKATHON(#31): remove after Hackatón México 2026`. To lift it:

1. List every place: `git grep -n "HACKATHON(#31)"`.
2. Let every store use its own account: set `LIVE_PAYMENT_STORES=*` on the deployment, or remove
   the policy (`LivePaymentsPolicy`, its two adapters, `EnforceLivePaymentsPolicy` and the
   `LIVE_PAYMENT_STORES` variable) once nothing reads it.
3. Restore real verification: delete
   `apps/api/src/application/use-cases/merchant/hackathon-demo-mode.ts` and the demo-mode branches
   in `connect-payment-account.ts`, `refresh-payment-account.ts` and `rotate-payment-account.ts`
   (and their `simulatedVerifier` dependency in the composition root), so connect, refresh and
   rotate always use the deployment's `PaymentAccountVerifier` and the `SecretStore` again.
4. Remove the hackathon copy (`merchantPayments.hackathon`, `done.hackathonNote`, the merchant
   `demoNotice` text, the `demo` store status) and the `livePaymentsAllowed` fields, then run
   `npm run openapi`. The shopper demo notice stays: the `demo` store is always simulated.
5. Merchants who connected in demo mode have no stored credentials: they connect again from
   `/alta/pagos` with their real key. So do those who connected for real before the policy:
   `EnforceLivePaymentsPolicy` (boot and every maintenance pass) deleted their stored key and
   webhook secrets and the pey ids on their record, because the hackathon rules restrict the
   credentials used with pey during the event (§8.1). That purge is **irreversible**: lifting the policy does
   not bring a key back. Remove the `HACKATHON(#31)` branches in `HandleBankAccountWebhook` and
   `RunMaintenance` together with the policy.
6. `FAKE_WEBHOOK_SECRET` stays optional: outside `ADAPTERS=fake` an unset value is a random secret
   per boot (the simulated provider only verifies its own deliveries), so a published default can
   never forge a simulated "paid" event against a store that charges real money.

**A real CoDi request still open at deploy time for a store that gets demoted.** A store that
charged real money and leaves `LIVE_PAYMENT_STORES` (or a `live` record the boot step moves to
simulated) is served by the simulated provider from the first request: pey's webhook for a charge
created before the deploy fails the simulated signature, and reconciliation asks the simulated
provider, which does not know it. The money still reaches the merchant's account, but Al Tiro will
not settle that checkout and there is no manual settle tool. Before such a deploy, wait until
the store has no checkout in `requested` (requests expire on their own); if one was paid anyway,
confirm it in the pey portal and tell the shopper and the merchant that the receipt was not issued.

## Logs and incidents

- Render → **Logs** shows the JSON log lines (`pey request failed` includes pey's
  `requestId`, never the key).
- **Tracing a support report**: every API response has an `x-request-id` header, error bodies repeat
  it as `error.requestId`, and every log line written while the request runs carries it as
  `requestId`. The PWA error screen shows it as `Solicitud: <id>` (next to the client
  `ALT-XXXXX` reference) and "Copiar detalles" includes it. Take that id from the report and
  search Render logs for it; the `request` line has `method`, `route`, `status`, `durationMs` and
  `adapters`, and the relevant failure lines (`pey request failed`, `unhandled error`, …) share
  the same id. A client may send its own `x-request-id` (8–64 chars of `A-Za-z0-9._-`); it is
  honoured, so a retry can be joined to the original attempt. Ids are opaque and are never a
  credential.
- **One line per request, no PII (#187)**: every request — API, webhook, health check, PWA asset —
  writes exactly one `request` info line. `route` is the Express pattern
  (`/v1/sessions/:sessionId/cart`), never the raw path, so session ids and query strings never
  reach the logs; `method`, `status`, `durationMs` and `adapters` are the only other fields. Bodies,
  headers, tokens and phone numbers are never logged. An aborted request still gets its line with
  `aborted: true`. Read the lines with the PWA's `X-Request-Id` or by `route` + `status` when there
  is no id (e.g. a 5xx spike).
- **Which build is running**: `/health` reports `build` (the commit SHA Render built) and
  `startedAt` (when the process composed). Compare `build` with the commit of the deploy before
  blaming code: a wrong SHA means the deploy did not pick up the expected commit.
- If a secret leaks, rotate it in the provider, then in Render, then redeploy. Report a
  security incident within 24 hours, as the hackathon rules require.
- `/health` returns the adapter mode; a wrong mode after a deploy is the first thing to check.
- `/health` also returns `payments.needsReview`. An `error` line `payment needs review` is never
  routine: follow the runbook above, not just the alert.
- `/health` also returns `webhook`: `ok` (secret present and usable), `placeholder`,
  `malformed`, `missing`, or `null` in fake mode. It never returns the secret. A value other
  than `ok` with `ADAPTERS=production` means the fast webhook path is lost: push charges created
  by the running process can still settle through reconciliation, but after a restart nothing can
  poll them (pey has no get-by-id for push), so they stay `requested` until they expire. Fix
  `PEY_WEBHOOK_SECRET` in Render and redeploy.
- A checkout that expires but was paid at the provider is settled by reconciliation for 30
  minutes after its deadline (`LATE_PAYMENT_GRACE_MS`); the log line is
  `late payment confirmed by reconciliation`.
