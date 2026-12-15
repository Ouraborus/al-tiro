# UI implementation audit — Al Tiro PWA

Status: historical audit, kept as design history. The shipped UI (`DESIGN.md`,
[`ui-refresh/`](ui-refresh/README.md)) is the source of truth; parts of this audit
were implemented in #204, #229 and #230. Scope: `apps/pwa/src/features/*`,
`apps/pwa/src/ui/`, `apps/pwa/src/app/`. Rules read as binding: `AGENTS.md` §4–6,
`DESIGN.md`, `apps/pwa/src/ui/README.md`, `docs/UX_WRITING.md`.

## Summary

The UI layer is coherent with the design system in spirit: feature CSS is token-based,
`ui/` is genuinely dependency-free, no feature imports another feature, and every screen
has an `h1`, a route and (almost always) loading/empty/error/offline states. The problems
are **repetition and a few concrete rule violations**, not a wrong direction.

Measured at HEAD `0c7e24c` (13 screens, 5,141 view TS lines, 3,230 feature CSS lines):

1. **View plumbing is copied 14×.** `el()` is re-declared verbatim in 13 feature views and
   `app/app-menu.ts` (140 lines); `icon()` in 12 of those files (72 lines). 212 lines of
   identical helper code, ~170 removable.
2. **The store band is hand-built 11×**, ~209 lines total (8 named `band()` methods plus
   inline blocks in cart/home/privacy), and the wordmark HTML string is assigned in 9 views
   + 2 shell messages. The band is the single highest-leverage extraction.
3. **Feature CSS duplicates 34 declaration blocks across files (260 extra duplicated
   lines).** The screen shell (`100dvh` + `max-inline-size: 30rem`) appears in 13 files, the
   focus ring 18× in 8 files, the "field stack" 5×, the input block 6×.
4. **13 hard-coded colour declarations in 4 feature files** bypass the tokens (camera black,
   QR paper white, QR card ink, print border), and 7 files (merchant, staff and
   privacy) use raw `env(safe-area-inset-*)` instead of `--safe-bottom`. `--color-danger-text` is referenced
   but never defined (2 files); `.at-button--small` is used but never defined (3 screens).
5. **DESIGN.md deviations in the money moments:** the cart total is not on a ticket and its
   actions are a custom footer instead of the dock; the receipt summary is a plain surface,
   not a ticket. `.at-scan-button`, `.at-bezel`, `.at-ticket__row` are defined but unused,
   while the scanner re-implements the 64 px scan circle locally.

Accessibility is mostly well done (focus moves to the new `h1` after every navigation and
after state changes, all 8 generated icon-only controls have `aria-label`, dialogs are native, reduced
motion covers every `@keyframes` except one progress bar). The concrete defects are a 40 px
sign-out target on the staff band, the undefined danger-text token, a dead live region on
checkout, and no announcement for the home store list / cart connectivity notices.

## Method

- Read `AGENTS.md`, `DESIGN.md`, `apps/pwa/src/ui/{README.md,tokens.css,components.css,base.css}`,
  `ui/elements/*`, `ui/{index,format,qr}.ts`, `ui/brand/logo-mark.ts`, all 13 `*-view.ts`,
  all 13 feature CSS files, `app/{shell,router,feature,app-menu,shell-message,features}.ts`,
  `i18n/es-MX.ts`, `docs/UX_WRITING.md`, `tests/architecture/import-boundaries.test.ts`.
- Counted with read-only scripts over `git show HEAD:<path>` (stable baseline): line counts,
  occurrences of helper definitions / primitive class names / `aria-*` / `innerHTML` /
  `.style.` / `env(` / raw colour literals; extracted CSS rules and compared declaration
  blocks across files; resolved every `var(--token)` reference against the tokens actually
  defined; checked every feature import for cross-feature edges.
- Snapshot: HEAD `0c7e24c`. **During this audit another task was editing the working tree**
  (`ui/dom.ts`, `ui/patterns.ts`, `store-entry-view.ts/css`, `ui/components.css`,
  `ui/index.ts` uncommitted). All counts below are the committed baseline; the in-flight
  store-entry migration is not counted and is called out under "Recommended first migration".
