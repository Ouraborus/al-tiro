import { createMenuTrigger } from '../../app/app-menu';
import type { FeatureView, ViewContext } from '../../app/feature';
import { PATHS } from '../../app/paths';
import { announce, announcer, createBand, createField, el, formatMoney, type AtPrice } from '../../ui';
import {
  CHAIN_STORES,
  DEFAULT_INPUTS,
  SCENARIOS,
  computeImpact,
  parseBaskets,
  parseLoadedMinute,
  parseMinutes,
  parseStores,
  parseSubscription,
  scenarioFor,
  withScenario,
  type ImpactInputs,
  type ImpactResult,
  type Scenario,
} from './impact-calculator-state';

type Copy = ViewContext['strings']['impact'];

interface FieldControl {
  readonly field: HTMLElement;
  readonly input: HTMLInputElement;
  readonly error: HTMLElement;
}

interface FieldOptions {
  readonly id: string;
  readonly name: string;
  readonly label: string;
  readonly hint: string;
  readonly status: string;
  readonly value: string;
  readonly error: string;
  readonly inputMode: string;
  /** Parses and applies the text. Returns `false` for an invalid value, leaving the old inputs. */
  readonly apply: (text: string) => boolean;
}

const HOURS = new Intl.NumberFormat('es-MX', {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});
const HOURS_WHOLE = new Intl.NumberFormat('es-MX', { maximumFractionDigits: 0 });
const SHIFTS = new Intl.NumberFormat('es-MX', {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});
const PERCENT = new Intl.NumberFormat('es-MX', {
  style: 'percent',
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});
const COUNT = new Intl.NumberFormat('es-MX');

/** One announcement after a short pause, so typing does not queue one message per keystroke. */
const ANNOUNCE_DELAY_MS = 300;

/**
 * `/impacto` (#24): what a self-checkout lane is worth to a discount store, with every number
 * traceable to a public source or an explicit assumption.
 *
 * The screen has one job: let a reader change the assumptions and read the result without
 * mistaking it for a measurement. The scenario chips and the per-store result are above the
 * fold; the assumption form, the honesty note and the sources follow. All arithmetic lives in
 * `impact-calculator-state.ts`; this view only moves numbers between the form and the page.
 */
export class ImpactCalculatorView extends HTMLElement implements FeatureView {
  context: ViewContext | null = null;
  private copy: Copy | null = null;
  private inputs: ImpactInputs = DEFAULT_INPUTS;
  private price: AtPrice | null = null;
  private hoursValue: HTMLElement | null = null;
  private shifts: HTMLElement | null = null;
  private chainBlock: HTMLElement | null = null;
  private chainTitle: HTMLElement | null = null;
  private chainHours: HTMLElement | null = null;
  private chainValue: HTMLElement | null = null;
  private chainOverflow: HTMLElement | null = null;
  private subscriptionValue: AtPrice | null = null;
  private subscriptionDetail: HTMLElement | null = null;
  private payback: HTMLElement | null = null;
  private reading: HTMLElement | null = null;
  private liveRegion: HTMLElement | null = null;
  private storesField: FieldControl | null = null;
  private minutesField: FieldControl | null = null;
  private readonly scenarioButtons = new Map<Scenario, HTMLButtonElement>();
  private readonly storeButtons: HTMLButtonElement[] = [];
  private announceTimer: ReturnType<typeof setTimeout> | null = null;

  connectedCallback(): void {
    const context = this.context;
    if (!context) return;
    this.classList.add('impact', 'at-screen');
    this.copy = context.strings.impact;

    const band = createBand({
      appName: context.strings.app.name,
      className: 'impact__band',
      title: this.copy.title,
      lede: this.copy.lede,
      actions: [createMenuTrigger(context.strings, context.openMenu)],
    });

    const content = el('div', 'impact__content');
    content.append(
      this.scenarioSection(this.copy),
      this.resultSection(this.copy),
      this.readingSection(this.copy),
      this.inputsSection(this.copy),
      this.honestySection(this.copy),
      this.sourcesSection(this.copy),
      this.actionsSection(this.copy),
    );
    this.liveRegion = announcer('impact__announce');
    content.append(this.liveRegion);

    this.replaceChildren(band, content);
    this.update();
  }

