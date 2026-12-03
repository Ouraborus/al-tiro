# UI

Design tokens and primitives shared by every feature (see `DESIGN.md`, issue #4).
`ui/` depends on nothing else in the app: no features, services or copy.
Labels and text are passed in by the caller.

What lives here:

| Module | What it provides |
|---|---|
| `tokens.css`, `base.css`, `components.css`, `icons.css` | The design system: tokens, base styles, component classes, icon masks |
| `dom.ts` | `el(tag, class?, text?)` and `icon(name)`: text-only element builders, no HTML strings |
| `patterns.ts` | `createWordmark`, `createBand`, `createEmptyState`: the repeated screen patterns, reusing the classes above |
| `elements/` | Custom elements with behaviour: `<at-price>`, `<at-quantity-stepper>`, `<at-bottom-sheet>`, `<at-toast-region>` |
| `format.ts`, `qr.ts`, `brand/` | Money formatting, QR rendering, the wordmark mark |

When a screen repeats a piece of markup for the third time, it belongs here as a builder (markup
and classes) or an element (behaviour and state). Feature CSS keeps styling its own layout; the
builders only emit the shared classes.