- Not verified: runtime behaviour, 200 % text reflow, computed contrast, Lighthouse/CWV,
  Playwright. This audit did not run the app or the test suites (per scope).

### Fidelity to DESIGN.md — headline gaps

| Rule (source) | Evidence |
|---|---|
| "Don't hard-code colours, sizes or strings in features" (`DESIGN.md:246`) | 13 colour declarations in 4 feature CSS files: `scanner.css:7,15,24,300`; `verify-pass.css:62,80,89`; `merchant-onboarding.css:211,212,236,265`; `exit-pass.css:104`. Plus an ad-hoc display size at `merchant-metrics.css:192` (`clamp(2rem, 9vw, 2.75rem)` where `--text-display` exists) and `:194` (`font-weight: 760` instead of `--weight-display`). |
| Concentric radii derived from tokens (`DESIGN.md:143-169`) | `exit-pass.css:93` uses `calc(var(--radius-xl) - 0.25rem)` (literal gap, not a token; the card padding at `:61` is also `0.25rem`, so the curve is concentric but the derivation is not tokenised). `.at-button__trail` (`components.css:128`) is the correct counter-example. |
| "Every nested corner concentric", "don't pick radii by eye" | No off-token radii found beyond the above; the `--bezel` primitive is unused (see below), so the bezel rule is unexercised. |
| "Money that is being decided … printed on a ticket" (`DESIGN.md:30-31`) | Checkout has a ticket (`checkout-view.ts:217`, `:345`). Cart shows the total as a plain `<at-price>` in a sticky footer (`cart-view.ts:460-475`); the exit-pass receipt summary is `.at-surface` (`exit-pass-view.ts:241`). |
| "The cart's actions live in the dock" (`DESIGN.md:33-34`, `:213`) | Cart uses `.cart__footer` (`cart.css:157-169`), not `.at-dock`; `at-dock` is used only by the scanner (`scanner-view.ts:487-499`). |
| "The dock is the only blurred element" (`DESIGN.md:136-137`) | `scanner.css:164,178,185,305` add 4 `backdrop-filter` surfaces with no `prefers-reduced-transparency` fallback (the dock has one at `components.css:558-563`). |
| UI primitives are reused, not re-implemented (`DESIGN.md:205-227`) | `.at-scan-button` never referenced in features; the scanner builds a 64 px circle locally (`scanner.css:322-334`). `.at-ticket__row` never used; `.at-bezel` never instantiated; `.at-eyebrow` used once while metrics re-declares its own (`merchant-metrics.css:179-186`). |
| "Design loading, empty, error and offline states for every screen" (`DESIGN.md:238`) | Missing or partial on home (loading/error/offline), cart (loading) and staff shell (loading) — see inventory. |
| "UI owns no copy" (`DESIGN.md:228-229`, `AGENTS.md` §5) | No hard-coded sentences in views (0 accented Spanish literals passed through a comment-stripped scan). 11 formatting literals still live in views: `` `${line.grams} g` `` (`exit-pass-view.ts:265`, `verify-pass-view.ts:244`), `` · `` (`merchant-onboarding-view.ts:414`, `merchant-metrics-view.ts:268`), `` · × `` (`scanner-view.ts:228`), and `HOUR_AXIS`/`'es-MX'` (`merchant-metrics-view.ts:19-20`). |

## Screen inventory

CSS LOC = the feature's own `.css` file. "Primitives" counts distinctive shared primitives
actually referenced in that view. Violations cite the strongest evidence, not every nit.

