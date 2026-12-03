# Architecture diagrams

Standalone, source-backed diagrams of Al Tiro. Open any `.html` file in a browser: each is a
self-contained viewer with light/dark themes, motion, a semantic passport per node and SVG export.

Generated on 2026-12-03 from commit `0c7e24cb86395313bb0896eb38e2522f2e19e686`; every node carries
the repository file and line range it was verified against.

| Diagram | Type | What it answers |
|---|---|---|
| [System architecture](system-architecture.html) | architecture | Components, runtime boundaries, the shopper journey, the webhook return path and SSE |
| [Pay and leave](pay-and-leave.html) | sequence | From the checkout request to a provider-confirmed receipt and the exit check |
| [Checkout lifecycle](checkout-lifecycle.html) | lifecycle | Payment state machine and which code path may move it |
| [Persistence schema](persistence-erd.html) | ERD | Every SQLite table, physical column, key and semantic relationship |
| [Webhook routing](webhook-routing.html) | workflow | How one signed URL routes payment events and `bank.account.updated` |

## Regenerating

These files are produced with the `archify` skill from the repository source. After changing the
runtime topology, the payment flow, the webhook routing or the SQLite migrations, regenerate the
affected diagram instead of editing the HTML by hand. The candidates and finalize receipts live in
`.archify/architecture-al-tiro-20261203-130150/` in the working checkout at generation time; they
are not part of this directory.

Each diagram is checked by `archify finalize` (schema validation, delivery, strict provenance and a
real-browser check). The copies in this directory are the delivered artifacts.
