import type { ViewContext } from '../../app/feature';
import { el, formatMoney, icon } from '../../ui';
import {
  TEST_CATALOG,
  TEST_CATALOG_UNKNOWN_CODE,
  type TestCatalogProduct,
  type TestCatalogStore,
} from './test-catalog';
import { catalogBarcodeSvg } from './test-catalog-barcodes.generated';

type Copy = ViewContext['strings']['testGuide'];
type PathCopy = Copy['paths']['items'][number];

/**
 * "Guía de pruebas" (`/#pruebas`, #418): the judges' map of Al Tiro on the public landing. It says
 * what they need, lists the curated test catalog (typed data synced to the demo seed) and walks
 * them through six paths with the action and "Debes ver" for every step.
 *
 * The section lives in its own module so the market-study section (#419) can land in the same view
 * without touching it: `LandingView.render()` adds exactly one line (`testGuideSection(context)`),
 * the hero's quiet link comes from `guideHeroLink`, and the arrival scroll from
 * `revealTestGuideOnArrival`. No new runtime dependency and no shared UI change: CSS lives in
 * `landing-test-guide.css`, loaded with the landing chunk (`index.ts`).
 */

/** The quiet hero link next to "Probar la demo": native hash scroll, so the router stays out. */
export function guideHeroLink(context: ViewContext): HTMLAnchorElement {
  const link = el('a', 'landing__guide-link', context.strings.testGuide.heroLink);
  link.href = '#pruebas';
  // The router intercepts same-origin anchors and re-renders the screen, which would undo the
  // scroll: this is an in-page jump, so the browser should handle it.
  link.dataset['router'] = 'off';
  return link;
}

/**
 * Lands on the guide when the visitor arrives at `/#pruebas` (a link from the README, another
 * page, or a reload). The router paints the screen, scrolls to the top and focuses the h1 first,
 * so the reveal waits two frames and then focuses the guide heading and scrolls it into view.
 */
export function revealTestGuideOnArrival(): void {
  if (typeof window === 'undefined' || window.location.hash !== '#pruebas') return;
  const reveal = (): void => {
    const section = document.getElementById('pruebas');
    const heading = document.getElementById('landing-guide-title');
    if (!section || !heading) return;
    heading.focus({ preventScroll: true });
    section.scrollIntoView({ block: 'start' });
  };
  requestAnimationFrame(() => requestAnimationFrame(reveal));
}

/** The whole section; the one call `LandingView.render()` makes. */
export function testGuideSection(context: ViewContext): HTMLElement {
  const copy = context.strings.testGuide;
  const section = el('section', 'landing__section landing__guide');
  section.id = 'pruebas';
  section.setAttribute('aria-labelledby', 'landing-guide-title');

  const heading = el('h2', 'landing__section-title landing__guide-title', copy.title);
  heading.id = 'landing-guide-title';
  // Focus target for the direct `/#pruebas` arrival; not a tab stop.
  heading.tabIndex = -1;

  section.append(
    heading,
    el('p', 'landing__section-lede landing__guide-lede', copy.lede),
    guideNav(copy),
    needsBlock(copy),
    catalogBlock(copy),
    pathsBlock(copy),
    troubleBlock(copy),
  );
  return section;
}

/** In-page index to the four blocks, with native anchors (no router interception). */
function guideNav(copy: Copy): HTMLElement {
  const nav = el('nav', 'landing__guide-nav');
  nav.setAttribute('aria-label', copy.nav.label);
  const list = el('ul', 'landing__guide-nav-list');
  const links: readonly [string, string][] = [
    ['#que-necesitas', copy.nav.needs],
    ['#catalogo-de-prueba', copy.nav.catalog],
    ['#caminos-de-prueba', copy.nav.paths],
    ['#si-algo-no-sale', copy.nav.trouble],
  ];
  for (const [href, label] of links) {
    const item = el('li', 'landing__guide-nav-item');
    item.append(inPageLink(href, label, 'landing__guide-nav-link'));
    list.append(item);
  }
  nav.append(list);
  return nav;
}

/** A same-page anchor the router must not intercept. */
function inPageLink(href: string, label: string, className: string): HTMLAnchorElement {
  const link = el('a', className, label);
  link.href = href;
  link.dataset['router'] = 'off';
  return link;
}