| Screen (route) | View LOC | CSS LOC | Shared primitives used | Loading / empty / error / offline | Main violations |
|---|---|---|---|---|---|
| Home `/` (`home-view.ts`) | 123 | 101 | band (inline), wordmark string, `at-badge` ×2, list | **no / partial (list hidden) / none / none** — failed `listDemoStores()` silently returns `[]` (`home.service.ts:16-18`) | band built inline (`home-view.ts:67-73`); `.at-display` on a `<p>` tagline (`:73`); wordmark `innerHTML` (`:70`); no loading/error/offline |
| Privacy `/privacidad` (`privacy-view.ts`) | 83 | 81 | band (inline), wordmark string, headings | static content, states n/a (justified) | band inline (`:33-42`); wordmark `innerHTML` (`:37`) |
| Store entry `/s/:storeCode` (`store-entry-view.ts`) | 312 | 179 | band ×1 method, chip, `at-row` list/steps, `at-empty`, `at-skeleton` ×3, `at-badge` | **yes / n/a / 3 errors / yes + auto-retry** | band/empty/skeleton built inline (`:123-164`, `:252-277`); wordmark `innerHTML` (`:127`); 17-line band method |
| Scanner `/escanear` (`scanner-view.ts`) | 542 | 424 | custom dark header, chip, dock, `at-row`, `at-surface`, `at-empty`, `at-bottom-sheet` ×3, `at-icon-button` | **camera states / no-session / problem sheet / queue card** | 5 hard-coded colours (`scanner.css:7,15,24,300`); 4 blurs; local 64 px scan circle duplicates `.at-scan-button` (`:322-334`); no band (camera screen) |
| Cart `/carrito` (`cart-view.ts`) | 506 | 256 | band, `at-list`/`at-row`, `at-surface`, `at-empty`, `at-bottom-sheet`, chip, `at-price`, `at-quantity-stepper`, `at-badge` | **no / yes / notices + expired sheet / yes** | total not on a ticket, custom footer not dock (`cart.css:157-169`); band inline (`:412-429`); undo card re-implements the toast surface (`cart.css:208-241`); 2× `outline: none` |
| Checkout `/pagar` (`checkout-view.ts`) | 510 | 309 | band ×1 method, `at-ticket` ×2, `at-empty` ×2, `at-surface` skeleton, `at-bottom-sheet`, chip, `at-price` | **yes / yes / expired+failed / yes** | dead `role="status"` region: created 4×, never written (`:280,418,448,469,505-509`); band inline (`:171-188`); no `.at-ticket__row` usage |
| Exit pass `/comprobante` (`exit-pass-view.ts`) | 314 | 316 | band ×1 method, wordmark string, `at-empty`, `at-surface`, `at-skeleton`, `at-badge` | **yes / not-ready / yes / yes** | receipt not on a ticket (`:241`); `#ffffff` QR paper (`css:104`); literal `0.25rem` radius gap (`css:93`); 2× `outline: none` |
| Staff shell `/staff` (`staff-shell-view.ts`) | 251 | 164 | band ×1 method, wordmark string | **no / n/a / yes / no** | 40 px sign-out target (`staff-shell.css:16`, below AGENTS §4.1 44 px); `--color-danger-text` undefined (`css:80`); band inline (`view:68-99`) |
| Staff verify `/staff/verificar` (`verify-pass-view.ts`) | 288 | 227 | custom head (no band), panel + custom item list, `at-empty`-less panels | **camera states / n/a / network + camera errors / via network** | raw `rgb()` shadows and `#050a07` (`css:62,80,89`); re-implements list rows (`css:171-193`) instead of `at-list`; no band (staff screen) |
| Merchant auth `/alta/acceso` (`merchant-auth-view.ts`) | 466 | 151 | band ×1 method, wordmark string, `at-button` variants | **submitting (no skeleton) / n/a / yes / via error copy** | band inline (`:199-216`); wordmark `innerHTML` (`:204`); local field/input builder (`:317-368`) and input CSS (`css:81-102`) |
| Onboarding `/alta` (`merchant-onboarding-view.ts`) | 473 | 267 | band ×1 method, `at-badge` map, `at-surface`, `at-skeleton`, `at-button` link | **yes (stores skeleton) / list hidden when empty / yes / yes** | 4 hard-coded colours (`css:211,212,236,265`); band inline (`:243-266`); `STATUS_TONE` map (`:20-27`); local field/input (`:316-346`); wordmark `innerHTML` |
| Merchant payments `/alta/pagos/:id` (`merchant-payments-view.ts`) | 784 | 335 | band ×1 method, `at-badge` map, `at-surface`, `at-empty`, `at-skeleton`, `at-icon-button` | **yes / n/a / yes / via error copy** | band inline (`:151-173`); `BADGE_TONES` map (`:45-51`); local `secretField` (`:289-318`); 6 `role="status"` regions + 54-line focus router (`announce`, `:722-775`); wordmark `innerHTML` |
| Merchant metrics `/panel` (`merchant-metrics-view.ts`) | 489 | 420 | band ×1 method, `at-surface` ×4, `at-empty` ×3, `at-skeleton`, chip-less | **yes / yes / yes / via error copy** | band inline (`:182-204`); local eyebrow (`css:179-186`), hard-coded `clamp` and `760` (`css:192-194`); custom radio picker; wordmark `innerHTML` |

