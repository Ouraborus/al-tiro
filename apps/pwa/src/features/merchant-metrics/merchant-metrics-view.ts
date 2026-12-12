import type { MerchantStoreDto, StoreMetricsDto } from '@al-tiro/contracts';
import { createMenuTrigger } from '../../app/app-menu';
import {
  presentError,
  renderErrorState,
  type AppError,
  type ErrorAction,
  type ErrorCopy,
  type ErrorIcon,
} from '../../app/errors';
import { merchantDemoMode } from '../../app/demo-mode';
import type { FeatureView, ViewContext } from '../../app/feature';
import { PATHS } from '../../app/paths';
import { createBand, formatMoney, el, icon } from '../../ui';
import {
  chooseStore,
  formatHour,
  peakHour,
  type MetricsPeriod,
  type MetricsState,
} from './merchant-metrics-state';
import { MetricsService } from './merchant-metrics.service';

type Copy = ViewContext['strings']['merchantMetrics'];

const PERIODS: readonly MetricsPeriod[] = ['today', 'week', 'month'];
const HOUR_AXIS: readonly string[] = ['00:00', '06:00', '12:00', '18:00', '23:00'];
const counts = new Intl.NumberFormat('es-MX');
let METRICS_VIEWS = 0;

/**
 * Merchant dashboard (`/panel`): the store's sales, peak hours and exit-check results for a
 * window of local calendar days. Read-only, one request per period, computed by the API from the
 * receipts (issue #35) — the screen never computes or caches money itself.
 *
 * The store is resolved from the API every visit: a merchant with one store sees it, a merchant
 * with several gets a radio-group picker above the period selector, and an account with no store
 * keeps the "Primero da de alta tu tienda" empty state. The choice is remembered on this device
 * as a preference and always checked against the API list.
 *
 * The bar chart is decorative (`aria-hidden`): the same numbers are available in the table inside
 * "Ver los datos por hora" and summarised in the figure caption, so the meaning does not depend
 * on seeing the bars (WCAG 1.1.1, 1.4.1).
 */
export class MerchantMetricsView extends HTMLElement implements FeatureView {
  context: ViewContext | null = null;
  private service: MetricsService | null = null;
  private state: MetricsState = { kind: 'loading' };
  private period: MetricsPeriod = 'week';
  private stores: readonly MerchantStoreDto[] = [];
  private selected: MerchantStoreDto | null = null;
  /** Polite live region: announces a finished reload without a visible focus ring. */
  private announcer: HTMLElement | null = null;
  /** Monotonic id so a slow response cannot overwrite a newer period's numbers. */
  private request = 0;
  /** Whether the demonstration-data banner was already announced for the selected store (#108). */
  private demoDataAnnounced = false;
  /**
   * The loading paint's heading is focused by the router and then replaced by the first data
   * render: the screen still owes that focus to its new heading (#255). Cleared once delivered,
   * so a later store/period re-render never yanks focus from where the user is.
   */
  private pendingHeadingFocus = true;
  /** Unique per view instance: radio names and ids must not collide across mounted screens. */
  private readonly instanceId = String(METRICS_VIEWS++);

  connectedCallback(): void {
    const context = this.context;
    if (!context) return;
    this.classList.add('merchant-metrics', 'at-screen');
    this.service = new MetricsService(context.services);
    if (!this.service.session()) {
      void context.navigate(`${PATHS.merchantAuth}?motivo=sesion`, { replace: true });
      return;
    }
    this.render();
    void this.start();
  }

  /** Resolves the stores the account owns, picks one and loads its numbers. */
  private async start(): Promise<void> {
    const service = this.service;
    if (!service) return;
    this.setState({ kind: 'loading' });

    const result = await service.listStores();
    if (!this.isConnected) return;
    if (!result.ok) {
      if (result.error === 'session') {
        void this.context?.navigate(`${PATHS.merchantAuth}?motivo=sesion`, { replace: true });
        return;
      }
      this.setState({ kind: 'error', error: result.failure });
      return;
    }
    this.stores = result.stores;

    // `?tienda=` (a link from `/alta`) wins over the preference; both are validated by chooseStore.
    const preferred = this.context?.query.get('tienda') ?? service.selectedStoreId();
    const selected = chooseStore(result.stores, preferred);
    if (!selected) {
      this.setState({ kind: 'noStore' });
      this.announce(this.context?.strings.merchantMetrics.noStore.heading ?? '');
      return;
    }
    this.select(selected);
    await this.load(this.period);
  }

