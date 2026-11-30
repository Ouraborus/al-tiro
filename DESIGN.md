# Al Tiro — Design system

Source of truth for how Al Tiro looks, reads and moves. Tokens live in
`apps/pwa/src/ui/tokens.css`; primitives in `apps/pwa/src/ui/`. Review everything on a phone
at `npm run dev:pwa` → `/dev/ui/`.

## Overview

**Design read:** a mobile self-checkout used one-handed in the aisle of a Mexican supermarket,
for shoppers of every age and phone, where money is involved. The language is **contemporary
Mexican**: warm, direct and confident, with local character in the type, the colour names and
the voice, never in folklore clichés.

| Dial | Value | Why |
|---|---|---|
| Variance | 4 | A tool, not a poster: predictable layouts the thumb learns once |
| Motion | 4 | Motion only for feedback and state changes (item added, payment confirmed) |
| Density | 5 | One-handed scanning needs room; the cart still fits 5–6 items per screen |

**Key characteristics**

- One brand colour, **verde Al Tiro**, carries every primary action and the "paid" moment.
- One attention colour, **cempasúchil** amber, means "waiting for you" (payment pending).
- **Bricolage Grotesque** gives the brand its voice (headings, amounts); **Instrument Sans**
  does the work (body, labels). Both variable, both with tabular figures for money.
- Anything you can press is a **pill**; surfaces are softly rounded; the moment that matters on
  a screen (the total, the receipt) sits in a **double bezel**.
- The main action of every screen lives in the **thumb zone** and is 56 px tall.
- Light and dark from day one, switched by the system preference.

## Colors

Raw values are defined per mode; components only use the semantic tokens.

### Brand and attention

| Token | Light | Dark | Use |
|---|---|---|---|
| `--color-brand` | `#12784A` | `#4BC98A` | Primary action fill, "paid", focus ring |
| `--color-brand-strong` | `#0C5A36` | `#7EDBAB` | Pressed / hover of primary |
| `--color-brand-soft` | `#DCF0E3` | `#183527` | Secondary buttons, success badges, empty-state icon |
| `--color-brand-text` | `#0F6B41` | `#6FD9A1` | Brand-coloured text and links |
| `--color-on-brand` | `#FCFDFB` | `#0B1610` | Text on brand fill |
| `--color-accent` | `#F2A516` | `#F5B53D` | Cempasúchil: waiting / attention (never decoration) |
| `--color-accent-soft` / `-text` | `#FCEFD2` / `#7A4F00` | `#3A2C0F` / `#F5B53D` | Waiting badges |
| `--color-danger` / `-soft` | `#BF3727` / `#FBE3DE` | `#FF7B6B` / `#3B1814` | Chile: errors, expired, destructive |

### Surfaces and text

| Token | Light | Dark | Use |
|---|---|---|---|
| `--color-canvas` | `#F3F5F0` | `#0D1410` | Page background ("papel", green-tinted) |
| `--color-surface` | `#FCFDFB` | `#151E19` | Cards, sheets, lists |
| `--color-sunken` | `#E8ECE5` | `#0A100C` | Inputs, stepper, neutral chips |
| `--color-ink` | `#13201A` | `#EDF2EC` | Primary text; inverse surface for toasts |
| `--color-ink-muted` | `#4A5750` | `#B3BEB6` | Secondary text |
| `--color-ink-subtle` | `#5F6B63` | `#93A098` | Captions, metadata |
| `--color-line` | `#D5DCD3` | `#26332B` | Dividers (decorative) |
| `--color-line-strong` | `#7F8B83` | `#66746B` | Boundaries that must be seen (≥ 3:1) |

No pure black or white anywhere. Shadows are tinted with the ink hue.

### Contrast (WCAG 2.2 AA, checked)