function block(
  id: string,
  titleId: string,
  title: string,
  lede: string | null,
  className: string,
): { section: HTMLElement; heading: HTMLElement } {
  const section = el('section', `landing__guide-block ${className}`);
  section.id = id;
  section.setAttribute('aria-labelledby', titleId);
  const heading = el('h3', 'landing__guide-subtitle', title);
  heading.id = titleId;
  section.append(heading);
  if (lede !== null) section.append(el('p', 'landing__guide-lede', lede));
  return { section, heading };
}

// ---------------------------------------------------------------------------------------------
// Qué necesitas
// ---------------------------------------------------------------------------------------------

function needsBlock(copy: Copy): HTMLElement {
  const { section } = block(
    'que-necesitas',
    'landing-guide-needs-title',
    copy.needs.title,
    null,
    'landing__guide-needs',
  );

  const items = el('ul', 'landing__guide-needs-list');
  for (const item of copy.needs.items) items.append(el('li', 'landing__guide-needs-item', item));

  const stores = el('div', 'landing__guide-stores');
  stores.append(el('h4', 'landing__guide-stores-title', copy.needs.storesTitle));
  const storeList = el('ul', 'landing__guide-store-list');
  for (const store of copy.needs.stores) {
    const row = el('li', 'landing__guide-store-row');
    const badge = el('span', 'landing__guide-store-code', store.code);
    badge.setAttribute('aria-hidden', 'true');
    const name = el('span', 'landing__guide-store-name', store.name);
    const mode = el('span', 'landing__guide-store-mode', store.mode);
    row.append(badge, name, mode);
    storeList.append(row);
  }
  stores.append(storeList, el('p', 'landing__guide-note landing__guide-amount', copy.needs.amount));
  section.append(items, stores);
  return section;
}

// ---------------------------------------------------------------------------------------------
// Catálogo de prueba
// ---------------------------------------------------------------------------------------------

function copyValue(value: string, label: string, copy: Copy['catalog']['copy']): HTMLElement {
  const element = document.createElement('at-copy-value');
  element.setAttribute('value', value);
  element.setAttribute('label', label);
  element.setAttribute('copied-label', copy.copied);
  element.setAttribute('fallback-label', copy.fallback);
  return element;
}

/** The inline EAN-13 SVG (generated at build time, no encoder in the bundle). */
function barcodeSlot(code: string): HTMLElement | null {
  const markup = catalogBarcodeSvg(code);
  if (markup === null) return null;
  const slot = el('span', 'landing__guide-barcode-slot');
  // Trusted, build-time generated SVG markup (scripts/generate-test-catalog-svgs.mjs).
  slot.innerHTML = markup;
  return slot;
}

function storeChips(stores: readonly TestCatalogStore[], copy: Copy): HTMLElement {
  const wrap = el('span', 'landing__guide-stores-chips');
  for (const store of stores) {
    const chip = el('span', 'landing__guide-store-chip', store);
    chip.dataset['store'] = store;
    chip.setAttribute('aria-label', copy.catalog.storeAria(store));
    wrap.append(chip);
  }
  return wrap;
}