  disconnectedCallback(): void {
    if (this.announceTimer !== null) clearTimeout(this.announceTimer);
    this.announceTimer = null;
  }

  // ---------------- Sections ----------------

  /** The three documented scenarios, before the result so a thumb reaches them first. */
  private scenarioSection(copy: Copy): HTMLElement {
    const section = el('section', 'impact__scenario');
    section.setAttribute('aria-labelledby', 'impact-scenario-title');
    const title = el('h2', 'impact__scenario-title', copy.scenario.legend);
    title.id = 'impact-scenario-title';

    const chips = el('div', 'impact__chips');
    chips.setAttribute('role', 'group');
    chips.setAttribute('aria-labelledby', 'impact-scenario-title');
    for (const scenario of SCENARIOS) {
      const button = el('button', 'at-button impact__chip', copy.scenario.options[scenario]);
      button.type = 'button';
      button.setAttribute('aria-pressed', 'false');
      button.addEventListener('click', () => this.chooseScenario(scenario));
      this.scenarioButtons.set(scenario, button);
      chips.append(button);
    }

    section.append(title, el('p', 'impact__hint', copy.scenario.hint), chips);
    return section;
  }

  private resultSection(copy: Copy): HTMLElement {
    const bezel = el('section', 'at-bezel impact__result');
    bezel.setAttribute('aria-labelledby', 'impact-result-title');
    const core = el('div', 'at-bezel__core impact__result-core');
    const title = el('h2', 'impact__result-title', copy.result.title);
    title.id = 'impact-result-title';

    // One store: the value first, then the hours it represents.
    const storeTitle = el('h3', 'impact__block-title', copy.result.perStore);
    const valueLabel = el('p', 'impact__value-label', copy.result.valueLabel);
    const price = document.createElement('at-price');
    price.setAttribute('size', 'lg');
    this.price = price;
    const priceLine = el('p', 'impact__price');
    priceLine.append(price);

    const stats = el('dl', 'impact__stats');
    const hours = this.stat(copy.result.hoursLabel);
    this.hoursValue = hours.value;
    stats.append(hours.row);
    this.shifts = el('p', 'impact__shift');
    core.append(title, storeTitle, valueLabel, priceLine, stats, this.shifts);

    // The same store result at the chosen chain size. It is hidden for a single store: the
    // per-store reading above already says everything, and a duplicate would look like two
    // different numbers.
    const chain = el('div', 'impact__block impact__chain');
    this.chainBlock = chain;
    this.chainTitle = el('h3', 'impact__block-title');
    const chainStats = el('dl', 'impact__stats');
    const chainHours = this.stat(copy.result.chainHoursLabel);
    this.chainHours = chainHours.value;
    const chainValue = this.stat(copy.result.chainValueLabel);
    this.chainValue = chainValue.value;
    chainStats.append(chainHours.row, chainValue.row);
    this.chainOverflow = el('p', 'impact__hint impact__overflow', copy.result.chainOverflow);
    this.chainOverflow.hidden = true;
    chain.append(this.chainTitle, chainStats, this.chainOverflow);

    // The subscription as a share of the value: the break-even reading.
    const subscription = el('div', 'impact__block impact__subscription');
    const subscriptionTitle = el('h3', 'impact__block-title', copy.result.subscriptionTitle);
    const subscriptionStats = el('dl', 'impact__stats');
    const subscriptionValue = this.stat(copy.result.subscriptionLabel);
    const priceCell = document.createElement('at-price');
    subscriptionValue.value.append(priceCell);
    this.subscriptionValue = priceCell;
    subscriptionStats.append(subscriptionValue.row);
    this.subscriptionDetail = el('p', 'impact__detail');
    this.payback = el('p', 'impact__detail');
    subscription.append(subscriptionTitle, subscriptionStats, this.subscriptionDetail, this.payback);

    core.append(chain, subscription);
    bezel.append(core);
    return bezel;
  }