  /** Remembers the store as the device's preference; only called with ids from the API list. */
  private select(store: MerchantStoreDto): void {
    this.selected = store;
    this.demoDataAnnounced = false;
    // The shell's demo-mode notice follows the store on screen (#213).
    // HACKATHON(#31): remove after Hackatón México 2026
    this.context?.services.bus.emit('demo-mode', merchantDemoMode([store]));
    this.service?.rememberStore(store.id);
  }

  private async load(period: MetricsPeriod): Promise<void> {
    const service = this.service;
    const store = this.selected;
    if (!service || !store) return;
    const request = ++this.request;
    this.period = period;
    this.setState({ kind: 'loading' });

    const result = await service.load(period, store);
    if (!this.isConnected || request !== this.request) return;
    if (!result.ok) {
      if (result.error === 'session') {
        void this.context?.navigate(`${PATHS.merchantAuth}?motivo=sesion`, { replace: true });
        return;
      }
      this.setState({ kind: 'error', error: result.failure });
      return;
    }
    this.setState({ kind: 'ready', period, metrics: result.metrics });
    const copy = this.context?.strings.merchantMetrics;
    // A banner that appears after switching stores is announced once, politely (#108).
    if (result.metrics.demoData && !this.demoDataAnnounced) {
      this.demoDataAnnounced = true;
      this.announce(copy ? `${copy.demoData.label}. ${copy.demoData.body}` : '');
    } else {
      this.announce(copy?.updated ?? '');
    }
  }

  /** Switching stores is the same read with another id, so a slow response cannot win the race. */
  private switchStore(store: MerchantStoreDto): void {
    if (this.selected?.id === store.id) return;
    this.select(store);
    void this.load(this.period);
  }

