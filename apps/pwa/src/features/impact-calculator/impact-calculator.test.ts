import { describe, expect, it, vi } from 'vitest';
import { Money } from '@al-tiro/domain';
import type { ViewContext } from '../../app/feature';
import { compileRoute } from '../../app/route-pattern';
import { testServices } from '../../app/test-support';
import { esMX } from '../../i18n/es-MX';
import { defineElements } from '../../ui';
import { impactCalculatorFeature } from './index';
import { ImpactCalculatorView } from './impact-calculator-view';
import {
  CHAIN_STORES,
  DEFAULT_INPUTS,
  OPERATING_DAYS_PER_MONTH,
  SCENARIOS,
  SCENARIO_MINUTES_TENTHS,
  computeImpact,
  parseBaskets,
  parseLoadedMinute,
  parseMinutes,
  parseStores,
  parseSubscription,
  parseTenths,
  parseWhole,
  scenarioFor,
  withScenario,
} from './impact-calculator-state';

/** The three rows of `docs/IMPACT.md` §3, in centavos and hours. Pinned so doc and UI agree. */
describe('impact calculator model', () => {
  it('starts from the published defaults labelled in docs/IMPACT.md', () => {
    expect(DEFAULT_INPUTS.stores).toBe(1);
    expect(DEFAULT_INPUTS.basketsPerDay).toBe(675);
    expect(DEFAULT_INPUTS.minutesTenths).toBe(SCENARIO_MINUTES_TENTHS.base);
    expect(DEFAULT_INPUTS.loadedMinute.centavos).toBe(98);
    expect(DEFAULT_INPUTS.subscription.centavos).toBe(49_900);
    expect(CHAIN_STORES).toBe(3_346);
    expect(OPERATING_DAYS_PER_MONTH).toBe(30);
    expect(SCENARIOS).toEqual(['conservative', 'base', 'aggressive']);
  });

  it('reproduces the base scenario of the document to the centavo', () => {
    const result = computeImpact(DEFAULT_INPUTS);

    // 675 baskets × 0.9 min = 607.5 minutes = 10.125 hours per store per day.
    expect(result.minutesPerStorePerDay).toBe(607.5);
    expect(result.hoursPerStorePerDay).toBe(10.125);
    // 607.5 min × MXN 0.98 = MXN 595.35 a day, MXN 17,860.50 a month (rounding happens daily).
    expect(result.valuePerStorePerDay.centavos).toBe(59_535);
    expect(result.valuePerStorePerMonth.toDecimal()).toBe('17860.50');
    expect(result.subscriptionShare).toBeCloseTo(0.02794, 5);
    // 49,900 centavos / (98 × 60 centavos per hour) = 8.486 hours of staff time.
    expect(result.paybackHours).toBeCloseTo(8.4864, 4);
    expect(result.shiftsPerStorePerDay).toBeCloseTo(1.2656, 4);
  });

  it('produces each documented scenario', () => {
    const conservative = computeImpact(withScenario(DEFAULT_INPUTS, 'conservative'));
    expect(conservative.hoursPerStorePerDay).toBe(4.5);
    expect(conservative.valuePerStorePerMonth.toDecimal()).toBe('7938.00');
    expect(conservative.subscriptionShare).toBeCloseTo(0.06286, 5);

    const aggressive = computeImpact(withScenario(DEFAULT_INPUTS, 'aggressive'));
    expect(aggressive.hoursPerStorePerDay).toBe(15.75);
    expect(aggressive.valuePerStorePerMonth.toDecimal()).toBe('27783.00');
    expect(aggressive.subscriptionShare).toBeCloseTo(0.01796, 5);
  });

  it('scales to the chain without changing the per-store result', () => {
    const result = computeImpact({ ...DEFAULT_INPUTS, stores: CHAIN_STORES });

    expect(result.valuePerStorePerMonth.toDecimal()).toBe('17860.50');
    expect(result.hoursChainPerDay).toBeCloseTo(33_878.25, 2);
    expect(result.valueChainPerMonth?.toDecimal()).toBe('59761233.00');
    expect(result.subscriptionChainPerMonth.toDecimal()).toBe('1669654.00');
    // The subscription is a per-store price, so the share stays the same at chain scale.
    expect(result.subscriptionShare).toBeCloseTo(0.02794, 5);
  });

  it('handles a chain total beyond the Money range without throwing', () => {
    const huge = computeImpact({
      ...DEFAULT_INPUTS,
      stores: 10_000,
      basketsPerDay: 10_000,
      minutesTenths: 60,
      loadedMinute: Money.of(500),
    });

    expect(huge.valuePerStorePerMonth.toDecimal()).toBe('9000000.00');
    expect(huge.valueChainPerMonth).toBeNull();
    // A null chain value is still a valid, comparable per-store calculation.
    expect(huge.subscriptionShare).not.toBeNull();
  });

  it('returns a zero result with no division by zero', () => {
    const noBaskets = computeImpact({ ...DEFAULT_INPUTS, basketsPerDay: 0 });
    expect(noBaskets.valuePerStorePerDay.isZero()).toBe(true);
    expect(noBaskets.valuePerStorePerMonth.isZero()).toBe(true);
    expect(noBaskets.valueChainPerMonth?.isZero()).toBe(true);
    expect(noBaskets.subscriptionShare).toBeNull();
    expect(noBaskets.hoursChainPerDay).toBe(0);

    const freeStaff = computeImpact({ ...DEFAULT_INPUTS, loadedMinute: Money.ZERO });
    expect(freeStaff.valuePerStorePerMonth.isZero()).toBe(true);
    expect(freeStaff.subscriptionShare).toBeNull();
    expect(freeStaff.paybackHours).toBeNull();

    const freeSubscription = computeImpact({ ...DEFAULT_INPUTS, subscription: Money.ZERO });
    expect(freeSubscription.subscriptionShare).toBe(0);
    expect(freeSubscription.paybackHours).toBe(0);
    expect(freeSubscription.subscriptionChainPerMonth.isZero()).toBe(true);
  });

  it('rounds the centavo half-up and never accumulates a monthly rounding error', () => {
    // 1 basket × 0.5 min × MXN 0.01 = half a centavo a day: half-up → 1 centavo, MXN 0.30 a month.
    const half = computeImpact({
      ...DEFAULT_INPUTS,
      basketsPerDay: 1,
      minutesTenths: 5,
      loadedMinute: Money.of(1),
    });
    expect(half.valuePerStorePerDay.centavos).toBe(1);
    expect(half.valuePerStorePerMonth.toDecimal()).toBe('0.30');

    // 0.4 centavos a day rounds down to zero rather than inventing money.
    const lessThanHalf = computeImpact({
      ...DEFAULT_INPUTS,
      basketsPerDay: 1,
      minutesTenths: 4,
      loadedMinute: Money.of(1),
    });
    expect(lessThanHalf.valuePerStorePerDay.isZero()).toBe(true);
  });

  it('maps minutes back to their scenario and applies a preset without touching the rest', () => {
    expect(scenarioFor(9)).toBe('base');
    expect(scenarioFor(4)).toBe('conservative');
    expect(scenarioFor(14)).toBe('aggressive');
    expect(scenarioFor(10)).toBeNull();

    const preset = withScenario({ ...DEFAULT_INPUTS, stores: 12 }, 'aggressive');
    expect(preset.minutesTenths).toBe(14);
    expect(preset.stores).toBe(12);
    expect(preset.loadedMinute.centavos).toBe(98);
  });
});