| Pair | Light | Dark |
|---|---|---|
| Ink on canvas / surface | 15.3 / 16.5 | 16.5 / 15.0 |
| Muted on canvas / surface | 6.9 / 7.4 | 9.7 / 8.9 |
| Subtle on canvas / sunken | 5.1 / 4.7 | 6.9 / 7.1 |
| On-brand on brand (primary button) | 5.4 | 8.8 |
| Brand text on canvas / brand-soft | 6.0 / 5.5 | 10.8 / 7.7 |
| Accent text on accent-soft | 6.3 | 7.5 |
| On-accent on accent | 8.9 | 10.1 |
| Danger on canvas / danger-soft | 5.1 / 4.5 | 7.4 / 6.3 |
| Line-strong on canvas (UI boundary) | 3.2 | 3.8 |
| Toast icons on inverse surface | 8.0 / 6.6 | 4.9 / 4.9 |

## Typography

| Token | Size | Family | Weight | Line height | Use |
|---|---|---|---|---|---|
| `--text-display` | 36–48 px fluid (`clamp`) | Bricolage Grotesque | 760 | 1.08 | The total, "¡Listo!" moments |
| `--text-title-1` | 28 px | Bricolage Grotesque | 700 | 1.25 | Screen titles (`h1`) |
| `--text-title-2` | 22 px | Bricolage Grotesque | 700 | 1.25 | Sheet and section titles (`h2`) |
| `--text-title-3` | 18 px | Instrument Sans | 600 | 1.25 | Group titles (`h3`) |
| `--text-body` | 16 px | Instrument Sans | 400 / 520 / 600 | 1.5 | Everything else |
| `--text-small` | 14 px | Instrument Sans | 400 | 1.45 | Row metadata |
| `--text-caption` | 13 px | Instrument Sans | 400 | 1.4 | Fine print (minimum size) |

Rules

- All sizes in `rem`; the root size is never overridden and `<meta name="text-scale">` opts
  into the OS text size (modern-web-guidance). Layouts must survive 200% text.
- Amounts always use `font-variant-numeric: tabular-nums` so totals do not jitter.
- Large amounts lift the cents (`$186.40` with smaller `.40`): pesos are what people read.
- Headlines use `text-wrap: balance`; paragraphs `text-wrap: pretty`. No all-caps labels.
- Fonts are self-hosted (`@fontsource-variable`), latin subset ≈ 71 KB total, `font-display: swap`.

## Layout

- **Base unit 4 px.** Tokens `--space-1` (4) … `--space-16` (64). Page gutter 20 px.
- **Reference viewport 360 × 780.** Then 390 × 844 and 430 × 932. Content max width 30 rem.
- **Thumb zone:** the primary action is the last element on screen, full width, 56 px tall,
  above the safe area (`env(safe-area-inset-bottom)`).
- **Touch targets:** ≥ 44 × 44 px for everything, 56 px for the main action.
- Single column always; no hover-only affordances; `100dvh`, never `100vh`.

## Elevation and depth

| Level | Token | Use |
|---|---|---|
| 0 | none | Canvas content, list rows |
| 1 | `--shadow-1` | Surfaces, primary button |
| 2 | `--shadow-2` | Sheets, toasts, the core of a bezel |
| Bezel | `.at-bezel` + `.at-bezel__core` | The one element per screen that carries the decision: total to pay, receipt |

In dark mode depth comes mostly from surface contrast; highlights are a 1 px inner line.

## Shapes

| Token | Value | Use |
|---|---|---|
| `--radius-md` | 14 px | Inputs, skeleton blocks |
| `--radius-lg` | 20 px | Surfaces, lists, empty states |
| `--radius-xl` | 28 px | Bottom-sheet top corners, bezel shell (core = shell − 6 px) |
| `--radius-pill` | full | **Everything pressable**: buttons, icon buttons, stepper, badges, toasts |

## Motion

| Token | Value | Use |
|---|---|---|
| `--ease-out` | `cubic-bezier(0.16, 1, 0.3, 1)` | Things arriving (toasts, rows) |
| `--ease-spring` | `cubic-bezier(0.32, 0.72, 0, 1)` | Sheets, presses |
| `--ease-in` | `cubic-bezier(0.5, 0, 0.75, 0)` | Things leaving |
| `--duration-fast` / `-base` / `-slow` | 140 / 240 / 420 ms | Press / state / sheet |