  private readingSection(copy: Copy): HTMLElement {
    const section = el('section', 'impact__reading at-surface');
    section.setAttribute('aria-labelledby', 'impact-reading-title');
    const title = el('h2', 'impact__reading-title', copy.reading.title);
    title.id = 'impact-reading-title';
    this.reading = el('p', 'impact__reading-body');
    section.append(title, this.reading);
    return section;
  }

  private inputsSection(copy: Copy): HTMLElement {
    const section = el('section', 'impact__inputs');
    section.setAttribute('aria-labelledby', 'impact-inputs-title');
    const title = el('h2', 'impact__inputs-title', copy.inputs.title);
    title.id = 'impact-inputs-title';

    const form = el('form', 'impact__form');
    form.noValidate = true;
    form.addEventListener('submit', (event) => event.preventDefault());

    const stores = this.field({
      id: 'impact-stores',
      name: 'stores',
      label: copy.inputs.stores.label,
      hint: copy.inputs.stores.hint,
      status: copy.status.public,
      value: String(this.inputs.stores),
      error: copy.inputs.stores.error,
      inputMode: 'numeric',
      apply: (text) => {
        const stores = parseStores(text);
        if (stores === null) return false;
        this.inputs = { ...this.inputs, stores };
        this.update();
        return true;
      },
    });
    this.storesField = stores;
    const presets = el('div', 'impact__presets');
    presets.setAttribute('role', 'group');
    presets.setAttribute('aria-label', copy.inputs.stores.label);
    this.storeButtons.push(
      this.storePreset(copy.inputs.stores.presetOne, 1),
      this.storePreset(copy.inputs.stores.presetChain, CHAIN_STORES),
    );
    presets.append(...this.storeButtons);

    const baskets = this.field({
      id: 'impact-baskets',
      name: 'baskets',
      label: copy.inputs.baskets.label,
      hint: copy.inputs.baskets.hint,
      status: copy.status.derived,
      value: String(this.inputs.basketsPerDay),
      error: copy.inputs.baskets.error,
      inputMode: 'numeric',
      apply: (text) => {
        const basketsPerDay = parseBaskets(text);
        if (basketsPerDay === null) return false;
        this.inputs = { ...this.inputs, basketsPerDay };
        this.update();
        return true;
      },
    });

    const minutes = this.field({
      id: 'impact-minutes',
      name: 'minutes',
      label: copy.inputs.minutes.label,
      hint: copy.inputs.minutes.hint,
      status: copy.status.assumption,
      value: minutesText(this.inputs.minutesTenths),
      error: copy.inputs.minutes.error,
      inputMode: 'decimal',
      apply: (text) => {
        const minutesTenths = parseMinutes(text);
        if (minutesTenths === null) return false;
        this.inputs = { ...this.inputs, minutesTenths };
        this.update();
        return true;
      },
    });
    this.minutesField = minutes;

    const loadedMinute = this.field({
      id: 'impact-loaded-minute',
      name: 'loadedMinute',
      label: copy.inputs.loadedMinute.label,
      hint: copy.inputs.loadedMinute.hint,
      status: copy.status.mixed,
      value: moneyText(this.inputs.loadedMinute.centavos),
      error: copy.inputs.loadedMinute.error,
      inputMode: 'decimal',
      apply: (text) => {
        const cost = parseLoadedMinute(text);
        if (cost === null) return false;
        this.inputs = { ...this.inputs, loadedMinute: cost };
        this.update();
        return true;
      },
    });

    const subscription = this.field({
      id: 'impact-subscription',
      name: 'subscription',
      label: copy.inputs.subscription.label,
      hint: copy.inputs.subscription.hint,
      status: copy.status.assumption,
      value: moneyText(this.inputs.subscription.centavos),
      error: copy.inputs.subscription.error,
      inputMode: 'decimal',
      apply: (text) => {
        const price = parseSubscription(text);
        if (price === null) return false;
        this.inputs = { ...this.inputs, subscription: price };
        this.update();
        return true;
      },
    });

    form.append(stores.field, presets, baskets.field, minutes.field, loadedMinute.field, subscription.field);

    section.append(title, el('p', 'impact__hint', copy.inputs.intro), form);
    return section;
  }