describe('impact calculator inputs', () => {
  it('parses whole numbers only inside their range', () => {
    expect(parseWhole('675', 0, 10_000)).toBe(675);
    expect(parseWhole(' 0 ', 0, 10_000)).toBe(0);
    expect(parseWhole('10000', 0, 10_000)).toBe(10_000);
    expect(parseWhole('10001', 0, 10_000)).toBeNull();
    expect(parseWhole('12.5', 0, 10_000)).toBeNull();
    expect(parseWhole('-1', 0, 10_000)).toBeNull();
    expect(parseWhole('', 0, 10_000)).toBeNull();
    expect(parseWhole('9e2', 0, 10_000)).toBeNull();
  });

  it('parses minutes with at most one decimal, in tenths', () => {
    expect(parseTenths('0.9')).toBe(9);
    expect(parseTenths('0,9')).toBe(9);
    expect(parseTenths('1')).toBe(10);
    expect(parseTenths('0')).toBe(0);
    expect(parseTenths('6')).toBe(60);
    expect(parseTenths('6.1')).toBeNull();
    expect(parseTenths('0.95')).toBeNull();
    expect(parseTenths('abc')).toBeNull();
    expect(parseTenths('')).toBeNull();
  });

  it('parses the named money fields with their limits', () => {
    expect(parseLoadedMinute('0.98')?.centavos).toBe(98);
    expect(parseLoadedMinute('0,98')?.centavos).toBe(98);
    expect(parseLoadedMinute('5.00')?.centavos).toBe(500);
    expect(parseLoadedMinute('5.01')).toBeNull();
    expect(parseLoadedMinute('0.984')).toBeNull();
    expect(parseLoadedMinute('')).toBeNull();
    expect(parseSubscription('499')?.centavos).toBe(49_900);
    expect(parseSubscription('10000')?.centavos).toBe(1_000_000);
    expect(parseSubscription('10000.01')).toBeNull();
    expect(parseSubscription('499.999')).toBeNull();
  });

  it('parses the integer fields through their own limits', () => {
    expect(parseStores('1')).toBe(1);
    expect(parseStores('0')).toBeNull();
    expect(parseStores('3346')).toBe(3_346);
    expect(parseBaskets('0')).toBe(0);
    expect(parseBaskets('10001')).toBeNull();
    expect(parseMinutes('0.4')).toBe(4);
    expect(parseMinutes('1.4')).toBe(14);
  });
});

