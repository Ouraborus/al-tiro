# Al Tiro — Design system

Source of truth for how Al Tiro looks, reads and moves. Tokens live in
`apps/pwa/src/ui/tokens.css`; primitives in `apps/pwa/src/ui/`. Review everything on a phone
at `npm run dev:pwa` → `/dev/ui/` (the component gallery is a Vite dev-server page, not part of the
built PWA).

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
- Anything you can press is a **pill**, and every nested corner is **concentric** with its
  container (inner radius = outer radius − gap), derived from tokens rather than picked by eye.
- Every shopper screen opens with the **monte band**: a deep green header with a faint barcode
  texture that says which store you are in and what to do next.
- Money that is being decided (the total to pay, the receipt) is printed on a **ticket**: paper
  with side notches and a perforation, the object people already trust at a till.
- Amounts read like a Mexican **shelf tag**: big pesos, raised and underlined cents.
- The cart's actions live in the **dock**, a floating island in the thumb zone with the scan
  button, the running total and "Pagar".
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
| `--color-band` | `#0F3D29` | `#103322` | Monte: the store band at the top of shopper screens |
| `--color-on-band` / `-muted` | `#EEF7F1` / `#A9CDB8` | same | Text on the band |
| `--color-band-brand` | `#4BC98A` | same | Brand marks on the band (chip icon) |

### Camera stage

The scanner and staff verification draw the camera on a dark stage in both themes: the camera is
the screen, so these tokens do not flip. Features use the tokens, never the literals.

| Token | Value | Use |
|---|---|---|
| `--color-camera-stage` | `#050A07` | Camera background |
| `--color-camera-glow` | `#13241A` | Radial glow behind the viewfinder |
| `--color-camera-shade` | `rgb(4 12 8 / 0.62)` | Scrim for text over the live video |
| `--color-camera-scrim` | `rgb(5 10 7 / 0.45)` | Floating controls over the video |
| `--color-camera-frame` | `rgb(238 247 241 / 0.9)` | Viewfinder frame |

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
| On-band / on-band-muted on band | 11.2 / 7.0 | 12.7 / 8.0 |
| Band-brand on band (chip icon, mark) | 5.8 | 6.6 |
| Ink button (canvas on ink) | 15.3 | 16.5 |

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
| `--text-eyebrow` | 12 px, +8% tracking, caps | Instrument Sans | 600 | 1.3 | The label of an amount on a ticket only |

Rules

- All sizes in `rem`; the root size is never overridden and `<meta name="text-scale">` opts
  into the OS text size (modern-web-guidance). Layouts must survive 200% text.
- Amounts always use `font-variant-numeric: tabular-nums` so totals do not jitter.
- Large amounts are set like a **shelf tag**: pesos at full size, then the separator and the
  cents at half size, top-aligned, with a clear gap after the point and the cents underlined
  (`$186 .40`). Screen readers hear the plain amount once ("$186.40").
- Small amounts keep one line with a hair of space around the point.
- Headlines use `text-wrap: balance`; paragraphs `text-wrap: pretty`. All caps only in the
  eyebrow, and only for the label of an amount.
- Fonts are self-hosted (`@fontsource-variable`), latin subset ≈ 71 KB total, `font-display: swap`.

## Layout

- **Base unit 4 px.** Tokens `--space-1` (4) … `--space-16` (64). Page gutter 20 px.
- **Reference viewport 360 × 780.** Then 390 × 844 and 430 × 932. Content max width 30 rem on phones (see Responsive).
- **Thumb zone:** the primary action is the last element on screen, full width, 56 px tall,
  above the safe area (`env(safe-area-inset-bottom)`).
- **Touch targets:** ≥ 44 × 44 px for everything, 56 px for the main action.
- Single column on phones; no hover-only affordances; `100dvh`, never `100vh`.

### Responsive (tablet and desktop)