Screen-shell duplication: all 13 feature CSS files repeat
`display: grid; min-block-size: 100dvh; max-inline-size: 30rem; margin-inline: auto` plus a
`grid-template-rows` variant (8× `auto 1fr`, 4× `auto 1fr auto`, 1 custom). The shopper
screens use `var(--safe-bottom)`; 7 merchant/staff/privacy files use raw
`env(safe-area-inset-bottom)` (7 declarations).

## Duplication evidence

### 1. View helpers (`el`, `icon`) — identical, 26 copies

| Helper | Definition | Copies | Lines each | Total |
|---|---|---|---|---|
| `el<K>(tag, className?, text?)` | `apps/pwa/src/features/*/*-view.ts` (13) + `app/app-menu.ts:37-46` | 14 | 10 | 140 |
| `icon(name)` | 11 feature views + `app/app-menu.ts:48-53` | 12 | 6 | 72 |

All copies were byte-identical after whitespace normalisation (2 definition hashes). Net
recoverable ≈ **170 lines**. `app/shell-message.ts:31,38` additionally builds markup as HTML
strings, the only place in the app that does.

### 2. Repeated markup patterns

| Pattern | Sites | Cost |
|---|---|---|
| Monte band (`header.at-band` + top row + wordmark/actions + optional chip/aside/h1/lede) | 11 screens; 8 named `band()` methods totalling 174 lines + inline blocks in cart/home/privacy (~35 lines) | **~209 lines** |
| Wordmark (`span.at-wordmark` + `innerHTML = logoMarkSvg` + app name) | 9 views + 2 shell messages = 11 | ~27 lines + 11 HTML-string assignments |
| Empty state (`at-empty` + `at-empty__icon` + h1/h2 + body + action) | 11 empty/terminal sections in 7 views, each with an `at-empty__icon` span (includes the no-session variants) | ~60 lines |
| List rows (lead/body/title/meta/trail) | `at-row` in cart, scanner, store-entry, app-menu; **re-implemented** in verify-pass (`css:171-193`) and exit-pass (`css:258-285`) | ~50 lines duplicated |
| Form field (`label + hint + input + error + aria-describedby`) | 4 builders (`merchant-auth`, `onboarding`, `merchant-payments`, `staff-shell`) = 38 TS lines; plus 6 input CSS blocks (`checkout.css:37`, `scanner.css:363`, `merchant-auth.css:81`, `onboarding.css:154`, `payments.css:110`, `staff-shell.css:45`) ≈ 110 CSS lines | ~150 lines |
| Badge tone decision | 2 maps (`STATUS_TONE` onboarding, `BADGE_TONES` payments) + per-screen badge class decisions at 5 sites (1 ternary at `home-view.ts:113`; fixed compositions at `cart-view.ts:372`, `checkout-view.ts:342`, `store-entry-view.ts:210`, `exit-pass-view.ts:196`) | ~30 lines |
| Announcer / `role="status"` region | 16 `role="status"` occurrences in 8 views; `announce()` in cart (6 lines), scanner (7), metrics (3); payments keeps a 54-line focus router | ~80 lines, one dead region |
| Skeleton composition (`at-skeleton` inside `at-surface`/`aria-hidden`) | 6 views (checkout, store-entry, exit-pass, onboarding, payments, metrics) | ~45 lines |
| Screen shell CSS | 13 files | 78 lines (6 per file) |

### 3. Feature CSS — measured duplicated lines

34 declaration-block groups repeat across at least two feature files; **260 duplicate
lines** beyond the first copy (2, 3, or 5 properties each). The largest groups:

