# Architecture diagrams

Standalone, source-backed diagrams of Al Tiro. The interactive viewers are published with GitHub
Pages at <https://ouraborus.github.io/al-tiro/diagrams/> (source: this folder on `main`; [`../.nojekyll`](../.nojekyll)
serves the files unchanged). Each is a self-contained viewer with light/dark themes, motion, a
semantic passport per node and SVG export; it also opens locally in a browser.

Generated on 2026-12-08 from commit `8db1087f4a460e62825d4d7fb2459c5f46d100f8`; every node carries
the repository file and line range it was verified against.

| Diagram | Type | What it answers |
|---|---|---|
| [System architecture](system-architecture.html) | architecture | Components, runtime boundaries, the shopper journey, the webhook return path, SSE, leased jobs and webhook delivery claims |
| [Pay and leave](pay-and-leave.html) | sequence | From the checkout request to a provider-confirmed receipt and the exit check |
| [Checkout lifecycle](checkout-lifecycle.html) | lifecycle | Payment state machine and which code path may move it |
| [Persistence schema](persistence-erd.html) | ERD | Every SQLite table (including `provider_events`), physical column, key and semantic relationship |
| [Webhook routing](webhook-routing.html) | workflow | How one signed URL routes payment events and `bank.account.updated`, and claims each delivery identity before settlement |

The READMEs embed the static exports in [`export/`](export/) (`<slug>-light.svg` and
`<slug>-dark.svg`, chosen with `prefers-color-scheme`) and list every diagram in a navigation
block generated from [`diagrams.json`](diagrams.json). Both are produced by
`npm run docs:diagrams` and verified by `npm run docs:check`; never edit them by hand.

## Regenerating

These files are produced with the `archify` skill from the repository source. After changing the
runtime topology, the payment flow, the webhook routing or the SQLite migrations, regenerate the
affected diagram instead of editing the HTML by hand. The candidates and finalize receipts live in
`.archify/diagrams-refresh-20261208-125000/` in the working checkout at generation time; they
are not part of this directory.

Each diagram is checked by `archify finalize` (schema validation, delivery, strict provenance and a
real-browser check). The copies in this directory are the delivered artifacts.

1. Regenerate the affected `.html` with the `archify` skill and update the provenance line above
   (and the same line in `docs/ARCHITECTURE.md`).
2. Add or update the diagram's entry in [`diagrams.json`](diagrams.json): bilingual title, summary
   and alt text, and its type.
3. Run `npm run docs:diagrams`: it re-exports only the diagrams whose HTML changed to light/dark
   SVG, rewrites `export/manifest.json` and regenerates the README navigation in both languages.
   It needs the `archify` skill (`ARCHIFY_SKILL_DIR`) and Chrome (`ARCHIFY_CHROME`).
4. Commit the HTML, `diagrams.json`, the `export/` directory and both READMEs together. A change
   that skips step 3 fails `npm run docs:check`.