  private honestySection(copy: Copy): HTMLElement {
    const section = el('section', 'impact__honesty at-surface');
    section.setAttribute('aria-labelledby', 'impact-honesty-title');
    const title = el('h2', 'impact__honesty-title', copy.honesty.title);
    title.id = 'impact-honesty-title';
    const list = el('ul', 'impact__honesty-list');
    for (const item of copy.honesty.items) list.append(el('li', 'impact__honesty-item', item));
    section.append(title, list);
    return section;
  }

  private sourcesSection(copy: Copy): HTMLElement {
    const section = el('section', 'impact__sources at-surface');
    section.setAttribute('aria-labelledby', 'impact-sources-title');
    const title = el('h2', 'impact__sources-title', copy.sources.title);
    title.id = 'impact-sources-title';
    const list = el('ol', 'impact__source-list');
    for (const source of copy.sources.items) {
      const item = el('li', 'impact__source');
      const link = el('a', 'impact__source-link', source.label);
      link.href = source.href;
      link.target = '_blank';
      link.rel = 'noreferrer';
      item.append(link);
      list.append(item);
    }
    section.append(
      title,
      el('p', 'impact__hint', copy.sources.intro),
      list,
      el('p', 'impact__hint impact__checked', copy.sources.checked),
    );
    return section;
  }

  /** The primary action stays last, in the thumb zone, above the safe area. */
  private actionsSection(copy: Copy): HTMLElement {
    const actions = el('div', 'impact__actions');
    const home = el('a', 'at-button at-button--ghost at-button--block impact__back', copy.actions.home);
    home.href = PATHS.home;
    const demo = el('a', 'at-button at-button--primary at-button--block', copy.actions.demo);
    demo.href = PATHS.storeEntry('demo');
    actions.append(home, demo);
    return actions;
  }

  // ---------------- Interaction ----------------

  private chooseScenario(scenario: Scenario): void {
    this.inputs = withScenario(this.inputs, scenario);
    if (this.minutesField) this.minutesField.input.value = minutesText(this.inputs.minutesTenths);
    this.update();
    this.announceNow();
  }

  private storePreset(label: string, stores: number): HTMLButtonElement {
    const button = el('button', 'at-button impact__chip', label);
    button.type = 'button';
    button.setAttribute('aria-pressed', 'false');
    button.addEventListener('click', () => {
      this.inputs = { ...this.inputs, stores };
      if (this.storesField) this.storesField.input.value = String(stores);
      this.update();
      this.announceNow();
    });
    return button;
  }

  /** Builds a field through the shared primitive and keeps its error node for validation. */
  private field(options: FieldOptions): FieldControl {
    const parts = createField({
      id: options.id,
      name: options.name,
      type: 'text',
      label: options.label,
      value: options.value,
      hint: options.hint,
      error: true,
      inputMode: options.inputMode,
      autocomplete: 'off',
      spellcheck: false,
      className: 'impact__field',
    });
    parts.field
      .querySelector('.at-field__label')
      ?.append(el('span', 'at-badge impact__status', options.status));

    const control: FieldControl = { field: parts.field, input: parts.input, error: parts.error };
    const validate = (announceNow: boolean): void => {
      const valid = options.apply(parts.input.value);
      if (valid) {
        parts.input.removeAttribute('aria-invalid');
        parts.error.textContent = '';
        if (announceNow) this.announceNow();
        else this.scheduleAnnounce();
      } else {
        parts.input.setAttribute('aria-invalid', 'true');
        parts.error.textContent = options.error;
      }
    };
    parts.input.addEventListener('input', () => validate(false));
    parts.input.addEventListener('change', () => validate(true));
    return control;
  }

  /** A `dt`/`dd` row of the result list. */
  private stat(label: string): { readonly row: HTMLElement; readonly value: HTMLElement } {
    const row = el('div', 'impact__stat');
    row.append(el('dt', 'impact__stat-label', label));
    const value = el('dd', 'impact__stat-value');
    row.append(value);
    return { row, value };
  }

  // ---------------- Rendering the result ----------------