| Repeated block | Copies / files | Notes |
|---|---|---|
| Focus ring `outline: 3px solid var(--color-focus); outline-offset: 2px` | 18× / 8 files | should be one rule in `components.css` or rely on `base.css:70-73` |
| Screen shell (`100dvh`, `30rem`, grid rows) | 13× / 13 files (8 with `auto 1fr`, 4 with `auto 1fr auto`, 1 custom) | see above |
| Hint/meta text (`margin:0; font-size:--text-small; color:--color-ink-subtle`) | 7× / 6 files | candidate `.at-hint` |
| Field stack (`display:grid; gap:--space-2; min-inline-size:0`) | 5× / 5 files | candidate `.at-field` |
| Input surface (12 properties: size, border, radius, surface, font) | near-identical in all 6 input blocks | candidate `.at-input` |
| Section title (`--font-text; --text-small; 600; letter-spacing:0`) | 3× / 3 files | candidate `.at-section-title` |
| Error notice (`danger-soft` + `radius-md` + danger text) | 2× / 2 files (one with the undefined token) | candidate `.at-notice--danger` |
| Empty overrides (`justify-items:start; padding-inline:0; text-align:start`) | 2× / 2 files | passed as className on the empty-state builder |
| Primary-disabled (`opacity:.5; box-shadow:none; cursor:not-allowed`) | 2× / 2 files | belongs to `.at-button[aria-disabled]` in `components.css` |

Additionally, 23 `outline: none` declarations in 13 files hide the ring on the
programmatically focused `h1`/`h2`; that is a single intent copied 23 times.

### 4. Boundaries, reuse and injection

- **Feature → feature imports: 0.** Verified by scanning every import in
  `apps/pwa/src/features/**`; enforced by ESLint boundaries and
  `tests/architecture/import-boundaries.test.ts` ("PWA feature isolation").
- **`ui/` stays dependency-free.** No import from `app/`, `features/`, `services/` or `i18n`;
  only internal modules, fonts and `uqr` (`ui/qr.ts`). Enforced by the same architecture test.
- **`app/` repeats UI helpers** (`app-menu.ts` defines its own `el`/`icon` although `app/` may
  import `ui/`), and `app/shell-message.ts` emits HTML strings.
- **HTML-string injection:** 11 assignments, all static: `wordmark.innerHTML = logoMarkSvg`
  (9 views), `` `<div …>${logoMarkSvg}</div>` `` and an icon markup string
  (`shell-message.ts:31,38`). `logoMarkSvg` is a compile-time constant and the icon name comes
  from a closed `Record`; no API/user data reaches `innerHTML`. `renderQrSvg` builds DOM nodes
  and `el(..., text)` uses `textContent`, so the QR payload and all copy are safe. Risk: low.
  It still contradicts the rule the new `ui/dom.ts` states ("text through `textContent`,
  never an HTML string") and the inline `style="--icon: …"` in `shell-message.ts:38`.
- **Inline styles:** 14 `.style.setProperty()` calls. 12 are the DESIGN-sanctioned icon token
  wiring (`node.style.setProperty('--icon', …)`), 2 are data-driven CSS variables:
  `exit-pass-view.ts:111` (`--refresh-ms`) and `merchant-metrics-view.ts:382` (`--bar-height`).
- **Dead/missing primitives:** `.at-bezel` + `.at-bezel__core` (0 uses), `.at-scan-button`
  (0), `.at-ticket__row` (0), `.at-row--new` (0), `.at-icon-button--filled` (0),
  `.at-band__eyebrow` (0) are defined in `components.css` but never used; conversely
  `.at-button--small` is used by 3 screens but never defined (each screen styles it locally,
  and staff sets 40 px). `.at-qr` has no CSS (sizing comes from feature classes).

## Accessibility risks

Verified in source (not in a browser):

- **Focus management: good.** The router moves focus to the new screen's `h1` after every
  navigation (`router.ts:167`, `:220-225`), and 6 screens re-focus their heading after an
  async state change (`checkout:102`, `exit-pass:88`, `merchant-auth:438`, `onboarding:377`,
  `staff-shell:197`, `store-entry:81`). Cart keeps keyboard users in the list after removing
  a row and restores focus to the undo target (`cart-view.ts:191,203`).
- **Icon-only controls: all named.** The 8 icon-only controls initialised by feature/app code
  all set `aria-label`: cart back (`cart-view.ts:416`) and remove (`:378`), metrics back
  (`merchant-metrics-view.ts:190`), payments back (`merchant-payments-view.ts:159`), scanner
  torch (`scanner-view.ts:458` via `iconButton`) and scanner manual-entry button (`:489`,
  locally styled 64 px), app-menu close (`app-menu.ts:190`) and trigger (`:233`). The
  stepper's ± buttons are labelled through `at-quantity-stepper` attributes (covered by
  `elements.test.ts`). No unnamed icon-only control found.
