import { describe, expect, it, vi } from 'vitest';
import type { ViewContext } from '../../app/feature';
import { PATHS } from '../../app/paths';
import { testServices } from '../../app/test-support';
import { esMX } from '../../i18n/es-MX';
import { defineElements } from '../../ui';
import { DEMO_PASSWORD } from '../../app/demo-accounts';
import { LandingView } from './landing-view';
import { revealTestGuideOnArrival } from './landing-test-guide';
import { TEST_CATALOG, TEST_CATALOG_UNKNOWN_CODE } from './test-catalog';

defineElements();
if (!customElements.get('at-landing')) customElements.define('at-landing', LandingView);

const copy = esMX.testGuide;

const mount = (): LandingView => {
  const { services } = testServices(true, 'prompt', null);
  const view = document.createElement('at-landing') as LandingView;
  const context: ViewContext = {
    params: {},
    query: new URLSearchParams(),
    strings: esMX,
    services,
    navigate: vi.fn(() => Promise.resolve()),
  };
  view.context = context;
  document.body.replaceChildren(view);
  return view;
};

const text = (root: ParentNode, selector: string): string => root.querySelector(selector)?.textContent ?? '';

const walkCopy = (value: unknown, leaves: string[], includeFunctions: boolean): void => {
  if (typeof value === 'string') return void leaves.push(value);
  if (typeof value === 'function') {
    if (includeFunctions) leaves.push(String(value));
    return;
  }
  if (typeof value !== 'object' || value === null) return;
  for (const child of Object.values(value)) walkCopy(child, leaves, includeFunctions);
};

/** Every visible leaf. Function sources (labels, price helpers) can join for claim scanning. */
const copyText = (includeFunctions = false): string => {
  const leaves: string[] = [];
  walkCopy(esMX.landing, leaves, includeFunctions);
  walkCopy(esMX.testGuide, leaves, includeFunctions);
  return leaves.join('\n');
};

