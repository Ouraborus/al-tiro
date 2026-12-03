# Al Tiro · visual refinement proposal

A review artifact, **not production code**. Open `index.html` in a browser. It links a pinned copy
of the shipped CSS (`vendor/`, taken from the commit under review) and then adds the proposed
declarations on a second copy of the same markup. The baseline is pinned so the "current" side
stays the shipped baseline even while `apps/pwa` changes.

- Priority 1: **store entry**, current vs proposed, welcome and resume states, exactly 360 × 780.
- Priority 2: **component sheet**, current vs proposed for the cart row, dock, ticket total,
  buttons, empty state, status badge and bottom sheet header.
- Light and dark follow `prefers-color-scheme`; the `Auto / Light / Dark` switch pins a mode for
  the review. Fonts are the PWA's own woff2 files, copied from the fontsource packages so the
  screenshots match the device.
- All app copy inside the frames comes from `apps/pwa/src/i18n/es-MX.ts`. The only proposed copy
  change is flagged in the board: the dock action needs a short `Pagar` label.

## Files

| File | What it is |
|---|---|
| `index.html` | The board: rationale, phone frames, component sheet, change tables, risks. |
| `proposal.css` | Board chrome, plus every proposed declaration scoped under `.proposed`. |
| `vendor/` | Pinned copy of `tokens.css`, `base.css`, `components.css`, `icons.css` and the three feature stylesheets from the reviewed commit. |
| `fonts/` | Bricolage Grotesque and Instrument Sans (latin + latin-ext, wght variable). |
| `shoot.mjs` | Playwright capture for the PNGs. Uses the repo's existing install. |
| `board-light.png`, `board-dark.png` | The whole board rendered, both themes. |
| `components-before-after.png` | The component sheet rendered (current vs proposed). |
| `implemented/` | After screenshots captured from the real app once each refinement shipped. |

## Regenerate the screenshots

From the repository root, with the repo's existing Playwright install:

```sh
node docs/proposals/ui-refresh/shoot.mjs
```

The script reuses a cached Chromium if the installed Playwright expects a newer browser build than
this machine has (no download happens). Set `PLAYWRIGHT_CHROMIUM_EXECUTABLE` to point at a specific
binary if needed.

Only the board and the component sheet are committed: the per-component 360 px stages are
regenerable evidence, not review artifacts worth 9 MB in the repository.

## What it changes, in one line

Store band: chips hug and the band gets a 12 / 8 px rhythm. Store entry: the section heading
returns to title-3 and row metadata moves to ink-muted. Surfaces: one 1 px inset edge instead of
more shadow. Cart row: the right column carries the line total and the delete action, so the body
keeps its measure. Cart: the sticky footer becomes the dock DESIGN.md already describes. Buttons:
solid brand fill and an honest pressed state. Ticket: air around the amount and a perforation that
survives daylight. Empty state: an opt-in surface modifier. Badges: one height, readable neutral
text. Sheet: a crisper grabber and a tighter header.

No new colour, font, token, shadow or motion. The dock is the largest structural change; the board
lists every new class and the one copy proposal, plus the risks.