- **Announcements: partial.** One toast live region (`toast-region.ts:28-30`, polite, danger =
  `alert`); `role="status"` in 8 views; `role="timer"` on the checkout countdown
  (`checkout-view.ts:359`, so it does not spam). Gaps: checkout's status region is never
  written (dead code — state changes are announced only by the heading focus); home's async
  store list and cart's connectivity/locked notices are not announced; exit-pass QR rotation
  is silent (arguably correct, it would be noise).
- **Touch targets: one violation.** Everything interactive is ≥ 44 px except
  `.staff-shell__band .at-button--small { min-block-size: 2.5rem }`
  (`staff-shell.css:16` = 40 px). The primary actions are 56 px (`--tap-primary`) and the
  scanner dock controls 64 px.
- **Semantics:** `<dialog>` for sheets (focus trap, Esc, inert background), `<ul>/<ol>` for
  rows/steps, `<dl>` for facts, `<details>/<summary>` for disclosures, `aria-current="page"`
  in the menu. No ARIA role misuse found.
- **Text at 200 %: not verified.** Static risks: the scanner chip is `white-space: nowrap` +
  ellipsis (`scanner.css:159-165`), the app-menu rows rely on a container query
  (`shell.css:60-78`) — the latter is good practice; the rest of the layouts use rem/grid and
  should reflow, but this needs a real 360 px / 200 % check.
- **Reduced motion:** every `@keyframes` in feature CSS has a `prefers-reduced-motion`
  counterpart except the exit-pass progress drain, which in reduce mode keeps a full-duration
  animation (`exit-pass.css:308-316`) — it is informative, but it is still motion. All
  durations collapse to ~1 ms via `tokens.css:214-220`.
- **Reduced transparency:** only the dock handles `prefers-reduced-transparency`
  (`components.css:558`); the 4 scanner blur surfaces do not.
- **Contrast: not verified.** All pairs are documented as measured in `DESIGN.md:72-88`;
  this audit did not recompute them. The undefined `--color-danger-text` makes two error
  messages inherit body ink instead of the danger colour (`merchant-onboarding.css:189`,
  `staff-shell.css:80`) — likely still readable, but the semantic colour is lost and the
  declaration is invalid at computed-value time.

## Reusable primitives proposal

Few, named, purpose-built. `ui/dom.ts` + `ui/patterns.ts` are the right homes (an untracked,
uncommitted version of both already exists in the working tree — see Method). These are
shared-UI changes and per `AGENTS.md` §4.4 should land as their own PR before any screen
migration.