  private update(): void {
    const copy = this.copy;
    if (!copy) return;
    const result = computeImpact(this.inputs);

    if (this.price) this.price.centavos = result.valuePerStorePerMonth.centavos;
    if (this.hoursValue) this.hoursValue.textContent = `${HOURS.format(result.hoursPerStorePerDay)} h`;
    if (this.shifts) {
      this.shifts.textContent = copy.result.shiftReading(SHIFTS.format(result.shiftsPerStorePerDay));
    }
    if (this.chainBlock) this.chainBlock.hidden = this.inputs.stores < 2;
    if (this.chainTitle) {
      this.chainTitle.textContent = copy.result.chainTitle(COUNT.format(this.inputs.stores));
    }
    if (this.chainHours) {
      this.chainHours.textContent = `${hoursText(result.hoursChainPerDay)} h`;
    }
    if (this.chainValue) {
      const chainValue = result.valueChainPerMonth;
      this.chainValue.hidden = chainValue === null;
      this.chainValue.textContent = chainValue === null ? '' : formatMoney(chainValue.centavos);
    }
    if (this.chainOverflow) this.chainOverflow.hidden = result.valueChainPerMonth !== null;

    if (this.subscriptionValue) this.subscriptionValue.centavos = this.inputs.subscription.centavos;
    this.renderSubscription(copy, result);
    if (this.reading) {
      this.reading.textContent =
        result.subscriptionShare === null
          ? copy.result.noValue
          : copy.reading.body(
              HOURS.format(result.hoursPerStorePerDay),
              PERCENT.format(result.subscriptionShare),
            );
    }

    const current = scenarioFor(this.inputs.minutesTenths);
    for (const [scenario, button] of this.scenarioButtons) {
      button.setAttribute('aria-pressed', String(scenario === current));
    }
    for (const [index, button] of this.storeButtons.entries()) {
      button.setAttribute('aria-pressed', String(this.inputs.stores === (index === 0 ? 1 : CHAIN_STORES)));
    }
  }

  private renderSubscription(copy: Copy, result: ImpactResult): void {
    if (this.subscriptionDetail) {
      this.subscriptionDetail.textContent =
        result.subscriptionShare === null
          ? copy.result.noValue
          : copy.result.subscriptionDetail(
              formatMoney(this.inputs.subscription.centavos),
              PERCENT.format(result.subscriptionShare),
            );
    }
    if (!this.payback) return;
    if (result.paybackHours === null) {
      this.payback.hidden = true;
      this.payback.textContent = '';
      return;
    }
    this.payback.hidden = false;
    this.payback.textContent =
      result.paybackHours === 0
        ? copy.result.noPayback
        : copy.result.payback(HOURS.format(result.paybackHours));
  }

  private summary(copy: Copy, result: ImpactResult): string {
    return copy.announce(
      copy.summary(
        HOURS.format(result.hoursPerStorePerDay),
        formatMoney(result.valuePerStorePerMonth.centavos),
      ),
    );
  }

  private announceNow(): void {
    const copy = this.copy;
    if (!copy || !this.liveRegion) return;
    if (this.announceTimer !== null) {
      clearTimeout(this.announceTimer);
      this.announceTimer = null;
    }
    announce(this.liveRegion, this.summary(copy, computeImpact(this.inputs)));
  }

  private scheduleAnnounce(): void {
    if (this.announceTimer !== null) clearTimeout(this.announceTimer);
    this.announceTimer = setTimeout(() => {
      this.announceTimer = null;
      this.announceNow();
    }, ANNOUNCE_DELAY_MS);
  }
}

/** One decimal for a store, a whole number once the chain makes decimals noise. */
function hoursText(hours: number): string {
  return hours >= 100 ? HOURS_WHOLE.format(hours) : HOURS.format(hours);
}

/** `9` tenths → `"0.9"` for the minutes field. */
function minutesText(tenths: number): string {
  return String(tenths / 10);
}

/** Integer centavos → the two-decimal text the money fields show (`"0.98"`, `"499.00"`). */
function moneyText(centavos: number): string {
  const digits = String(centavos).padStart(3, '0');
  return `${digits.slice(0, -2)}.${digits.slice(-2)}`;
}
