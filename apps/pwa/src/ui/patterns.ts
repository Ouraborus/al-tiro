/**
 * Builders for the patterns every screen repeats in the same shape: the monte band, the empty
 * state and the wordmark. They compose the classes in `components.css`, so feature CSS keeps
 * working and a feature never re-types the same markup.
 *
 * `ui/` owns no copy: every visible string arrives from the caller (`i18n/es-MX.ts`).
 */
import { logoMarkHtml } from './brand/logo-mark';
import { el, icon } from './dom';

/** Options of the monte band at the top of a screen (DESIGN.md, "Store band"). */
export interface BandOptions {
  /** App name next to the mark. */
  readonly appName: string;
  /** Extra feature class, e.g. `'cart__band'`. */
  readonly className?: string;
  /** Controls at the right of the top row: the app menu, a back link, a status chip. */
  readonly actions?: readonly HTMLElement[];
  /**
   * Store name chip above the title. `null` renders the loading skeleton chip; omit the field
   * for no chip at all.
   */
  readonly store?: string | null;
  /** Content before the title, such as a status badge or the "paid" mark. */
  readonly aside?: HTMLElement;
  /** Screen title (`h1`). Without a title the band has no body (loading and error bands). */
  readonly title?: string;
  /** Title class when it is not the display style, e.g. the loading band. */
  readonly titleClassName?: string;
  readonly lede?: string;
}

/** The wordmark: the mark plus the app name, with the mark drawn from the brand tokens. */
export function createWordmark(appName: string): HTMLElement {
  const wordmark = el('span', 'at-wordmark');
  // Trusted, static markup from `ui/brand/logo-mark.ts`; never user content.
  wordmark.innerHTML = logoMarkHtml;
  wordmark.append(appName);
  return wordmark;
}

/** The monte band: wordmark, trailing controls and, when there is a title, the heading block. */
export function createBand(options: BandOptions): HTMLElement {
  const band = el('header', options.className ? `at-band ${options.className}` : 'at-band');
  const top = el('div', 'at-band__top');
  top.append(createWordmark(options.appName));
  if (options.actions !== undefined && options.actions.length > 0) {
    const actions = el('div', 'at-band__actions');
    actions.append(...options.actions);
    top.append(actions);
  }
  band.append(top);

  if (options.title === undefined) return band;

  const body = el('div', 'at-band__body');
  if (options.store !== undefined) body.append(storeChip(options.store));
  if (options.aside !== undefined) body.append(options.aside);
  const title = el('h1', options.titleClassName ?? 'at-display', options.title);
  // Focused programmatically when the screen replaces the loading state, so it is announced.
  title.tabIndex = -1;
  body.append(title);
  if (options.lede !== undefined) body.append(el('p', 'at-band__lede', options.lede));
  band.append(body);
  return band;
}

function storeChip(store: string | null): HTMLElement {
  if (store === null) return el('span', 'at-skeleton at-band__chip-skeleton');
  const chip = el('span', 'at-chip');
  chip.append(icon('store'), store);
  return chip;
}

/** Options of an empty state: what happened, what to do next and the action that does it. */
export interface EmptyStateOptions {
  /** Icon token suffix, e.g. `'store'`, `'offline'`, `'check'`. */
  readonly icon: string;
  readonly title: string;
  readonly body: string;
  /** Extra feature class, e.g. `'cart__empty'`. */
  readonly className?: string;
  /** Content between the body and the action (a hint, a list of what is missing). */
  readonly aside?: HTMLElement;
  /** The action that resolves the state: a button or a link. */
  readonly action?: HTMLElement;
}

/** An empty, error or terminal state: icon, title (`h1`, focusable), body and optional action. */
export function createEmptyState(options: EmptyStateOptions): HTMLElement {
  const section = el('section', options.className ? `at-empty ${options.className}` : 'at-empty');
  const badge = el('span', 'at-empty__icon');
  badge.append(icon(options.icon));
  const title = el('h1', '', options.title);
  title.tabIndex = -1;
  section.append(badge, title, el('p', 'at-empty__body', options.body));
  if (options.aside !== undefined) section.append(options.aside);
  if (options.action !== undefined) section.append(options.action);
  return section;
}