  private setState(next: MetricsState): void {
    this.state = next;
    if (!this.isConnected) return;
    this.render();
    // Focus the screen heading once the first load lands (#255), not on later re-renders: the
    // store picker and the period selector already keep the keyboard where the user left it.
    if (next.kind !== 'loading' && this.pendingHeadingFocus) {
      this.pendingHeadingFocus = false;
      this.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true });
    }
  }

  private render(): void {
    const context = this.context;
    if (!context) return;
    const copy = context.strings.merchantMetrics;
    // The period selector is re-rendered with everything else: keep the keyboard where it was.
    const active = document.activeElement as HTMLElement | null;
    const activePeriod = active && this.contains(active) ? active.dataset['period'] : undefined;
    const hadPickerFocus =
      active !== null && active.matches('.merchant-metrics__store-input') && this.contains(active);
    const announcer = el('p', 'at-visually-hidden');
    announcer.setAttribute('role', 'status');
    this.announcer = announcer;
    this.replaceChildren(this.band(copy), this.main(copy), announcer);
    if (activePeriod) {
      this.querySelector<HTMLElement>(`[data-period="${activePeriod}"]`)?.focus({ preventScroll: true });
    }
    if (hadPickerFocus) {
      this.querySelector<HTMLInputElement>('.merchant-metrics__store-input:checked')?.focus({
        preventScroll: true,
      });
    }
  }

  /** Announces a finished load politely; the live region has no visible focus ring. */
  private announce(text: string): void {
    if (this.announcer) this.announcer.textContent = text;
  }

  private band(copy: Copy): HTMLElement {
    const context = this.context;
    const back = el('a', 'at-icon-button merchant-metrics__back');
    back.href = PATHS.merchantOnboarding;
    back.setAttribute('aria-label', copy.back);
    back.append(icon('arrow-left'));
    const actions: HTMLElement[] = [back];
    // The catalog of the store on screen: an icon button in the band's top row, next to back and
    // the menu, so the screen's own overlay (the demo notice) never covers it (#334).
    if (this.selected) {
      const products = el('a', 'at-icon-button merchant-metrics__products');
      products.href = PATHS.merchantProducts(this.selected.id);
      products.setAttribute('aria-label', copy.products);
      products.append(icon('basket'));
      actions.push(products);
    }
    if (context) actions.push(createMenuTrigger(context.strings, context.openMenu));
    // The store name is not the band's store chip: it is a quiet line above the heading.
    const store = this.selected ? el('p', 'merchant-metrics__store', this.selected.name) : null;
    return createBand({
      appName: context?.strings.app.name ?? '',
      className: 'merchant-metrics__band',
      actions,
      ...(store === null ? {} : { aside: store }),
      title: copy.heading,
      lede: copy.lede,
    });
  }

  private main(copy: Copy): HTMLElement {
    const content = el('div', 'merchant-metrics__content');
    if (this.state.kind === 'noStore') {
      content.append(this.noStoreBody(copy));
      return content;
    }
    const picker = this.storePicker(copy);
    if (picker) content.append(picker);
    content.append(this.periodSelector(copy));
    if (this.state.kind === 'loading') content.append(this.loadingBody(copy));
    else if (this.state.kind === 'error') content.append(this.errorBody(copy, this.state.error));
    else if (this.state.metrics.transactions === 0) content.append(this.emptyBody(copy, this.state.period));
    else content.append(this.readyBody(copy, this.state.metrics, this.state.period));
    return content;
  }

  private periodSelector(copy: Copy): HTMLElement {
    const group = el('div', 'merchant-metrics__periods');
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', copy.periods.label);
    for (const period of PERIODS) {
      const pressed = period === this.period;
      const button = el('button', 'merchant-metrics__period', copy.periods[period]);
      button.type = 'button';
      button.dataset['period'] = period;
      button.setAttribute('aria-pressed', String(pressed));
      if (pressed) button.classList.add('merchant-metrics__period--active');
      button.addEventListener('click', () => {
        if (period !== this.period) void this.load(period);
      });
      group.append(button);
    }
    return group;
  }

  /**
   * Store switcher: a native radio group (2–5 exclusive choices read best as visible radios) in a
   * segmented pill like the period selector. Radios keep the browser's arrow-key behavior and the
   * group announces its legend; the visible store name is the accessible name.
   */
  private storePicker(copy: Copy): HTMLElement | null {
    if (this.stores.length < 2) return null;
    const fieldset = el('fieldset', 'merchant-metrics__stores');
    fieldset.append(el('legend', 'merchant-metrics__stores-legend', copy.storePicker.label));
    const options = el('div', 'merchant-metrics__store-options');

    this.stores.forEach((store, index) => {
      const checked = store.id === this.selected?.id;
      const label = el('label', 'merchant-metrics__store-option');
      const input = el('input', 'merchant-metrics__store-input at-visually-hidden');
      input.type = 'radio';
      input.name = `panel-store-${this.instanceId}`;
      input.id = `panel-store-${this.instanceId}-${index}`;
      input.value = store.id;
      input.checked = checked;
      input.addEventListener('change', () => {
        if (input.checked) this.switchStore(store);
      });
      label.htmlFor = input.id;
      const face = el(
        'span',
        'merchant-metrics__store-face',
        store.branch ? `${store.name} · ${store.branch}` : store.name,
      );
      label.append(input, face);
      options.append(label);
    });

    fieldset.append(options);
    return fieldset;
  }

  private loadingBody(copy: Copy): HTMLElement {
    const wrapper = el('div', 'merchant-metrics__stack');
    const label = el('p', 'merchant-metrics__loading', copy.loading);
    label.setAttribute('role', 'status');
    const skeleton = el('div', 'at-surface merchant-metrics__skeleton');
    skeleton.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < 4; i += 1) {
      skeleton.append(el('span', 'at-skeleton merchant-metrics__skeleton-line'));
    }
    wrapper.append(label, skeleton);
    return wrapper;
  }

  /* ---------- A store without sales ---------- */

  private emptyBody(copy: Copy, period: MetricsPeriod): HTMLElement {
    const wrapper = el('div', 'merchant-metrics__stack');
    const card = el('div', 'at-empty merchant-metrics__empty');
    const iconNode = el('span', 'at-empty__icon');
    iconNode.append(icon('receipt'));
    const heading = el('h2', 'merchant-metrics__section-title', copy.empty.heading);
    heading.tabIndex = -1;
    card.append(iconNode, heading, el('p', 'at-empty__body', copy.empty.body));
    wrapper.append(card, this.refreshAction(copy, period));
    return wrapper;
  }

  private noStoreBody(copy: Copy): HTMLElement {
    const wrapper = el('div', 'merchant-metrics__stack');
    const card = el('div', 'at-empty merchant-metrics__empty');
    const iconNode = el('span', 'at-empty__icon');
    iconNode.append(icon('store'));
    const heading = el('h2', 'merchant-metrics__section-title', copy.noStore.heading);
    heading.tabIndex = -1;
    card.append(iconNode, heading, el('p', 'at-empty__body', copy.noStore.body));

    const onboarding = el('a', 'at-button at-button--primary at-button--block', copy.noStore.action);
    onboarding.href = PATHS.merchantOnboarding;
    const actions = el('div', 'merchant-metrics__actions');
    actions.append(onboarding);
    wrapper.append(card, actions);
    return wrapper;
  }

  /* ---------- The numbers ---------- */

  private readyBody(copy: Copy, metrics: StoreMetricsDto, period: MetricsPeriod): HTMLElement {
    const wrapper = el('div', 'merchant-metrics__stack');
    if (metrics.demoData) wrapper.append(this.demoDataBanner(copy));
    wrapper.append(
      this.salesCard(copy, metrics),
      this.hourChart(copy, metrics),
      this.checksCard(copy, metrics),
      this.refreshAction(copy, period),
    );
    return wrapper;
  }

  /**
   * Labels the numbers below as demonstration data (#108). A quiet surface card, not an alert:
   * nothing is wrong, the data is simply fictional. The seed only writes it to the demo store.
   */
  private demoDataBanner(copy: Copy): HTMLElement {
    const banner = el('section', 'at-surface merchant-metrics__demo-data');
    const headingId = `merchant-metrics-demo-${this.instanceId}`;
    banner.setAttribute('aria-labelledby', headingId);
    const mark = el('span', 'merchant-metrics__demo-data-icon');
    mark.append(icon('info'));
    const text = el('div', 'merchant-metrics__demo-data-text');
    const heading = el('h2', 'merchant-metrics__demo-data-title', copy.demoData.label);
    heading.id = headingId;
    text.append(heading, el('p', 'merchant-metrics__demo-data-body', copy.demoData.body));
    banner.append(mark, text);
    return banner;
  }

  private salesCard(copy: Copy, metrics: StoreMetricsDto): HTMLElement {
    // A live store's figures exclude simulated payments (#397); a demo store's include them.
    const liveStore = this.stores.find((store) => store.id === metrics.storeId)?.paymentMode === 'live';
    const card = el('section', 'at-surface merchant-metrics__sales');
    const heading = el('h2', 'merchant-metrics__section-title', copy.sales.heading);
    heading.tabIndex = -1;
    card.append(heading);
    card.append(el('p', 'merchant-metrics__eyebrow', copy.sales.label));
    card.append(el('p', 'merchant-metrics__amount', formatMoney(metrics.salesCentavos)));
    const facts = el('dl', 'merchant-metrics__facts');
    facts.append(
      this.fact(copy.sales.transactions(metrics.transactions), copy.sales.count),
      this.fact(formatMoney(metrics.averageTicketCentavos), copy.sales.average),
    );
    card.append(facts, el('p', 'merchant-metrics__hint', copy.sales.averageHint));
    // Simulated payments are never silently dropped from the panel: the line says whether they
    // count, and it is derived from the store's mode, never guessed from the numbers (#397).
    if (metrics.simulatedTransactions > 0) {
      const note = el(
        'p',
        'merchant-metrics__simulated',
        liveStore
          ? copy.simulated.excluded(metrics.simulatedTransactions)
          : copy.simulated.included(metrics.simulatedTransactions),
      );
      note.setAttribute('role', 'status');
      card.append(note);
    }
    return card;
  }

  /** One label/value pair; the visible label is the term and the value the description. */
  private fact(value: string, label: string): HTMLElement {
    const row = document.createElement('div');
    row.className = 'merchant-metrics__fact';
    const term = document.createElement('dt');
    term.textContent = label;
    const description = document.createElement('dd');
    description.textContent = value;
    row.append(term, description);
    return row;
  }

  private hourChart(copy: Copy, metrics: StoreMetricsDto): HTMLElement {
    const figure = el('figure', 'at-surface merchant-metrics__chart');
    const heading = el('h2', 'merchant-metrics__section-title', copy.byHour.heading);
    const caption = el('figcaption', 'merchant-metrics__chart-caption', copy.byHour.caption);
    const peak = peakHour(metrics.byHour);
    if (peak) {
      const sentence = el('strong', 'merchant-metrics__peak', copy.byHour.peak(formatHour(peak.hour)));
      caption.append(' ', sentence);
    }
    figure.append(heading, caption);

    const max = metrics.byHour.reduce((highest, bucket) => Math.max(highest, bucket.salesCentavos), 0);
    const bars = el('div', 'merchant-metrics__bars');
    bars.setAttribute('aria-hidden', 'true');
    for (const bucket of metrics.byHour) {
      const slot = el('span', 'merchant-metrics__bar-slot');
      const bar = el('span', 'merchant-metrics__bar');
      if (bucket.salesCentavos > 0) {
        const height = Math.max(4, Math.round((bucket.salesCentavos / max) * 100));
        bar.style.setProperty('--bar-height', `${height}%`);
      } else {
        bar.classList.add('merchant-metrics__bar--empty');
      }
      slot.append(bar);
      bars.append(slot);
    }
    const axis = el('div', 'merchant-metrics__axis');
    axis.setAttribute('aria-hidden', 'true');
    for (const label of HOUR_AXIS) axis.append(el('span', 'merchant-metrics__axis-label', label));
    figure.append(bars, axis, this.hourTable(copy, metrics));
    return figure;
  }

  /** The chart's accessible alternative: the same numbers, as a table on demand. */
  private hourTable(copy: Copy, metrics: StoreMetricsDto): HTMLElement {
    const details = el('details', 'merchant-metrics__data');
    const summary = el('summary', 'merchant-metrics__details-toggle', copy.byHour.details);
    details.append(summary);

    const table = el('table', 'merchant-metrics__table');
    const caption = el('caption', 'merchant-metrics__table-caption', copy.byHour.tableCaption);
    const head = document.createElement('thead');
    const headRow = document.createElement('tr');
    for (const label of [copy.byHour.hour, copy.byHour.salesColumn, copy.byHour.transactionsColumn]) {
      const th = el('th', undefined, label);
      th.scope = 'col';
      headRow.append(th);
    }
    head.append(headRow);

    const body = document.createElement('tbody');
    for (const bucket of metrics.byHour) {
      if (bucket.transactions === 0) continue;
      const row = document.createElement('tr');
      const hour = el('th', undefined, formatHour(bucket.hour));
      hour.scope = 'row';
      row.append(
        hour,
        el('td', undefined, formatMoney(bucket.salesCentavos)),
        el('td', undefined, counts.format(bucket.transactions)),
      );
      body.append(row);
    }
    table.append(caption, head, body);
    details.append(table, el('p', 'merchant-metrics__note', copy.byHour.missingHours));
    return details;
  }

  private checksCard(copy: Copy, metrics: StoreMetricsDto): HTMLElement {
    const card = el('section', 'at-surface merchant-metrics__checks');
    card.append(el('h2', 'merchant-metrics__section-title', copy.checks.heading));
    card.append(el('p', 'merchant-metrics__section-body', copy.checks.lede));
    if (metrics.checks.total === 0) {
      card.append(el('p', 'merchant-metrics__note', copy.checks.none));
      return card;
    }
    const facts = el('dl', 'merchant-metrics__facts');
    facts.append(
      this.fact(counts.format(metrics.checks.total), copy.checks.total),
      this.fact(counts.format(metrics.checks.matched), copy.checks.matched),
      this.fact(counts.format(metrics.checks.mismatch), copy.checks.mismatch),
    );
    const rate = el('div', 'merchant-metrics__rate');
    rate.append(
      el('span', 'merchant-metrics__rate-value', copy.checks.rateValue(metrics.checkRate)),
      el('span', 'merchant-metrics__rate-label', copy.checks.rate),
    );
    card.append(facts, rate, el('p', 'merchant-metrics__hint', copy.checks.rateHint));
    return card;
  }

  private refreshAction(copy: Copy, period: MetricsPeriod): HTMLElement {
    const actions = el('div', 'merchant-metrics__actions');
    const refresh = el('button', 'at-button at-button--secondary at-button--block', copy.refresh);
    refresh.type = 'button';
    refresh.addEventListener('click', () => void this.load(period));
    actions.append(refresh);
    return actions;
  }

  /* ---------- Errors ---------- */

  /** A load failure, rendered by the shared error state (ADR-0015). */
  private errorBody(copy: Copy, error: AppError): HTMLElement {
    const strings = this.context?.strings;
    if (!strings) return el('div');
    const offline = error.kind === 'offline';
    const storeNotFound = error.code === 'store-not-found';
    const detail = offline
      ? copy.errors.offline
      : storeNotFound
        ? copy.errors.storeNotFound
        : copy.errors.unavailable;
    const presentation = presentError(error, {
      strings,
      route: typeof location === 'undefined' ? PATHS.merchantMetrics : location.pathname,
      at: new Date(),
      online: this.context?.services.connectivity.online ?? true,
      userAgent: navigator.userAgent,
      copy: detail as ErrorCopy,
      icon: (offline ? 'offline' : storeNotFound ? 'store' : 'warning') as ErrorIcon,
      actions: [
        {
          label: copy.retry,
          recovery: { kind: 'retry' },
          primary: true,
        } as ErrorAction,
      ],
    });
    const panel = renderErrorState(
      presentation,
      {
        onRetry: () => {
          if (this.selected) void this.load(this.period);
          else void this.start();
        },
        onNavigate: (path) => void this.context?.navigate(path),
      },
      {
        headingLevel: 2,
        retryOnOnline: offline,
        showSupport: !offline && !storeNotFound,
      },
    );
    panel.classList.add('merchant-metrics__error');
    return panel;
  }
}