function catalogRow(product: TestCatalogProduct, copy: Copy): HTMLElement {
  const row = el('tr', 'landing__guide-row');

  const name = el('th', 'landing__guide-product', product.name);
  name.scope = 'row';

  const code = el('td', 'landing__guide-code');
  code.dataset['label'] = copy.catalog.columns.code;
  const price = el('td', 'landing__guide-price');
  price.dataset['label'] = copy.catalog.columns.price;

  if (product.kind === 'unit' && product.barcode !== null && product.priceCentavos !== null) {
    const copyElement = copyValue(
      product.barcode,
      copy.catalog.copy.code(product.barcode),
      copy.catalog.copy,
    );
    const line = el('span', 'landing__guide-code-row');
    line.append(copyElement);
    code.append(line);
    const barcode = barcodeSlot(product.barcode);
    if (barcode !== null) code.append(barcode);
    price.append(el('span', 'landing__guide-price-main', formatMoney(product.priceCentavos)));
  } else {
    // Weighed produce: two scale labels (500 g and 1 kg), each a code and a line total.
    for (const label of product.labels) {
      const weight = copy.catalog.scaleWeight(label.grams);
      const line = el('span', 'landing__guide-code-row');
      line.append(el('span', 'landing__guide-weight', weight));
      line.append(copyValue(label.code, copy.catalog.copy.scale(weight, label.code), copy.catalog.copy));
      code.append(line);
      const barcode = barcodeSlot(label.code);
      if (barcode !== null) code.append(barcode);
      if (product.pricePerKgCentavos !== null) {
        price.append(
          el(
            'span',
            'landing__guide-price-total',
            copy.catalog.weightPrice(weight, formatMoney(label.totalCentavos)),
          ),
        );
      }
    }
    if (product.pricePerKgCentavos !== null) {
      price.prepend(
        el(
          'span',
          'landing__guide-price-main',
          copy.catalog.pricePerKg(formatMoney(product.pricePerKgCentavos)),
        ),
      );
    }
  }

  const aisle = el('td', 'landing__guide-aisle', product.aisle);
  aisle.dataset['label'] = copy.catalog.columns.aisle;
  const store = el('td', 'landing__guide-store');
  store.dataset['label'] = copy.catalog.columns.store;
  store.append(storeChips(product.stores, copy));
  const probe = el('td', 'landing__guide-probe');
  probe.dataset['label'] = copy.catalog.columns.probe;
  if (product.probe === 'requires-check') {
    // The visible tag Path 4 points at; the policy decides the check, not the tag.
    probe.append(el('span', 'landing__guide-badge', copy.catalog.reviewBadge));
  }
  probe.append(el('span', 'landing__guide-probe-text', copy.catalog.probes[product.probe]));

  row.append(name, code, price, aisle, store, probe);
  return row;
}

/** The synthetic "no encontrado" row: a valid code that is in no store's catalog. */
function unknownRow(copy: Copy): HTMLElement {
  const row = el('tr', 'landing__guide-row landing__guide-row--unknown');
  const name = el('th', 'landing__guide-product', copy.catalog.unknown.name);
  name.scope = 'row';

  const code = el('td', 'landing__guide-code');
  code.dataset['label'] = copy.catalog.columns.code;
  code.append(
    copyValue(
      TEST_CATALOG_UNKNOWN_CODE,
      copy.catalog.copy.code(TEST_CATALOG_UNKNOWN_CODE),
      copy.catalog.copy,
    ),
  );

  const price = el('td', 'landing__guide-price', copy.catalog.unknown.price);
  price.dataset['label'] = copy.catalog.columns.price;
  const aisle = el('td', 'landing__guide-aisle', copy.catalog.unknown.aisle);
  aisle.dataset['label'] = copy.catalog.columns.aisle;
  const store = el('td', 'landing__guide-store');
  store.dataset['label'] = copy.catalog.columns.store;
  store.append(storeChips(['demo'], copy));
  const probe = el('td', 'landing__guide-probe');
  probe.dataset['label'] = copy.catalog.columns.probe;
  probe.append(el('span', 'landing__guide-probe-text', copy.catalog.unknown.probe));

  row.append(name, code, price, aisle, store, probe);
  return row;
}

function catalogBlock(copy: Copy): HTMLElement {
  const { section } = block(
    'catalogo-de-prueba',
    'landing-guide-catalog-title',
    copy.catalog.title,
    copy.catalog.lede,
    'landing__guide-catalog',
  );

  const wrap = el('div', 'landing__guide-table-wrap');
  const table = el('table', 'landing__guide-table');
  table.append(el('caption', 'at-visually-hidden', copy.catalog.caption));

  const head = document.createElement('thead');
  const headRow = document.createElement('tr');
  const columns: readonly [keyof Copy['catalog']['columns'], string][] = [
    ['product', 'landing__guide-product'],
    ['code', 'landing__guide-code'],
    ['price', 'landing__guide-price'],
    ['aisle', 'landing__guide-aisle'],
    ['store', 'landing__guide-store'],
    ['probe', 'landing__guide-probe'],
  ];
  for (const [key, className] of columns) {
    const th = el('th', className, copy.catalog.columns[key]);
    th.scope = 'col';
    headRow.append(th);
  }
  head.append(headRow);

  const body = document.createElement('tbody');
  for (const product of TEST_CATALOG) body.append(catalogRow(product, copy));
  body.append(unknownRow(copy));
  table.append(head, body);
  wrap.append(table);

  const sheet = el('a', 'at-button at-button--secondary landing__guide-sheet', copy.catalog.sheet);
  sheet.href = '/codigos-demo.html';
  // A static HTML page outside the SPA: open it in a new tab and keep the router out of it.
  sheet.target = '_blank';
  sheet.rel = 'noopener noreferrer';
  sheet.dataset['router'] = 'off';
  sheet.prepend(icon('qr-code'));
  const sheetRow = el('div', 'landing__guide-sheet-row');
  sheetRow.append(sheet, el('p', 'landing__guide-note', copy.catalog.sheetHint));

  section.append(
    wrap,
    el('p', 'landing__guide-note', copy.catalog.katiNote),
    el('p', 'landing__guide-note', copy.catalog.unknownNote),
    sheetRow,
  );
  return section;
}