The phone is the reference; larger screens get their own layout without changing it (#367).

- **Two breakpoints, in rem** so OS text scale still applies: tablet `@media (min-width: 48rem)`
  (iPad portrait, 768 px) and desktop `@media (min-width: 64rem)` (1024 px). No other
  breakpoints. Below 48rem nothing changes; `tests/architecture/responsive-css.test.ts` fails if
  `--screen-max` is used outside these two queries.
- **Screen column.** From 48rem `.at-screen` spans the window and centres every child except the
  band and the dock in a column of `--screen-max` (40rem by default). A screen that needs more
  room sets `--screen-max` on its own root class (forms stay narrow, the panel and admin go wide).
- **Full-bleed band.** From 48rem `.at-band` runs edge to edge with square corners and pads its
  content to line up with the column.
- **`.at-split`.** One column below 64rem; from 64rem a main column plus a sticky aside
  (`.at-split__aside`, 18–24rem) for a summary, a form or a detail next to a list.
- **Overlays.** From 48rem `<at-bottom-sheet>` opens as a centred dialog (no grab handle), toasts
  gather at the top end of the window, and the dock follows the screen's `--screen-max`. The demo
  notice is never an overlay: it stays in the band's flow at every width.
- **Login reading order (#399).** The demo accounts card comes before the login form in the DOM so
  a phone reads it right after the heading. From 48rem CSS `order` puts the login card first and
  the accounts below it, so at tablet and desktop the visual order deliberately differs from the
  source order.
- **iPad is touch.** Targets stay ≥ 44 px at every width; hover styles only under
  `@media (hover: hover)`.
- **Checked by** the `tablet` (834 × 1194) and `desktop` (1280 × 800) Playwright projects, which
  run `e2e/desktop/**` with the shared `e2e/support/layout.ts` helpers.

## Elevation and depth

| Level | Token | Use |
|---|---|---|
| 0 | none | Canvas content, list rows |
| 1 | `--shadow-1` | Surfaces, primary button |
| 2 | `--shadow-2` | Sheets, toasts, the core of a bezel |
| 3 | `--shadow-3` | The dock (floats over scrolling content) |
| Ticket | `.at-ticket` (drop-shadow on the wrapper, masks on the paper) | Total to pay, receipt |
| Bezel | `.at-bezel` + `.at-bezel__core` | Other decision surfaces that are not money on paper |

The dock is the only blurred element (`backdrop-filter`, fixed, so it stays cheap); it falls
back to a solid surface without support or with `prefers-reduced-transparency`.

In dark mode depth comes mostly from surface contrast; highlights are a 1 px inner line.

## Shapes

**Concentric by construction.** When one rounded shape sits inside another, the inner radius is
the outer radius minus the gap between them, so both curves share a centre and the corners read
as one object. Radii are not picked per component; each level is derived from the level inside
it plus one `--nest` gap (6 px):

| Token | Value | Derivation | Use |
|---|---|---|---|
| `--radius-control` | 22 px | 44 px control ÷ 2 | Lead circles, stepper, buttons (pills) |
| `--radius-row` | 28 px | control + nest | List rows (their highlight), 56 px tall |
| `--radius-lg` | 34 px | row + nest | Surfaces, lists, tickets, bezel core |
| `--radius-xl` | 40 px | surface + nest | Shells: bezel tray, bottom-sheet top, band bottom |
| `--radius-pill` | full | | **Everything pressable**, badges, chips, toasts, the dock |
| `--radius-md` | 14 px | not nested | Free-standing blocks only: inputs, skeleton lines |

How the rule is applied

- **Rows:** a `--nest` gap on every side of the 44 px lead and stepper, so a row is 56 px tall
  and both ends of its highlight are concentric with what they hold. Dividers start under the
  text and stop at the gap.
- **Lists on a surface:** one `--nest` gap around the rows (34 = 28 + 6).
- **Bezel:** tray `--radius-xl`, core `--radius-lg`, gap `--nest` (40 = 34 + 6).
- **Button-in-button:** the trailing circle (36 px) keeps the same 10 px gap on the end as above
  and below, so it is concentric with the 56 px pill.
- **Dock:** one 8 px gap on every side and controls of one height (64 px): the dock pill, the
  scan circle and "Pagar" share centres. Inset 12 px from the screen edge, its 40 px ends also
  follow the rounded corners of current phones.
- Never set a radius by eye on a nested element; derive it with `calc()` from these tokens.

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

- **Wordmark:** "Al Tiro" in Bricolage Grotesque 800, tracking −3.5%, with the **mark**: the
  scanner frame around a cart that carries its receipt (scan it, pay it, leave). `logoMarkHtml`
  in `ui/brand/`, drawn at 1.6em next to the name.
- The mark is raster art with two versions: dark outlines for light grounds
  (`docs/brand/al-tiro-logo.png`) and light outlines for the band and dark mode
  (`al-tiro-logo-dark.png`). The 144 px WebP exports live in `apps/pwa/public/brand/`.
- App icons put the mark on papel (`npm run pwa:icons`); its outlines need a light ground.
- Never stretch, recolour, crop the frame, or place the mark on photos.

## Components

| Primitive | Markup | Notes |
|---|---|---|
| Button | `button.at-button` + `--primary` / `--secondary` / `--ink` / `--ghost` / `--danger` / `--block` | Primary: 56 px, brand fill with a soft top light, optional `.at-button__trail` (button-in-button arrow). Ink: "Pagar" in the dock, so it does not compete with the green scan button. `aria-busy="true"` for work in progress; `disabled` when not allowed |
| Store band | `header.at-band` with `__top`, `__body`, `__eyebrow`, `__lede` | Top of shopper screens; sets focus ring and logo colours for the band |
| Chip | `span.at-chip` | Store name or lane on the band |
| Scan button | `button.at-scan-button` | 64 px circle, the hero action of the cart; `aria-label` required |
| Dock | `nav.at-dock` with `.at-scan-button`, `__summary` (`__count` + `<at-price>`), action | Fixed, safe-area aware, 30 rem max |
| Ticket | `article.at-ticket > .at-ticket__part × 2`, rows `.at-ticket__row` | First part: eyebrow, `<at-price size="lg">`, status. Second part: details |
| Eyebrow | `span.at-eyebrow` | Uppercase label for an amount; one per ticket |
| Icon button | `button.at-icon-button` (+ `--filled`) | 44 px circle; `aria-label` required |
| Surface | `.at-surface` | Radius lg, shadow 1 |
| Bezel | `.at-bezel > .at-bezel__core` | One per screen at most; core radius = tray − gap |
| List / row | `ul.at-list > li.at-row` with `__lead` (`--weighed`), `__body`, `__title`, `__meta`, `__trail` | 56 px min; dividers between rows only. Lead is a tinted tile (green: by piece, amber: weighed). `.at-row--new` glows once on the row just scanned |
| Price | `<at-price centavos="18640" size="lg">` | Pesos, separator and cents as separate parts (shelf-tag style when large); single full amount for screen readers |
| Price summary | `dl.at-price-summary` rows of `<dt>`/`<dd>` (via `createPriceSummary`) | Subtotal, discounts and total as term/value pairs: the discount amount is brand text with a real minus sign (U+2212), the hint is tied to its row with `aria-describedby`, and a deployment without discounts renders only the total row (#330) |
| Quantity stepper | `<at-quantity-stepper value min max label decrement-label increment-label>` | Emits `change`; disables at limits; value in `<output>` |
| Badge | `span.at-badge` + `--brand` / `--waiting` / `--danger`, `--live` | Status only, always with text. `--live` adds a pulsing dot for states still in progress (waiting for the bank) |
| Empty state | `.at-empty` with `__icon`, `h3`, `__body`, action | Says what to do next |
| Error state | `<at-error-state heading body icon tone heading-level retry-on-online>` + `.at-error__actions`, `.at-error__reference` | The only error UI: what happened + what to do now + `ALT-XXXXX` reference and "Copiar detalles". `danger` = blocked/unexpected, `warning` = waiting on a state, `info` = offline (retrying). Focusable heading, `role="alert"`, `retry-on-online` retries when the connection returns |
| Skeleton | `.at-skeleton` sized like the content | Shimmer stops with reduced motion |
| Bottom sheet | `<at-bottom-sheet><dialog aria-labelledby>` | Native modal dialog, light dismiss, slides from the bottom, safe-area padding |
| Toasts | `<at-toast-region>` + `region.show(text, { tone })` | Top of screen (thumb zone stays free), polite live region, danger = `role="alert"`, max 2 |
| Demo notice | `<at-demo-notice heading body strip-label collapse-label expand-label [collapsed]>` | Says the app is in demo mode (no real payments). **In the band's flow, never an overlay** (#398): the shell seats it inside the screen's `header.at-band` heading block, under the title (at the end of the band when it has none, and in the block that holds the h1 on the camera scanner), so it never covers the h1, the total or a primary action at any width, and re-homes it when a screen fully re-renders. Expanded: an opaque band-surface card (radius `--radius-row`, padding `--space-4`, `--space-3` from 48rem) whose first row is the "Ocultar el aviso" control, always reachable at 200 % text; the copy sits below, and from 48rem the control moves beside it in one row. Collapsed: a labelled, full-width 60 px strip ("Modo demostración · pagos simulados"), a 44 px+ target that reopens the text, never a bare "Demo" chip. **Scanner exception:** the camera is the screen, so there the notice is the first row of the heading block (above the h1), starts folded and the viewfinder moves down while the card is open; the fixed camera controls can never cover it. Announced politely; keeps focus on the strip or the card's control when the other disappears; no motion. Emits `at-demo-notice-toggle`, the app decides how long a collapse lasts |
| Demo accounts | `<at-demo-accounts title lede password … [collapsed]>` and `<at-copy-value value label copied-label fallback-label>` | The four published accounts (#383, #399), rendered by the login (pick mode) and by the landing's demo section (copy mode). Same ink surface, radius, shadow and chip as the demo notice: collapsed it is a 44 px "Cuentas de prueba" chip. Open by default. On phones the card sits in the page flow right after the heading as a compact 2×2 grid of role buttons: the email is part of each button's accessible name (WCAG 2.5.3) and becomes visible from 48rem, the fold control is an icon button in the card header so it stays reachable, and the card is height-capped with an internal scroll for 200 % text. On tablets the card lists each account with its email below the login card; from 64rem it is beside it, never covering the form. In pick mode one tap fills the email and the shared password, switches a sign-up form to sign-in and leaves focus on "Entrar" (the password row is not shown); in copy mode a tap copies, the icon turns into a check for 1.5 s and a polite live region confirms. The landing's "Probar la demo" hero action opens `/entrar?cuentas=abiertas` so the card is open even after a visitor folded it. Emits `at-demo-accounts-toggle`; the app stores the choice for the session |

**UI owns no copy.** Labels arrive from `src/i18n/es-MX.ts` through attributes and slots
(`docs/UX_WRITING.md`).

## Do's and don'ts

**Do**

- Put the screen's main action at the bottom, in the thumb zone, verb first ("Pagar", "Ya pagué").
- Use cempasúchil only for "waiting on you" and chile only for errors and destructive actions.
- Show the money big, in pesos first, with tabular figures.
- Design loading, empty, error and offline states for every screen.
- Render every error with `<at-error-state>` through `app/errors` (ADR-0015): never a generic
  system message, always the next step, and the reference code visible for support.
- Test light and dark, 200% text, and a real phone in sunlight.

**Don't**

- Don't introduce a second accent colour, gradients on text, or neon glows.
- Don't use em dashes in visible copy, all-caps labels outside the ticket eyebrow, or eyebrow
  labels above headings.
- Don't hard-code colours, sizes or strings in features; use tokens and `es-MX.ts`.
- Don't use papel picado, sombreros or other folklore clichés as decoration.
- Don't hide information behind hover; there is no hover in the aisle.