describe('landing "Guía de pruebas" section (#418)', () => {
  it('sits between the demo accounts and the final call to action', () => {
    const view = mount();
    const section = view.querySelector<HTMLElement>('section#pruebas.landing__section.landing__guide');
    expect(section).not.toBeNull();
    expect(section?.getAttribute('aria-labelledby')).toBe('landing-guide-title');
    expect(view.querySelector('#landing-guide-title')?.textContent).toBe(copy.title);
    expect(view.querySelectorAll('h1')).toHaveLength(1);

    const children = [...(view.querySelector('.landing__main')?.children ?? [])];
    const guide = children.findIndex((child) => child.id === 'pruebas');
    const demo = children.findIndex((child) => child.classList.contains('landing__demo'));
    const final = children.findIndex((child) => child.classList.contains('landing__final'));
    expect(demo).toBeGreaterThanOrEqual(0);
    expect(guide).toBe(demo + 1);
    expect(final).toBe(guide + 1);
  });

  it('adds a quiet "Guía de pruebas" link next to the hero actions', () => {
    const view = mount();
    const links = [...view.querySelectorAll<HTMLAnchorElement>('.landing__hero-actions > a')];
    expect(links.map((link) => link.textContent)).toEqual([
      esMX.landing.hero.demoCta,
      esMX.landing.hero.cta,
      copy.heroLink,
    ]);
    const guide = links[2];
    expect(guide?.classList.contains('landing__guide-link')).toBe(true);
    expect(guide?.getAttribute('href')).toBe('#pruebas');
    // Native hash scroll: the router must not intercept this in-page jump.
    expect(guide?.dataset['router']).toBe('off');
    expect(guide?.classList.contains('at-button')).toBe(false);
  });

  it('says what the judge needs: phone, URL, accounts, bank app and the symbolic amount', () => {
    const view = mount();
    const needs = view.querySelector('#que-necesitas');
    expect(needs).not.toBeNull();
    expect(text(view, '#landing-guide-needs-title')).toBe(copy.needs.title);
    expect([...view.querySelectorAll('.landing__guide-needs-item')].map((item) => item.textContent)).toEqual(
      copy.needs.items,
    );

    // Both public stores, with their entry codes and which one moves real money.
    const stores = [...view.querySelectorAll('.landing__guide-store-row')];
    expect(stores.map((row) => row.querySelector('.landing__guide-store-code')?.textContent)).toEqual([
      'demo',
      'kati',
    ]);
    expect(stores.map((row) => row.querySelector('.landing__guide-store-name')?.textContent)).toEqual([
      'Súper Al Tiro Demo',
      'Kati',
    ]);
    // The #417 store model: Kati charges real CoDi into the Hackatón-provided account.
    expect(copy.needs.stores[1].mode).toMatch(/cuenta CoDi que ofrece el Hackatón/);
    expect(copy.needs.stores[0].mode).toMatch(/banco simulado: no se mueve dinero/);
    expect(text(view, '.landing__guide-amount')).toBe(copy.needs.amount);
    expect(copy.needs.amount).toMatch(/Total a pagar/);
    // The amount is read from the screen, never hardcoded in copy: the dashboard can change it.
    expect(copy.needs.amount).not.toMatch(/\$\s?\d/);
    // The shared password lives in the demo-accounts copy above, not duplicated here.
    expect(copyText()).not.toContain(DEMO_PASSWORD);
  });

  it('renders the typed test catalog as a table: all 12 seed products plus the unknown code', () => {
    const view = mount();
    const table = view.querySelector('table.landing__guide-table');
    expect(table).not.toBeNull();
    expect([...view.querySelectorAll('.landing__guide-table thead th')].map((th) => th.textContent)).toEqual([
      'Producto',
      'Código',
      'Precio',
      'Pasillo',
      'Tienda',
      'Para probar',
    ]);
    expect(text(view, 'table.landing__guide-table caption')).toBe(copy.catalog.caption);

    const rows = [...view.querySelectorAll('tr.landing__guide-row')];
    expect(rows).toHaveLength(13);
    expect(rows.map((row) => row.querySelector('.landing__guide-product')?.textContent)).toEqual([
      ...TEST_CATALOG.map((product) => product.name),
      copy.catalog.unknown.name,
    ]);

    // Every product code is copyable with a label that includes the value, and every product code
    // (not the unknown one) also has its inline EAN-13 SVG.
    const codes = TEST_CATALOG.flatMap((product) =>
      product.kind === 'unit' && product.barcode !== null
        ? [product.barcode]
        : product.labels.map((label) => label.code),
    );
    const copyValues = [...view.querySelectorAll('table.landing__guide-table at-copy-value')];
    expect(copyValues.map((element) => element.getAttribute('value'))).toEqual([
      ...codes,
      TEST_CATALOG_UNKNOWN_CODE,
    ]);
    expect(copyValues.map((element) => element.getAttribute('copied-label'))).toEqual(
      Array.from({ length: codes.length + 1 }, () => copy.catalog.copy.copied),
    );
    expect(copyValues.map((element) => element.getAttribute('fallback-label'))).toEqual(
      Array.from({ length: codes.length + 1 }, () => copy.catalog.copy.fallback),
    );
    // Labels include the visible value (WCAG 2.5.3).
    for (const element of copyValues) {
      expect(element.getAttribute('label')).toContain(element.getAttribute('value'));
    }
    expect(copyValues[0]?.getAttribute('label')).toBe(copy.catalog.copy.code('7509990000012'));
    expect(copyValues[5]?.getAttribute('label')).toBe(copy.catalog.copy.scale('500 g', '2000042005009'));
    expect(copyValues[6]?.getAttribute('label')).toBe(copy.catalog.copy.scale('1 kg', '2000042010003'));

    const svgs = [...view.querySelectorAll<SVGElement>('svg.landing__guide-barcode')];
    expect(svgs).toHaveLength(codes.length);
    expect(svgs.map((svg) => svg.getAttribute('data-code'))).toEqual(codes);
    expect(svgs.every((svg) => svg.getAttribute('aria-hidden') === 'true')).toBe(true);

    // The unknown row: a copyable valid code, no barcode, and the "no encontrado" probe.
    const unknown = view.querySelector('tr.landing__guide-row--unknown');
    expect(unknown).not.toBeNull();
    expect(unknown?.querySelectorAll('at-copy-value')).toHaveLength(1);
    expect(unknown?.querySelector('svg.landing__guide-barcode')).toBeNull();
    expect(unknown?.querySelector('.landing__guide-probe')?.textContent).toBe(copy.catalog.unknown.probe);
    expect(unknown?.querySelector('.landing__guide-store-chip')?.textContent).toBe('demo');
  });

  it('shows the price, aisle and store of every row; kati only on the $1 item, milk and yogurt', () => {
    const view = mount();
    const rows = [...view.querySelectorAll('tr.landing__guide-row')];

    const testItem = rows[0];
    expect(testItem?.querySelector('.landing__guide-product')?.textContent).toBe('Artículo de prueba ($1)');
    expect(testItem?.querySelector('.landing__guide-price-main')?.textContent).toBe('$1.00');
    expect(testItem?.querySelector('.landing__guide-aisle')?.textContent).toBe('Pruebas');
    expect(
      [...(testItem?.querySelectorAll('.landing__guide-store-chip') ?? [])].map((chip) => chip.textContent),
    ).toEqual(['demo', 'kati']);
    expect(
      testItem?.querySelector('.landing__guide-store-chip[data-store="demo"]')?.getAttribute('aria-label'),
    ).toBe(copy.catalog.storeAria('demo'));

    const milk = rows[1];
    expect(milk?.querySelector('.landing__guide-price-main')?.textContent).toBe('$28.50');
    expect(
      [...(milk?.querySelectorAll('.landing__guide-store-chip') ?? [])].map((chip) => chip.textContent),
    ).toEqual(['demo', 'kati']);
    const yogurt = rows[2];
    expect(yogurt?.querySelector('.landing__guide-price-main')?.textContent).toBe('$20.00');
    expect(
      [...(yogurt?.querySelectorAll('.landing__guide-store-chip') ?? [])].map((chip) => chip.textContent),
    ).toEqual(['demo', 'kati']);

    // The two requiresCheck products and every weighed product are demo only.
    for (const row of rows.slice(3, 12)) {
      expect(
        [...(row.querySelectorAll('.landing__guide-store-chip') ?? [])].map((chip) => chip.textContent),
      ).toEqual(['demo']);
    }

    // Weighed produce: price per kilo, both labels and their expected line totals.
    const jitomate = rows[5];
    expect(jitomate?.querySelector('.landing__guide-price-main')?.textContent).toBe('$32.90/kg');
    expect(
      [...(jitomate?.querySelectorAll('.landing__guide-weight') ?? [])].map((el) => el.textContent),
    ).toEqual(['500 g', '1 kg']);
    expect(
      [...(jitomate?.querySelectorAll('.landing__guide-price-total') ?? [])].map((el) => el.textContent),
    ).toEqual(['500 g: $16.45', '1 kg: $32.90']);

    // The probes are the copy for each row's purpose, and the visible "Revisión" tag appears only
    // on the two requiresCheck rows (the guide does not promise a guaranteed quick check).
    expect(rows.map((row) => row.querySelector('.landing__guide-probe-text')?.textContent)).toEqual([
      copy.catalog.probes['test-item'],
      copy.catalog.probes.everyday,
      copy.catalog.probes.everyday,
      copy.catalog.probes['requires-check'],
      copy.catalog.probes['requires-check'],
      copy.catalog.probes.weighed,
      copy.catalog.probes.weighed,
      copy.catalog.probes.weighed,
      copy.catalog.probes.weighed,
      copy.catalog.probes.weighed,
      copy.catalog.probes.weighed,
      copy.catalog.probes.weighed,
      copy.catalog.unknown.probe,
    ]);
    expect(rows.map((row) => row.querySelector('.landing__guide-badge')?.textContent ?? null)).toEqual([
      null,
      null,
      null,
      copy.catalog.reviewBadge,
      copy.catalog.reviewBadge,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
    ]);
    // Path 4 points at the rows by their visible tag, so the copy and the badge must agree.
    expect(copy.catalog.reviewBadge).toBe('Revisión');
    expect(copy.paths.items[3].outcomes[1].how).toContain('"Revisión"');
    // The test item is the cheapest product in the catalog, not a hardcoded charge.
    expect(copy.catalog.probes['test-item']).toMatch(/más barato del catálogo/);

    // Notes: which rows are meant for kati and what to do if a code is not in a store.
    const notes = [...view.querySelectorAll('.landing__guide-catalog > .landing__guide-note')].map(
      (note) => note.textContent,
    );
    expect(notes).toEqual([copy.catalog.katiNote, copy.catalog.unknownNote]);
    expect(copy.catalog.katiNote).toMatch(/usa demo o el artículo de \$1\.00/);
  });

  it('links the printable barcode sheet outside the SPA', () => {
    const view = mount();
    const sheet = view.querySelector<HTMLAnchorElement>('a.landing__guide-sheet');
    expect(sheet?.textContent).toBe(copy.catalog.sheet);
    expect(sheet?.getAttribute('href')).toBe('/codigos-demo.html');
    // A static page outside the router: a new tab, never an SPA navigation.
    expect(sheet?.getAttribute('target')).toBe('_blank');
    expect(sheet?.getAttribute('rel')).toBe('noopener noreferrer');
    expect(sheet?.dataset['router']).toBe('off');
  });

  it('runs the six paths as native details with action and "Debes ver" for every step', () => {
    const view = mount();
    const paths = [...view.querySelectorAll<HTMLDetailsElement>('details.landing__guide-path')];
    expect(paths.map((path) => path.id)).toEqual(copy.paths.items.map((path) => path.id));
    expect(paths).toHaveLength(6);
    // The first path opens by default; the rest stay folded until the judge asks for them.
    expect(paths.map((path) => path.open)).toEqual([true, false, false, false, false, false]);
    expect(paths.map((path) => path.querySelector('.landing__guide-path-title')?.textContent)).toEqual(
      copy.paths.items.map((path) => path.title),
    );
    expect(paths.map((path) => path.querySelector('.landing__guide-path-meta')?.textContent)).toEqual(
      copy.paths.items.map((path) => path.meta),
    );

    copy.paths.items.forEach((source, index) => {
      const path = paths[index];
      const steps = [...(path?.querySelectorAll('.landing__guide-step') ?? [])];
      expect(steps, source.title).toHaveLength(source.steps.length);
      steps.forEach((step, stepIndex) => {
        expect(step.querySelector('.landing__guide-action')?.textContent).toBe(
          source.steps[stepIndex]?.action,
        );
        expect(step.querySelector('.landing__guide-expect-label')?.textContent).toBe(copy.paths.expectLabel);
        expect(copy.paths.expectLabel).toBe('Debes ver');
        expect(step.querySelector('.landing__guide-expect-text')?.textContent).toBe(
          source.steps[stepIndex]?.expect,
        );
      });
    });

    // Path 4 lists the outcomes the judge can provoke, each with how to provoke it. The valid
    // screen's heading is "Puede pasar"; "Comprobante válido" is in its body, never a heading.
    const outcomes = [...view.querySelectorAll('#camino-4 .landing__guide-outcome')];
    expect(outcomes.map((outcome) => outcome.querySelector('dt')?.textContent)).toEqual([
      'Puede pasar (comprobante válido)',
      'Revisión rápida',
      'Este comprobante ya se escaneó',
      'Este comprobante es de otra tienda',
    ]);
    expect(outcomes.map((outcome) => outcome.querySelector('dd')?.textContent)).toEqual(
      copy.paths.items[3] && 'outcomes' in copy.paths.items[3]
        ? copy.paths.items[3].outcomes.map((outcome) => outcome.how)
        : [],
    );
    // The quick check is never promised as certain: the policy decides it.
    expect(text(view, '#camino-4 .landing__guide-outcomes')).toMatch(/no es segura/);
    expect(
      copy.paths.items[3] && 'outcomes' in copy.paths.items[3] ? copy.paths.items[3].outcomes[1]?.how : '',
    ).toMatch(/Todo coincide.*No coincide|No coincide.*Todo coincide/);
    // Path 6 keeps the read-only claim honest: the one write is archiving a test store.
    expect(text(view, '#camino-6')).toMatch(/único cambio es "Archivar tienda"/);
  });

  it('lists only real routes in the copy and keeps every catalog code in sync', () => {
    const all = copyText();
    // Routes: the static PATHS values plus the two documented store entries.
    const knownRoutes = new Set<string>();
    for (const value of Object.values(PATHS)) {
      if (typeof value === 'string') knownRoutes.add(value);
    }
    knownRoutes.add(PATHS.storeEntry('demo'));
    knownRoutes.add(PATHS.storeEntry('kati'));
    // Prices like "$32.90/kg" are not routes: the slash is preceded by a digit.
    const quotedRoutes = new Set(all.match(/(?<![\w.$])\/[a-z][a-z0-9/_-]*/g) ?? []);
    expect([...quotedRoutes].sort()).toEqual(
      [
        '/admin',
        '/alta',
        '/alta/equipo',
        '/comprobante',
        '/entrar',
        '/escanear',
        '/panel',
        '/panel/productos',
        '/s/demo',
        '/s/kati',
        '/staff',
        '/tiendas',
      ].sort(),
    );
    for (const route of quotedRoutes) expect(knownRoutes, `route ${route}`).toContain(route);

    // Product codes quoted in the guide are catalog codes (the sync test in test-catalog.test.ts
    // checks that the catalog itself matches the API seed, so no copy can drift from the store).
    const catalogCodes = new Set(
      TEST_CATALOG.flatMap((product) =>
        product.kind === 'unit' && product.barcode !== null
          ? [product.barcode]
          : product.labels.map((label) => label.code),
      ),
    );
    const quotedCodes = new Set(all.match(/\b\d{13}\b/g) ?? []);
    expect([...quotedCodes].sort()).toEqual(['7501040095177', '7501055901425', '7509990000012']);
    for (const code of quotedCodes) {
      expect(catalogCodes.has(code) || code === TEST_CATALOG_UNKNOWN_CODE, `code ${code}`).toBe(true);
    }
    // The one 8-digit code (a valid EAN-8 for a new product) is the one the seller E2E uses.
    expect([...(all.match(/\b\d{8}\b/g) ?? [])]).toEqual(['96385074']);
  });

  it('shows the "Si algo no sale" edge cases the app really has', () => {
    const view = mount();
    const trouble = view.querySelector('#si-algo-no-sale');
    expect(trouble).not.toBeNull();
    expect(text(view, '#landing-guide-trouble-title')).toBe(copy.trouble.title);
    const rows = [...view.querySelectorAll('.landing__guide-trouble-row')];
    expect(rows).toHaveLength(copy.trouble.items.length);
    expect(rows.map((row) => row.querySelector('dt')?.textContent)).toEqual(
      copy.trouble.items.map((item) => item.problem),
    );
    expect(rows.map((row) => row.querySelector('dd')?.textContent)).toEqual(
      copy.trouble.items.map((item) => item.fix),
    );
    const fixes = rows.map((row) => row.querySelector('dd')?.textContent ?? '').join('\n');
    expect(fixes).toMatch(/No tenemos acceso a la cámara/);
    expect(fixes).toMatch(/No encontramos este producto/);
    expect(fixes).toMatch(/El cobro venció/);
    expect(fixes).toMatch(/Guardado sin conexión/);
    expect(fixes).toMatch(/Necesitas conexión para entrar/);
  });

  it('keeps every in-page anchor out of the router and points the nav at the four blocks', () => {
    const view = mount();
    const nav = view.querySelector<HTMLElement>('.landing__guide-nav');
    expect(nav?.getAttribute('aria-label')).toBe(copy.nav.label);
    const navLinks = [...(nav?.querySelectorAll<HTMLAnchorElement>('a') ?? [])];
    expect(navLinks.map((link) => link.textContent)).toEqual([
      copy.nav.needs,
      copy.nav.catalog,
      copy.nav.paths,
      copy.nav.trouble,
    ]);
    expect(navLinks.map((link) => link.getAttribute('href'))).toEqual([
      '#que-necesitas',
      '#catalogo-de-prueba',
      '#caminos-de-prueba',
      '#si-algo-no-sale',
    ]);
    for (const href of ['#que-necesitas', '#catalogo-de-prueba', '#caminos-de-prueba', '#si-algo-no-sale']) {
      expect(view.querySelector(href), `target ${href}`).not.toBeNull();
    }
    // Every in-page anchor in the landing is native: the router would re-render and lose the jump.
    const anchors = [...view.querySelectorAll<HTMLAnchorElement>('a[href^="#"]')];
    expect(anchors.length).toBeGreaterThanOrEqual(navLinks.length + 1);
    expect(anchors.every((link) => link.dataset['router'] === 'off')).toBe(true);
  });

  it('writes no claim the rules cannot back and names no partner, bank or chain as an endorser', () => {
    // Include the builder functions' sources: a claim cannot hide in a helper either.
    const all = copyText(true);
    expect(all).not.toMatch(/instantáne|en segundos|cero comisión|primera app|ahorros?\b/i);
    expect(all).not.toMatch(/patrocin\w*|aliad[oa]s?\b|afiliad[oa]s?\b|\bpartner\b|endosa\w*|respalda\w*/i);
    expect(all).not.toMatch(
      /Tiendas?\s*3B|\b3B\b|OXXO|Walmart|Soriana|Chedraui|Bodega Aurrera|Costco|Sam's Club|7-Eleven/i,
    );
    // The one bank mention is a documented refusal fact (Banamex code 0264), never an endorsement:
    // it appears only beside "rechaza el cobro" / "el cobro no se paga".
    expect(all).toMatch(/rechaza el cobro \(nos pasó con Banamex, código 0264, con MXN 0\.01\)/);
    expect(all).toMatch(
      /Nos pasó con Banamex, código 0264, con MXN 0\.01\. El cobro no se confirma y, al vencer/,
    );
    expect(all.match(/Banamex/g)).toHaveLength(2);
    // No copy promises the guaranteed quick check: the policy decides it.
    expect(all).not.toMatch(/revisión rápida (siempre|segura)/i);
    expect(all).toMatch(/no es segura/);
  });

  it('reveals and focuses the guide when the visitor arrives directly at /#pruebas', () => {
    const originalRaf = window.requestAnimationFrame;
    const originalScroll = Element.prototype.scrollIntoView;
    const scroll = vi.fn();
    // Two frames, each run immediately, so the reveal happens within the assertion.
    window.requestAnimationFrame = ((callback: FrameRequestCallback) => {
      callback(0);
      return 1;
    }) as typeof window.requestAnimationFrame;
    Element.prototype.scrollIntoView = scroll;
    const previousHash = window.location.hash;
    try {
      window.location.hash = '#pruebas';
      const view = mount();
      revealTestGuideOnArrival();
      const heading = view.querySelector<HTMLElement>('#landing-guide-title');
      expect(heading?.tabIndex).toBe(-1);
      expect(document.activeElement).toBe(heading);
      expect(scroll).toHaveBeenCalledWith({ block: 'start' });
    } finally {
      window.location.hash = previousHash;
      window.requestAnimationFrame = originalRaf;
      Element.prototype.scrollIntoView = originalScroll;
    }
  });
});