// ---------------------------------------------------------------------------------------------
// Caminos de prueba
// ---------------------------------------------------------------------------------------------

function stepsList(path: PathCopy, copy: Copy): HTMLElement {
  const list = el('ol', 'landing__guide-steps');
  list.setAttribute('aria-label', `${path.title}: ${copy.paths.stepsLabel}`);
  for (const step of path.steps) {
    const item = el('li', 'landing__guide-step');
    const action = el('p', 'landing__guide-action', step.action);
    const expect = el('p', 'landing__guide-expect');
    expect.append(
      el('span', 'landing__guide-expect-label', copy.paths.expectLabel),
      el('span', 'landing__guide-expect-text', step.expect),
    );
    item.append(action, expect);
    list.append(item);
  }
  return list;
}

function outcomesBlock(path: PathCopy, copy: Copy): HTMLElement | null {
  if (!('outcomes' in path) || path.outcomes === undefined) return null;
  const wrap = el('div', 'landing__guide-outcomes');
  wrap.append(el('h4', 'landing__guide-outcomes-title', copy.paths.outcomesTitle));
  const list = el('dl', 'landing__guide-outcome-list');
  for (const outcome of path.outcomes) {
    const row = el('div', 'landing__guide-outcome');
    row.append(
      el('dt', 'landing__guide-outcome-title', outcome.title),
      el('dd', 'landing__guide-outcome-how', outcome.how),
    );
    list.append(row);
  }
  wrap.append(list);
  return wrap;
}

function pathItem(path: PathCopy, index: number, copy: Copy): HTMLElement {
  const item = el('li', 'landing__guide-path-item');
  const details = document.createElement('details');
  details.className = 'landing__guide-path';
  details.id = path.id;
  // The first path opens so the pattern (action + "Debes ver") is visible without a tap.
  if (index === 0) details.open = true;

  const summary = el('summary', 'landing__guide-path-summary');
  summary.append(
    el('span', 'landing__guide-path-title', path.title),
    el('span', 'landing__guide-path-meta', path.meta),
    icon('caret-right'),
  );

  const body = el('div', 'landing__guide-path-body');
  body.append(el('p', 'landing__guide-path-intro', path.summary), stepsList(path, copy));
  const outcomes = outcomesBlock(path, copy);
  if (outcomes !== null) body.append(outcomes);
  if ('note' in path && path.note !== undefined) {
    body.append(el('p', 'landing__guide-note landing__guide-path-note', path.note));
  }

  details.append(summary, body);
  item.append(details);
  return item;
}

function pathsBlock(copy: Copy): HTMLElement {
  const { section } = block(
    'caminos-de-prueba',
    'landing-guide-paths-title',
    copy.paths.title,
    copy.paths.lede,
    'landing__guide-paths-block',
  );
  const list = el('ol', 'landing__guide-paths');
  copy.paths.items.forEach((path, index) => list.append(pathItem(path, index, copy)));
  section.append(list);
  return section;
}

// ---------------------------------------------------------------------------------------------
// Si algo no sale
// ---------------------------------------------------------------------------------------------

function troubleBlock(copy: Copy): HTMLElement {
  const { section } = block(
    'si-algo-no-sale',
    'landing-guide-trouble-title',
    copy.trouble.title,
    copy.trouble.lede,
    'landing__guide-trouble',
  );
  const list = el('dl', 'landing__guide-trouble-list');
  for (const item of copy.trouble.items) {
    const row = el('div', 'landing__guide-trouble-row');
    row.append(
      el('dt', 'landing__guide-trouble-problem', item.problem),
      el('dd', 'landing__guide-trouble-fix', item.fix),
    );
    list.append(row);
  }
  section.append(list);
  return section;
}
