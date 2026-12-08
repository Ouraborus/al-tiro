# ADR-0023 — A seller previews the entry QR of their own stores

- **Status:** Accepted
- **Date:** 2026-12-08
- **Related:** [ADR-0020](0020-roles-and-unified-login.md) (the buyer and seller roles),
  [ADR-0022](0022-retire-staff-pin-and-tokens.md) (one account, no second credential)

## Context

Before the roles work, `/s/:storeCode` was public: a shopper scanned the door QR, and a merchant
could open the same address to see what the shopper sees. The seller screens used that address
for "Abrir la entrada" in `/alta` and in `/alta/pagos/:storeId`.

ADR-0020 made `/s/:storeCode` a buyer screen. A seller who taps the link is redirected to their
own home by the router guard, and the API rejects a seller starting a shopping session (`403`).
The button stayed in two seller screens anyway, so it went nowhere; the buyer-side equivalent
was removed, but the seller one is a regression of a real task: checking the QR that is printed
at the door, sharing the link, and confirming each store's entry code. A seller may own several
stores, so the preview has to identify one of them, not "the store of the session".

## Decision

**A read-only entry preview for the seller's own stores, at `/alta/tienda/:storeId/entrada`.**

- The screen is `access: 'seller'`. It reads `GET /v1/merchant/stores` (the endpoint already
  scoped to the caller) and finds the store whose id is in the address. A store that is not in
  that list is reported as not found, so the button cannot be used to look up another merchant's
  store and the address is never fetched by id.
- It shows exactly what the shopper's entry screen would use: the QR of the store's entry URL,
  the entry code and the public link, plus a way back to `/alta`. It starts no shopping visit,
  offers no shopper actions and never calls the shopper API.
- `/alta` and `/alta/pagos/:storeId` point "Abrir la entrada" at this preview. The address is
  per store, so a seller with several stores previews each one from its own card.
- The buyer's `/s/:storeCode` stays buyer-only. A seller who wants to shop signs in with a buyer
  account; the roles stay one per account (ADR-0020).
- If the account session is rejected while the preview loads, the screen clears the shared-device
  state and sends the seller to `/entrar?motivo=sesion&volver=…`, like every other seller screen.

## Consequences

- **The seller keeps a real task.** Printing, sharing and checking the door QR no longer depends
  on a public shopper address or on signing out.
- **The role boundary stays intact.** The preview is a seller screen with seller data; the buyer
  entry still requires a buyer account, and no route becomes public again.
- **One more screen to maintain**, but it is read-only, has no business use case behind it and
  reuses the shared QR primitive, so the cost is small and covered by a unit test and an E2E.
- **The seller cannot test the shopper journey from it.** That is intentional: previewing the
  entry is not impersonating a buyer; testing the shopper flow needs a buyer account.
