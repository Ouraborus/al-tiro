import type { StoreMetricsDto } from '@al-tiro/contracts';
import type { FeatureView, ViewContext } from '../../app/feature';
import { PATHS } from '../../app/paths';
import { formatMoney, logoMarkSvg } from '../../ui';
import {
  formatHour,
  peakHour,
  type MetricsError,
  type MetricsPeriod,
  type MetricsState,
} from './merchant-metrics-state';
import { MetricsService } from './merchant-metrics.service';

type Copy = ViewContext['strings']['merchantMetrics'];

const PERIODS: readonly MetricsPeriod[] = ['today', 'week', 'month'];
const HOUR_AXIS: readonly string[] = ['00:00', '06:00', '12:00', '18:00', '23:00'];
const counts = new Intl.NumberFormat('es-MX');

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = '',
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function icon(name: string): HTMLElement {
  const node = el('span', 'at-icon');
  node.style.setProperty('--icon', `var(--icon-${name})`);
  node.setAttribute('aria-hidden', 'true');
  return node;
}

/**
 * Merchant dashboard (`/panel`): the store's sales, peak hours and exit-check results for a
 * window of local calendar days. Read-only, one request per period, computed by the API from the
 * receipts (issue #35) — the screen never computes or caches money itself.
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
  private storeName: string | null = null;
  /** Polite live region: announces a finished reload without a visible focus ring. */
  private announcer: HTMLElement | null = null;
  /** Monotonic id so a slow response cannot overwrite a newer period's numbers. */
  private request = 0;

  connectedCallback(): void {
    const context = this.context;
    if (!context) return;
    this.classList.add('merchant-metrics');
    this.service = new MetricsService(context.services);
    if (!this.service.session()) {
      void context.navigate(`${PATHS.merchantAuth}?motivo=sesion`, { replace: true });
      return;
    }
    this.storeName = this.service.store()?.name ?? null;
    if (!this.storeName) {
      this.state = { kind: 'noStore' };
      this.render();
      return;
    }
    this.render();
    void this.load(this.period);
  }

  private async load(period: MetricsPeriod): Promise<void> {
    const service = this.service;
    if (!service) return;
    const request = ++this.request;
    this.period = period;
    this.setState({ kind: 'loading' });

    const result = await service.load(period);
    if (!this.isConnected || request !== this.request) return;
    if (!result.ok) {
      if (result.error === 'session') {
        void this.context?.navigate(`${PATHS.merchantAuth}?motivo=sesion`, { replace: true });
        return;
      }
      if (result.error === 'noStore') {
        this.setState({ kind: 'noStore' });
        this.announce(this.context?.strings.merchantMetrics.noStore.heading ?? '');
        return;
      }
      this.setState({ kind: 'error', error: result.error });
      this.focusTitle();
      return;
    }
    this.storeName = result.metrics.storeName;
    this.setState({ kind: 'ready', period, metrics: result.metrics });
    this.announce(this.context?.strings.merchantMetrics.updated ?? '');
  }

  private setState(next: MetricsState): void {
    this.state = next;
    if (!this.isConnected) return;
    this.render();
  }

  private render(): void {
    const context = this.context;
    if (!context) return;
    const copy = context.strings.merchantMetrics;
    // The period selector is re-rendered with everything else: keep the keyboard where it was.
    const active = document.activeElement as HTMLElement | null;
    const activePeriod = active && this.contains(active) ? active.dataset['period'] : undefined;
    const announcer = el('p', 'at-visually-hidden');
    announcer.setAttribute('role', 'status');
    this.announcer = announcer;
    this.replaceChildren(this.band(copy), this.main(copy), announcer);
    if (activePeriod) {
      this.querySelector<HTMLElement>(`[data-period="${activePeriod}"]`)?.focus({ preventScroll: true });
    }
  }

  /** Announces a finished load politely; the live region has no visible focus ring. */
  private announce(text: string): void {
    if (this.announcer) this.announcer.textContent = text;
  }

  private band(copy: Copy): HTMLElement {
    const band = el('header', 'at-band merchant-metrics__band');
    const top = el('div', 'at-band__top');
    const wordmark = el('span', 'at-wordmark');
    wordmark.innerHTML = logoMarkSvg;
    wordmark.append(this.context?.strings.app.name ?? '');
    const back = el('a', 'at-icon-button merchant-metrics__back');
    back.href = PATHS.merchantOnboarding;
    back.setAttribute('aria-label', copy.back);
    back.append(icon('arrow-left'));
    top.append(wordmark, back);

    const body = el('div', 'at-band__body');
    if (this.storeName) body.append(el('p', 'merchant-metrics__store', this.storeName));
    const h1 = el('h1', 'at-display', copy.heading);
    h1.tabIndex = -1;
    body.append(h1, el('p', 'at-band__lede', copy.lede));
    band.append(top, body);
    return band;
  }

  private main(copy: Copy): HTMLElement {
    const content = el('div', 'merchant-metrics__content');
    if (this.state.kind === 'noStore') {
      content.append(this.noStoreBody(copy));
      return content;
    }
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
    wrapper.append(
      this.salesCard(copy, metrics),
      this.hourChart(copy, metrics),
      this.checksCard(copy, metrics),
      this.refreshAction(copy, period),
    );
    return wrapper;
  }

  private salesCard(copy: Copy, metrics: StoreMetricsDto): HTMLElement {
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

  private errorBody(copy: Copy, error: MetricsError): HTMLElement {
    const wrapper = el('div', 'merchant-metrics__stack');
    const card = el('div', 'at-empty merchant-metrics__empty merchant-metrics__error');
    const iconNode = el('span', 'at-empty__icon');
    iconNode.append(icon(error === 'offline' ? 'offline' : 'warning'));
    const heading = el('h2', 'merchant-metrics__section-title', copy.errors.heading);
    heading.tabIndex = -1;
    card.append(iconNode, heading, el('p', 'at-empty__body', copy.errors[error]));

    const actions = el('div', 'merchant-metrics__actions');
    const retry = el('button', 'at-button at-button--primary at-button--block', copy.retry);
    retry.type = 'button';
    retry.addEventListener('click', () => void this.load(this.period));
    actions.append(retry);
    wrapper.append(card, actions);
    return wrapper;
  }

  private focusTitle(): void {
    this.querySelector<HTMLElement>('.merchant-metrics__section-title')?.focus({ preventScroll: true });
  }
}