Every animation answers "what does this tell the shopper?": a press (scale 0.98), an arrival,
a state change. Only `transform` and `opacity`. `prefers-reduced-motion` collapses durations
to ~0 and removes movement, keeping fades. No spinners: busy buttons show a sweep on their
bottom edge, loading content shows skeletons shaped like the content.

## Iconography

[Phosphor Icons](https://phosphoricons.com) (MIT), regular weight for UI, bold for small
glyphs (plus, minus, check, arrows), fill for status (check-circle, warning). Icons are tokens
(`--icon-scan`, `--icon-cart`, …) generated by `scripts/generate-icons.mjs` into `icons.css`
and drawn with a CSS mask in `currentColor`:

```html
<span class="at-icon" style="--icon: var(--icon-scan)" aria-hidden="true"></span>
```

Decorative icons are `aria-hidden`; icon-only buttons always carry `aria-label`.

## Brand

- **Wordmark:** "Al Tiro" in Bricolage Grotesque 800, tracking −3.5%, with the **mark**: a
  scanner viewfinder holding a check (scan it, pay it, done). `logoMarkSvg` in `ui/brand/`.
- The mark uses the brand tokens, so it adapts to light and dark.
- Never stretch, recolour outside the tokens, or place the mark on photos.

## Components

| Primitive | Markup | Notes |
|---|---|---|
| Button | `button.at-button` + `--primary` / `--secondary` / `--ghost` / `--danger` / `--block` | Primary: 56 px, brand fill, optional `.at-button__trail` (button-in-button arrow). `aria-busy="true"` for work in progress; `disabled` when not allowed |
| Icon button | `button.at-icon-button` (+ `--filled`) | 44 px circle; `aria-label` required |
| Surface | `.at-surface` | Radius lg, shadow 1 |
| Bezel | `.at-bezel > .at-bezel__core` | One per screen at most |
| List / row | `ul.at-list > li.at-row` with `__lead`, `__body`, `__title`, `__meta`, `__trail` | 56 px min; dividers between rows only |
| Price | `<at-price centavos="18640" size="lg">` | Split visual for sighted users, single full amount for screen readers |
| Quantity stepper | `<at-quantity-stepper value min max label decrement-label increment-label>` | Emits `change`; disables at limits; value in `<output>` |
| Badge | `span.at-badge` + `--brand` / `--waiting` / `--danger` | Status only, always with text |
| Empty state | `.at-empty` with `__icon`, `h3`, `__body`, action | Says what to do next |
| Skeleton | `.at-skeleton` sized like the content | Shimmer stops with reduced motion |
| Bottom sheet | `<at-bottom-sheet><dialog aria-labelledby>` | Native modal dialog, light dismiss, slides from the bottom, safe-area padding |
| Toasts | `<at-toast-region>` + `region.show(text, { tone })` | Top of screen (thumb zone stays free), polite live region, danger = `role="alert"`, max 2 |

**UI owns no copy.** Labels arrive from `src/i18n/es-MX.ts` through attributes and slots
(`docs/UX_WRITING.md`).

## Do's and don'ts

**Do**

- Put the screen's main action at the bottom, full width, verb first ("Pagar $186.40").
- Use cempasúchil only for "waiting on you" and chile only for errors and destructive actions.
- Show the money big, in pesos first, with tabular figures.
- Design loading, empty, error and offline states for every screen.
- Test light and dark, 200% text, and a real phone in sunlight.

**Don't**

- Don't introduce a second accent colour, gradients on text, or neon glows.
- Don't use em dashes in visible copy, all-caps labels, or eyebrow labels above every heading.
- Don't hard-code colours, sizes or strings in features; use tokens and `es-MX.ts`.
- Don't use papel picado, sombreros or other folklore clichés as decoration.
- Don't hide information behind hover; there is no hover in the aisle.
