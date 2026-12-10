# UI

Design tokens and primitives shared by every feature (see `DESIGN.md`, issue #4).
`ui/` depends on nothing else in the app: no features, services or copy.
Labels and text are passed in by the caller.

What lives here:

| Module | What it provides |
|---|---|
| `tokens.css`, `base.css`, `components.css`, `icons.css` | The design system: tokens, base styles (`.at-screen` shell included), component classes, icon masks |
| `dom.ts` | `el(tag, class?, text?)`, `icon(name)`, `announcer(class?)` and `announce(region, text)`: text-only element builders and live-region helpers, no HTML strings |
| `patterns.ts` | `createWordmark`, `createBand`, `createEmptyState`: the repeated screen patterns, reusing the classes above |
| `price-summary.ts` | `createPriceSummary`: the three-row priced basket (subtotal, discounts, total) shared by the cart, `/pagar`, the receipt and the staff screen; labels arrive from the caller and no discount renders only the total row (#330) |
| `forms.css`, `field.ts` | `.at-field` (with `__label`, `__hint`, `__error`) and `.at-input`, plus `createField({ id, name, type, label, value?, hint?, error?, … })`: one form field wired with `for` and `aria-describedby`, the error node returned for the screen's own copy and live region |
| `elements/` | Custom elements with behaviour: `<at-price>`, `<at-quantity-stepper>`, `<at-bottom-sheet>`, `<at-toast-region>` |
| `format.ts`, `qr.ts`, `brand/` | Money formatting, QR rendering, the wordmark mark |

When a screen repeats a piece of markup for the third time, it belongs here as a builder (markup
and classes) or an element (behaviour and state). Feature CSS keeps styling its own layout; the
builders only emit the shared classes.