describe('impact calculator view', () => {
  defineElements();
  if (!customElements.get('at-impact-calculator')) {
    customElements.define('at-impact-calculator', ImpactCalculatorView);
  }

  const copy = esMX.impact;

  const mount = (): ImpactCalculatorView => {
    const view = document.createElement('at-impact-calculator') as ImpactCalculatorView;
    const context: ViewContext = {
      params: {},
      query: new URLSearchParams(),
      strings: esMX,
      services: testServices().services,
      navigate: vi.fn(() => Promise.resolve()),
    };
    view.context = context;
    document.body.replaceChildren(view);
    return view;
  };

  const buttonByText = (view: HTMLElement, text: string): HTMLButtonElement => {
    const button = [...view.querySelectorAll('button')].find((candidate) => candidate.textContent === text);
    if (!(button instanceof HTMLButtonElement)) throw new Error(`missing button ${text}`);
    return button;
  };

  const priceCentavos = (view: HTMLElement): string | null =>
    view.querySelector('at-price')?.getAttribute('centavos') ?? null;

  const input = (view: HTMLElement, id: string): HTMLInputElement => {
    const element = view.querySelector<HTMLInputElement>(`#${id}`);
    if (!element) throw new Error(`missing input ${id}`);
    return element;
  };

  it('renders the title, the scenario selector and the default result', () => {
    const view = mount();

    expect(view.querySelectorAll('h1')).toHaveLength(1);
    expect(view.querySelector('h1')?.textContent).toBe(copy.title);
    for (const scenario of ['conservative', 'base', 'aggressive'] as const) {
      expect(buttonByText(view, copy.scenario.options[scenario]).getAttribute('aria-pressed')).toBe(
        scenario === 'base' ? 'true' : 'false',
      );
    }
    expect(priceCentavos(view)).toBe('1786050');
    expect(view.querySelector('.impact__stat-value')?.textContent).toBe('10.1 h');
    expect(view.querySelector('.impact__value-label')?.textContent).toContain('tiempo');
    // One store already has its reading above; the chain block only exists for a real chain.
    expect(view.querySelector<HTMLElement>('.impact__chain')?.hidden).toBe(true);
  });

  it('shows every input with its label, its source status and its hint', () => {
    const view = mount();
    const expected = [
      ['impact-stores', copy.inputs.stores.label, copy.status.public],
      ['impact-baskets', copy.inputs.baskets.label, copy.status.derived],
      ['impact-minutes', copy.inputs.minutes.label, copy.status.assumption],
      ['impact-loaded-minute', copy.inputs.loadedMinute.label, copy.status.mixed],
      ['impact-subscription', copy.inputs.subscription.label, copy.status.assumption],
    ] as const;

    for (const [id, label, status] of expected) {
      const field = input(view, id);
      const accessibleName = field.labels?.[0]?.textContent ?? '';
      expect(accessibleName).toContain(label);
      expect(accessibleName).toContain(status);
      expect(field.getAttribute('aria-describedby')).toContain(`${id}-hint`);
      const hint = view.querySelector(`#${id}-hint`);
      expect(hint?.textContent?.length).toBeGreaterThan(20);
    }
  });

  it('applies a scenario to the minutes field and to the result', () => {
    const view = mount();
    buttonByText(view, copy.scenario.options.aggressive).click();

    expect(input(view, 'impact-minutes').value).toBe('1.4');
    expect(buttonByText(view, copy.scenario.options.aggressive).getAttribute('aria-pressed')).toBe('true');
    expect(priceCentavos(view)).toBe('2778300');
    expect(view.querySelector('.impact__stat-value')?.textContent).toBe('15.8 h');
  });

  it('updates the result and announces it when an assumption changes', async () => {
    const view = mount();
    const baskets = input(view, 'impact-baskets');
    baskets.value = '900';
    baskets.dispatchEvent(new Event('input'));

    expect(priceCentavos(view)).toBe('2381400');
    expect(view.querySelector('.impact__stat-value')?.textContent).toBe('13.5 h');
    await vi.waitFor(() => {
      expect(view.querySelector('[role="status"]')?.textContent).toContain('Resultado actualizado');
    });
  });

  it('scales to the chain with the store preset and keeps the per-store number', () => {
    const view = mount();
    buttonByText(view, copy.inputs.stores.presetChain).click();

    expect(input(view, 'impact-stores').value).toBe('3346');
    expect(view.querySelector<HTMLElement>('.impact__chain')?.hidden).toBe(false);
    expect(view.querySelector('.impact__chain .impact__block-title')?.textContent).toBe(
      copy.result.chainTitle('3,346'),
    );
    const values = [...view.querySelectorAll('.impact__chain .impact__stat-value')].map(
      (node) => node.textContent,
    );
    expect(values).toEqual(['33,878 h', '$59,761,233.00']);
    expect(priceCentavos(view)).toBe('1786050');
  });

  it('shows the chain block only from two stores and hides it again at one', () => {
    const view = mount();
    const stores = input(view, 'impact-stores');

    stores.value = '2';
    stores.dispatchEvent(new Event('input'));
    expect(view.querySelector<HTMLElement>('.impact__chain')?.hidden).toBe(false);
    expect(view.querySelector('.impact__chain .impact__block-title')?.textContent).toBe(
      copy.result.chainTitle('2'),
    );

    stores.value = '1';
    stores.dispatchEvent(new Event('input'));
    expect(view.querySelector<HTMLElement>('.impact__chain')?.hidden).toBe(true);
  });

  it('rejects an out-of-range value without changing the result', () => {
    const view = mount();
    const minutes = input(view, 'impact-minutes');
    minutes.value = '9';
    minutes.dispatchEvent(new Event('change'));

    expect(minutes.getAttribute('aria-invalid')).toBe('true');
    expect(minutes.getAttribute('aria-describedby')).toContain('impact-minutes-error');
    expect(view.querySelector('#impact-minutes-error')?.textContent).toBe(copy.inputs.minutes.error);
    expect(priceCentavos(view)).toBe('1786050');
  });

  it('keeps the honesty note and the public sources visible', () => {
    const view = mount();
    const text = view.textContent ?? '';
    expect(text).toContain(copy.honesty.title);
    expect(text).toContain('No estima ventas perdidas por filas');
    expect(text).not.toMatch(/lorem ipsum|TODO|FIXME/i);

    const links = [...view.querySelectorAll<HTMLAnchorElement>('.impact__source-link')];
    expect(links).toHaveLength(copy.sources.items.length);
    for (const link of links) {
      expect(link.href.startsWith('https://')).toBe(true);
      expect(link.target).toBe('_blank');
      expect(link.rel).toBe('noreferrer');
    }
  });

  it('is registered at /impacto with its document title', () => {
    expect(compileRoute(impactCalculatorFeature.path).match('/impacto')).toEqual({});
    expect(impactCalculatorFeature.title(esMX)).toBe(copy.title);
  });
});
