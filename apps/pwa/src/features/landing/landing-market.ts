import type { ViewContext } from '../../app/feature';
import { el, icon } from '../../ui';
import { MARKET_FIGURES, type MarketAsOfPrecision, type MarketFigure } from './market-figures';
import './landing-market.css';

/** Section id and URL fragment (`/#mercado`). */
export const MARKET_SECTION_ID = 'mercado';

type MarketCopy = ViewContext['strings']['market'];

const MONTH_YEAR = new Intl.DateTimeFormat('es-MX', {
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

const DAY_MONTH_YEAR = new Intl.DateTimeFormat('es-MX', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

/** Reads a YYYY-MM-DD date as UTC midnight, so the visible day never shifts with the reader's zone. */
function asUtcDate(iso: string): Date {
  const [year, month, day] = iso.split('-').map(Number);
  return new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1, day ?? 1));
}

/** The visible as-of date: "2024", "noviembre de 2025" or "31 de diciembre de 2025". */
export function formatAsOf(iso: string, precision: MarketAsOfPrecision): string {
  const date = asUtcDate(iso);
  if (precision === 'year') return String(date.getUTCFullYear());
  return (precision === 'month' ? MONTH_YEAR : DAY_MONTH_YEAR).format(date);
}

/** The visible publication date: "28 de septiembre de 2026". */
export function formatPublishedOn(iso: string): string {
  return DAY_MONTH_YEAR.format(asUtcDate(iso));
}

/**
 * Builds the "El mercado" section (#419) from the figure register and the es-MX copy.
 * Rendered after "Para quién es" and before the demo accounts, with one line in
 * `LandingView.render()`.
 */
export function marketSection(context: ViewContext): HTMLElement {
  return createMarketSection(context.strings.market, MARKET_FIGURES);
}

/**
 * Pure builder, exported for the tests that prove every visible number, date and source comes
 * from `figures` instead of literals in this file. Each tile is a `<dt>` (number + label) and
 * `<dd>` (definition, as-of date, source link) group inside one `<dl>`: a screen reader reads the
 * number and what it means together, in source order.
 */
export function createMarketSection(copy: MarketCopy, figures: readonly MarketFigure[]): HTMLElement {
  const section = el('section', 'landing__section landing__market');
  section.id = MARKET_SECTION_ID;
  section.setAttribute('aria-labelledby', 'landing-market-title');

  const heading = el('h2', 'landing__section-title landing__market-title', copy.title);
  heading.id = 'landing-market-title';
  heading.tabIndex = -1;

  const list = el('dl', 'landing__market-figures');
  for (const figure of figures) list.append(figureItem(copy, figure));

  const sheet = el('div', 'landing__market-sheet');
  sheet.append(list, notMeasuredNote(copy));

  section.append(heading, el('p', 'landing__section-lede', copy.lede), sheet);
  revealLinkedSection(section);
  return section;
}

function figureItem(copy: MarketCopy, figure: MarketFigure): HTMLElement {
  const group = el('div', 'landing__market-figure');
  group.dataset['figureId'] = figure.id;

  const term = el('dt', 'landing__market-term');
  term.append(
    el('span', 'landing__market-value', figure.value),
    el('span', 'landing__market-label', figure.label),
  );

  const foot = el('div', 'landing__market-foot');
  foot.append(
    el(
      'p',
      'landing__market-asof',
      copy.asOf[figure.asOfPrecision](formatAsOf(figure.asOf, figure.asOfPrecision)),
    ),
    sourceLink(copy, figure),
  );

  const detail = el('dd', 'landing__market-detail');
  detail.append(el('p', 'landing__market-definition', figure.definition), foot);

  group.append(term, detail);
  return group;
}

function sourceLink(copy: MarketCopy, figure: MarketFigure): HTMLAnchorElement {
  const link = el('a', 'landing__market-source');
  link.href = figure.sourceUrl;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';

  // A small external-link cue; the accessible hint says it opens in a new tab.
  const arrow = icon('arrow-right');
  arrow.classList.add('landing__market-source-arrow');

  link.append(
    el(
      'span',
      'landing__market-source-text',
      copy.source(figure.sourceName, formatPublishedOn(figure.publishedOn)),
    ),
    el('span', 'at-visually-hidden', ` (${copy.opensInNewTab})`),
    arrow,
  );
  return link;
}

function notMeasuredNote(copy: MarketCopy): HTMLElement {
  const note = el('p', 'landing__market-note');
  const symbol = el('span', 'landing__market-note-icon');
  symbol.append(icon('info'));
  const text = el('span', 'landing__market-note-text');
  text.append(
    el('strong', 'landing__market-note-label', `${copy.notMeasured.label}: `),
    document.createTextNode(copy.notMeasured.text),
  );
  note.append(symbol, text);
  return note;
}

/**
 * Makes `/#mercado` a working deep link. The router mounts the screen, resets the scroll to the
 * top and focuses the page's h1, so the reveal waits one frame, then focuses the section heading
 * (without scrolling) and brings the section into view. `behavior: 'auto'` keeps the jump instant
 * rather than animated, so it respects `prefers-reduced-motion`; a plain `/` visit is untouched.
 */
function revealLinkedSection(section: HTMLElement): void {
  const hash = `#${MARKET_SECTION_ID}`;
  if (typeof window === 'undefined' || window.location.hash !== hash) return;
  const reveal = (): void => {
    if (!section.isConnected || window.location.hash !== hash) return;
    section.querySelector<HTMLElement>('.landing__market-title')?.focus({ preventScroll: true });
    section.scrollIntoView?.({ block: 'start', behavior: 'auto' });
  };
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(reveal);
  else setTimeout(reveal, 0);
}
