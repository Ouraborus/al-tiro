import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ViewContext } from '../../app/feature';
import { testServices } from '../../app/test-support';
import { esMX } from '../../i18n/es-MX';
import { defineElements } from '../../ui';
import { createMarketSection, formatAsOf, formatPublishedOn, MARKET_SECTION_ID } from './landing-market';
import { MARKET_FIGURES, type MarketFigure } from './market-figures';
import { LandingView } from './landing-view';

defineElements();
if (!customElements.get('at-landing')) customElements.define('at-landing', LandingView);

const copy = esMX.market;

const mountLanding = (): LandingView => {
  const { services } = testServices(true, 'prompt', null, { landingVideos: [] });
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

/** Every text a figure can legitimately put on the page, straight from the module. */
const figureTexts = (figure: MarketFigure): string[] => [
  figure.value,
  figure.label,
  figure.definition,
  figure.sourceName,
  formatAsOf(figure.asOf, figure.asOfPrecision),
  formatPublishedOn(figure.publishedOn),
];

/** Numeric tokens as a reader would see them: 22.1, 1,081, 85, 500, 94.90, 2025... */
const numbersIn = (text: string): string[] => text.match(/[0-9]+(?:[.,][0-9]+)*/g) ?? [];

afterEach(() => {
  window.history.replaceState(null, '', '/');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('market figures (#419)', () => {
  it('publishes 3 to 4 figures, each with an https source, a cut-off and a publication date', () => {
    expect(MARKET_FIGURES.length).toBeGreaterThanOrEqual(3);
    expect(MARKET_FIGURES.length).toBeLessThanOrEqual(4);
    const ids = new Set<string>();
    const isoDate = /^\d{4}-\d{2}-\d{2}$/;

    for (const figure of MARKET_FIGURES) {
      expect(figure.id).toMatch(/^[a-z0-9-]+$/);
      expect(ids.has(figure.id), `duplicate figure id ${figure.id}`).toBe(false);
      ids.add(figure.id);

      // The issue (#419) requires a source link and both dates on every figure.
      expect(figure.sourceUrl, figure.id).toMatch(/^https:\/\//);
      expect(figure.asOf, figure.id).toMatch(isoDate);
      expect(figure.publishedOn, figure.id).toMatch(isoDate);
      expect(Number.isNaN(Date.parse(figure.asOf)), `${figure.id} asOf`).toBe(false);
      expect(Number.isNaN(Date.parse(figure.publishedOn)), `${figure.id} publishedOn`).toBe(false);
      // Data cannot be newer than the source that reports it.
      expect(figure.asOf.localeCompare(figure.publishedOn), figure.id).toBeLessThanOrEqual(0);
      // The module only carries a figure that matches its source or replaced a baseline.
      expect(['verified', 'updated'], figure.id).toContain(figure.status);

      expect(figure.value.trim().length, figure.id).toBeGreaterThan(0);
      expect(figure.label.trim().length, figure.id).toBeGreaterThan(0);
      expect(figure.definition.trim().length, figure.id).toBeGreaterThan(0);
      expect(figure.sourceName.trim().length, figure.id).toBeGreaterThan(0);
    }

    // The four figures the section promises: accounts, merchants, cash share and one retail datum.
    expect(MARKET_FIGURES.map((figure) => figure.id)).toEqual([
      'codi-accounts',
      'codi-merchants',
      'cash-small-purchases',
      'tiendas-3b-ticket',
    ]);
  });
});

describe('landing "El mercado" section (#419)', () => {
  it('sits after "Para quién es" and before the demo accounts, with id="mercado"', () => {
    const view = mountLanding();
    const audience = view.querySelector('.landing__audience');
    const market = view.querySelector('.landing__market');
    const demo = view.querySelector('.landing__demo');
    if (!audience || !market || !demo) throw new Error('expected audience, market and demo sections');

    expect(market.id).toBe(MARKET_SECTION_ID);
    expect(market.id).toBe('mercado');
    // DOCUMENT_POSITION_FOLLOWING (4): the second node comes after the first in the document.
    expect(audience.compareDocumentPosition(market) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(market.compareDocumentPosition(demo) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(market.getAttribute('aria-labelledby')).toBe('landing-market-title');
    expect(view.querySelector('#landing-market-title')?.tagName).toBe('H2');
    expect(view.querySelector('#landing-market-title')?.textContent).toBe(copy.title);
    // The page keeps its single h1.
    expect(view.querySelectorAll('h1')).toHaveLength(1);
  });

  it('renders every figure from the module: value, label, definition, source, cut-off and date', () => {
    const view = mountLanding();
    const section = view.querySelector('.landing__market');
    if (!section) throw new Error('expected the market section');

    const groups = [...section.querySelectorAll<HTMLElement>('.landing__market-figure')];
    expect(groups.map((group) => group.dataset['figureId'])).toEqual(
      MARKET_FIGURES.map((figure) => figure.id),
    );

    for (const figure of MARKET_FIGURES) {
      const group = section.querySelector<HTMLElement>(`[data-figure-id="${figure.id}"]`);
      if (!group) throw new Error(`missing tile for ${figure.id}`);
      expect(group.querySelector('.landing__market-value')?.textContent).toBe(figure.value);
      expect(group.querySelector('.landing__market-label')?.textContent).toBe(figure.label);
      expect(group.querySelector('.landing__market-definition')?.textContent).toBe(figure.definition);
      expect(group.querySelector('.landing__market-asof')?.textContent).toBe(
        copy.asOf[figure.asOfPrecision](formatAsOf(figure.asOf, figure.asOfPrecision)),
      );

      const link = group.querySelector<HTMLAnchorElement>('.landing__market-source');
      if (!link) throw new Error(`missing source link for ${figure.id}`);
      // A real, safe external link: https, new tab, no opener/referrer leak.
      expect(link.getAttribute('href')).toBe(figure.sourceUrl);
      expect(link.getAttribute('href')).toMatch(/^https:\/\//);
      expect(link.getAttribute('target')).toBe('_blank');
      expect(link.getAttribute('rel')).toBe('noopener noreferrer');
      expect(link.textContent).toContain(
        copy.source(figure.sourceName, formatPublishedOn(figure.publishedOn)),
      );
    }

    // Definition-list semantics: each tile is a <dt> (figure + label) and a <dd> (meaning + source).
    expect(section.querySelectorAll('.landing__market-figures dt')).toHaveLength(MARKET_FIGURES.length);
    expect(section.querySelectorAll('.landing__market-figures dd')).toHaveLength(MARKET_FIGURES.length);
    expect(section.querySelectorAll('.landing__market-figure')).toHaveLength(MARKET_FIGURES.length);
    // The numbers are real text, never hidden from assistive technology.
    for (const value of section.querySelectorAll('.landing__market-value')) {
      expect(value.getAttribute('aria-hidden')).toBeNull();
    }
    // The limit of the figures is part of the section, with the label and a sentence.
    const note = section.querySelector('.landing__market-note');
    expect(note?.textContent).toContain(copy.notMeasured.label);
    expect(note?.textContent).toContain(copy.notMeasured.text);
  });

  it('has no number in the section that does not come from the figure module or its dates', () => {
    const view = mountLanding();
    const section = view.querySelector('.landing__market');
    if (!section) throw new Error('expected the market section');

    // Every number allowed on the page: the module's values and definitions, its formatted dates
    // and the section copy. A literal added in the view that drifts from the module fails here.
    const allowed = new Set(
      [
        ...MARKET_FIGURES.flatMap(figureTexts),
        copy.title,
        copy.lede,
        copy.notMeasured.label,
        copy.notMeasured.text,
        copy.opensInNewTab,
        ...MARKET_FIGURES.map((figure) =>
          copy.source(figure.sourceName, formatPublishedOn(figure.publishedOn)),
        ),
        ...MARKET_FIGURES.map((figure) =>
          copy.asOf[figure.asOfPrecision](formatAsOf(figure.asOf, figure.asOfPrecision)),
        ),
      ].flatMap(numbersIn),
    );

    const rendered = [...section.querySelectorAll<HTMLElement>('.landing__market-figure')]
      .map((group) => group.textContent ?? '')
      .join(' ')
      .concat(' ', section.querySelector('.landing__market-note')?.textContent ?? '');

    const unexpected = numbersIn(rendered).filter((token) => !allowed.has(token));
    expect(unexpected, 'numbers in the section that are not in market-figures.ts').toEqual([]);
  });

  it('renders a changed module value verbatim, so the section cannot drift from the module', () => {
    const changed: readonly MarketFigure[] = MARKET_FIGURES.map((figure) =>
      figure.id === 'codi-accounts' ? { ...figure, value: '99.9 millones' } : figure,
    );
    const section = createMarketSection(copy, changed);
    expect(
      section.querySelector('[data-figure-id="codi-accounts"] .landing__market-value')?.textContent,
    ).toBe('99.9 millones');
    expect(section.textContent).not.toContain('22.1 millones');
  });

  it('writes no claim the hackathon rules cannot back, in the figures or the copy', () => {
    const strings = [esMX.market, ...MARKET_FIGURES.flatMap(figureTexts)];
    const leaves: string[] = [];
    const walk = (value: unknown): void => {
      if (typeof value === 'string') return void leaves.push(value);
      if (typeof value !== 'object' || value === null) return;
      for (const child of Object.values(value)) walk(child);
    };
    walk(strings);
    const text = leaves.join('\n');
    expect(text).not.toMatch(/instantáne|en segundos|cero comisión|primera app|ahorros?\b/i);
    // Sources are named; no partnership or endorsement wording.
    expect(text).not.toMatch(/alianza|socio|patrocina|respalda|avalado|recomienda|en conjunto con/i);
  });

  it('formats dates in UTC so the visible day never shifts with the reader time zone', () => {
    expect(formatAsOf('2024-12-31', 'year')).toBe('2024');
    expect(formatAsOf('2025-11-17', 'day')).toBe('17 de noviembre de 2025');
    expect(formatAsOf('2025-11-17', 'month')).toBe('noviembre de 2025');
    expect(formatPublishedOn('2026-09-11')).toBe('11 de septiembre de 2026');
  });

  it('only reveals and focuses the section on /#mercado, never on a plain / visit', () => {
    // Simulate the router: it mounts the section before resetting scroll, so the reveal runs in a
    // frame it hands us. The hash is the only switch.
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    });
    const runFrame = (): void => {
      for (const callback of frames.splice(0)) callback(0);
    };
    const scroll = vi.fn();
    const original = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = scroll;
    try {
      window.history.replaceState(null, '', '/');
      const plain = createMarketSection(copy, MARKET_FIGURES);
      document.body.replaceChildren(plain);
      runFrame();
      expect(document.activeElement).not.toBe(plain.querySelector('.landing__market-title'));
      expect(scroll).not.toHaveBeenCalled();

      window.history.replaceState(null, '', '/#mercado');
      frames.length = 0;
      const linked = createMarketSection(copy, MARKET_FIGURES);
      document.body.replaceChildren(linked);
      runFrame();
      expect(document.activeElement).toBe(linked.querySelector('.landing__market-title'));
      expect(scroll).toHaveBeenCalledWith({ block: 'start', behavior: 'auto' });
    } finally {
      HTMLElement.prototype.scrollIntoView = original;
    }
  });
});