| # | Primitive (signature sketch) | Adopters | Est. LOC saved | Migration risk |
|---|---|---|---|---|
| 1 | `el<K>(tag, className?, text?)` and `icon(name)` in `ui/dom.ts` | all 13 views + `app/app-menu.ts` + `shell-message.ts` | ~170 | **Low.** Pure move; behaviour identical (`textContent`, `aria-hidden`). Update imports only; existing tests keep passing. |
| 2 | `createWordmark(appName): HTMLElement` (adds the static mark, no innerHTML from callers) | 9 views + `shell-message.ts` | ~25 | **Low.** Removes 11 HTML-string assignments; the SVG stays a trusted constant. |
| 3 | `createBand({ appName, className?, actions?, store?, aside?, title?, titleClassName?, lede? })` | 11 screens with a band | ~130–150 (of ~209) | **Medium.** 11 variants exist: wordmark vs back-link vs chip-only; loading skeleton chip (`store?: null`); aside badge/check; title-less error/loading bands; one band-less screen (scanner) stays out. Must preserve feature classes (`.cart__band`) and the `h1` focus contract; tests query `.at-band__top`, `.at-chip`, `h1`. |
| 4 | `createEmptyState({ icon, title, body, className?, level?, aside?, action? })` | cart (2), checkout (2), exit-pass (1), scanner (1), store-entry (1), metrics (3), payments (1) | ~55 | **Medium.** Metrics uses `h2` (its `h1` is in the band) → needs `level`; metrics/payments need start alignment via className; some states append a summary/list before the action (`aside`). |
| 5 | `createField({ id, name, label, hint?, error?, type, autocomplete, inputmode?, maxLength?, required?, value? })` + `.at-field` / `.at-input` CSS | checkout, scanner, merchant-auth (3 fields), onboarding (2), payments (4), staff-shell (2) = 6 screens, 13 fields | ~110 (≈40 TS + ≈70 CSS) | **Medium–high.** Touches autofill hints, `aria-describedby`/`aria-invalid` wiring, error-focus behaviour and 4 different input personalities (tel, code, email/password, secrets). Do after primitives 1–4. |
| 6 | `announce(region, text)` / `createAnnouncer()` (clear-then-rAF, as cart/scanner already do) | cart, scanner, metrics, checkout (replaces dead region), home/exit-pass optional | ~20 | **Low.** One behaviour to preserve: re-announcing the same text needs the node to be replaced after a frame. |
| 7 | `.at-screen` layout class (screen shell + `auto/1fr[/auto]` variants) in `components.css` | all 13 CSS files | ~65 | **Low.** CSS-only; one class plus a modifier. Keep `.cart`, `.home` etc. for feature overrides. |
| 8 | *(Optional, defer)* `badgeTone(tone, text, icon?)` to replace the 2 maps + the per-screen badge class choices | 7 screens | ~30 | **Low**, but semantic tone is per-state; do only if #3–#5 do not already absorb it. |

Total realistic saving: **≈550–650 lines (~7 % of the 8,371 feature TS+CSS lines)** plus one
fewer copy of each accessibility rule (focus ring, h1 focus contract, icon labelling).

Deliberately **not** proposed: a generic `utils.ts`; a CSS utility framework; extracting
every repeated 2–3 property block; changing any token value.

## Recommended first migration

**Migrate `store-entry` (`/s/:storeCode`) first.**

Why this screen:

- **Lowest behaviour risk among high-payoff screens.** One async read (`StoreEntryService.enter`),
  one connectivity retry, one navigation to the scanner, no camera, no timers, no money
  state machine, no optimistic edits. Compare cart (debounced quantities + undo + offline
  flush), checkout (payment state machine) and scanner (camera hardware).
- **Highest reuse proof per line.** It exercises 4 of the 7 proposed primitives — `el`/`icon`,
  the band (including the loading chip skeleton and the title-less error band), the empty
  state (3 error variants), and the wordmark — and it does so on all 4 states in one 312-line
  view. The band it validates is the same builder 11 screens need.
- **The tests pin the DOM contract**, so a faithful extraction is verifiable without
  rewriting assertions: `store-entry.test.ts` asserts `.at-chip` text, `ol li .at-row__title`,
  `.store-entry__demo-note` text, `aria-busy` on the host, the focused `h1`, and
  `aria-describedby` on the start button.

Files the migration would touch:

| File | Change |
|---|---|
| `apps/pwa/src/ui/dom.ts` | new (or adopt the uncommitted one): `el`, `icon` |
| `apps/pwa/src/ui/patterns.ts` | new: `createWordmark`, `createBand`, `createEmptyState` |
| `apps/pwa/src/ui/components.css` | add `.at-band__chip-skeleton` (or keep the feature class) — shared-UI PR first |
| `apps/pwa/src/ui/index.ts` | export the builders |
| `apps/pwa/src/features/store-entry/store-entry-view.ts` | replace the 10-line helpers, the 17-line `band()`, skeleton and empty-state blocks with calls; keep services/state untouched |
| `apps/pwa/src/features/store-entry/store-entry.css` | delete only rules the builder replaces (the chip skeleton, if promoted) — keep screen-specific layout |
| `apps/pwa/src/features/store-entry/store-entry.test.ts` | expected: **no changes** (same DOM contract); if a selector changes, update it in the same PR |
| `apps/pwa/src/ui/dom.test.ts`, `apps/pwa/src/ui/patterns.test.ts` | new primitive tests |

Tests that must stay green:

- `apps/pwa/src/features/store-entry/store-entry.test.ts` — 12 tests (4 service, 8 screen).
- `apps/pwa/src/ui/dom.test.ts`, `apps/pwa/src/ui/patterns.test.ts` — new.
- `tests/architecture/import-boundaries.test.ts` — proves `ui/` still imports no copy/features.
- `e2e/store-entry.spec.ts` — 4 tests (first visit, return visit, unknown store, offline/retry).
- `e2e/app-shell.spec.ts`, `cart.spec.ts`, `checkout.spec.ts`, `exit-pass.spec.ts`,
  `merchant-onboarding.spec.ts`, `navigation.spec.ts`, `scanner.spec.ts`,
  `scanner.camera.spec.ts` — all enter via `/s/demo` (9 specs), so a store-entry regression
  breaks the whole journey.

Acceptance: identical rendered DOM/classes for all 4 states, no local `function el<`/`icon(`
left in the view, `createBand`/`createEmptyState` used, typecheck + lint + unit + e2e green,
screenshots at 360×780 light/dark unchanged.

Note: **the working tree already contains an uncommitted store-entry migration** to
`ui/dom.ts` + `ui/patterns.ts` (109 changed lines in `store-entry-view.ts`, +8 in
`components.css`, +3 in `ui/index.ts`, per `git diff --stat`). Treat that as the candidate implementation of this recommendation: review
it against the acceptance criteria rather than starting a parallel migration.

Runner-ups, for the record: `home` is the smallest (123 lines) but proves little (band +
wordmark only, no empty state, no async state machine) — good follow-up #2; `privacy` is
static and proves even less; `cart`/`checkout` have the largest payoff (band, rows, empty,
dock/ticket) but the highest behavioural risk and should come after the primitives are proven.

## Risks and non-goals

Risks:

- **Static audit.** Counts are textual/source measurements; no runtime verification, no
  browser, no Lighthouse. Contrast ratios, 200 % text, INP/CLS and dark mode are "not
  verified", not "passed".
- **Moving working tree.** Another task was editing `ui/dom.ts`, `ui/patterns.ts`,
  `store-entry-view.ts`, `store-entry.css`, `components.css`, `ui/index.ts` during this audit.
  All numbers are HEAD `0c7e24c`; re-run the scripts after that work lands.
- **Extraction can change DOM accidentally.** The band/empty builders must not rename classes
  or reorder nodes that tests and CSS depend on (`.at-band__top`, `.at-chip`, `h1.tabIndex=-1`,
  `.at-empty__icon` before the heading). Keep the migration diff mechanical.
- **Shared-UI churn.** Per `AGENTS.md` §4.4 the primitives are their own issue; landing them
  inside a screen issue would violate the workflow.
- **`createField` is the riskiest primitive** (autofill, inputmode, error focus, 4 input
  personalities); schedule it last and test each field with its screen test.
- **Band variants are not all alike.** The builder must stay options-based, not become a
  god component; the scanner (camera screen) and verify-pass (staff head) legitimately do not
  use it.

Non-goals:

- No visual redesign, no token value changes, no new type scale. Camera black / QR paper white
  are legitimate design exceptions but should become named tokens in a separate DESIGN change,
  not literals in feature CSS.
- Not migrating merchant screens first (larger views, fewer shared primitives exercised).
- Not extracting every repeated CSS declaration into classes; the goal is 8 named shared
  things, not a utility layer.
- No copy changes; all strings stay in `apps/pwa/src/i18n/es-MX.ts`.
- No changes to domain/application code, services or contracts.
